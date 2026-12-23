import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface DataChange { name: string; code: string }

/**
 * The data-stage changes of a game: Lua run on the prototypes when the game starts. They are kept in the game's
 * copy of Live Link as changes.json, and written out as changes.lua, which the mod's data-final-fixes.lua applies.
 * A change takes effect only when the game is started again.
 */
export class DataStage {
  readonly #folder: string;

  constructor(modsFolder: string) {
    this.#folder = join(modsFolder, "live-link");
  }

  list(): DataChange[] {
    const file = join(this.#folder, "changes.json");
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as DataChange[]) : [];
  }

  /** A sum over the files of the game's copy of Live Link, but for the changes, which the game tells of itself. */
  modFiles(): string {
    const sum = createHash("sha256");
    for (const file of readdirSync(this.#folder).filter((f) => !f.startsWith("changes.")).sort()) {
      sum.update(`${file}\0`).update(readFileSync(join(this.#folder, file)));
    }
    return sum.digest("hex").slice(0, 16);
  }

  /** Adds a change, or replaces the one with its name in place. */
  set(change: DataChange): DataChange[] {
    const changes = this.list();
    const at = changes.findIndex((c) => c.name === change.name);
    if (at >= 0) {
      changes[at] = change;
    } else {
      changes.push(change);
    }
    this.#write(changes);
    return changes;
  }

  remove(name: string): DataChange[] {
    const changes = this.list();
    if (!changes.some((c) => c.name === name)) {
      throw new Error(`no data-stage change named ${name}`);
    }
    const left = changes.filter((c) => c.name !== name);
    this.#write(left);
    return left;
  }

  #write(changes: DataChange[]): void {
    writeFileSync(join(this.#folder, "changes.json"), JSON.stringify(changes, null, 2) + "\n");
    const lua = changes.map((c) => `  { name = ${longString(c.name)}, code = ${longString(c.code)} },`).join("\n");
    writeFileSync(join(this.#folder, "changes.lua"), `-- Written by the factorio-live server from changes.json.\nreturn {\n${lua}\n}\n`);
  }
}

/** A Lua long-bracket string holding text exactly, at a level the text does not close. */
function longString(text: string): string {
  let level = 0;
  while (`${text}]`.includes(`]${"=".repeat(level)}]`)) {
    level++;
  }
  const eq = "=".repeat(level);
  // A long string drops a newline right after its opening bracket, so one is always put there.
  return `[${eq}[\n${text}]${eq}]`;
}
