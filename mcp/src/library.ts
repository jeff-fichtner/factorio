import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Point { x: number; y: number }

/** One entity of a standard build, in the build's own frame (anchor at 0,0, facing as written). */
export interface BuildEntity {
  name: string;
  position: Point;
  /** defines.direction (0 north, 4 east, 8 south, 12 west) or its name. */
  direction?: number | string;
  recipe?: string;
  /** Items put into it once built: fuel, ingredients. Keys and values may be "$param". */
  items?: Record<string, number | string>;
}

export interface BuildDef {
  name: string;
  description: string;
  params?: Record<string, { default: string | number; choices?: (string | number)[]; description?: string }>;
  /** Where the build may stand: entity + at is the point that must be on the resource or tile layer. */
  site?: { entity?: number; at?: Point; resource?: string; tile_layer?: string };
  entities: BuildEntity[];
  /** Repeats every entity count times, each copy moved by step. count names a parameter. */
  repeat?: { count: string; step: Point };
}

export interface LayoutEntity { name: string; position: Point; direction: number; recipe?: string; items?: Record<string, number> }
export interface Expanded { entities: LayoutEntity[]; site: { entity?: number; at?: Point; resource?: string; tile_layer?: string }; params: Record<string, string | number> }

const DIRECTIONS: Record<string, number> = { north: 0, northeast: 2, east: 4, southeast: 6, south: 8, southwest: 10, west: 12, northwest: 14 };

export interface Step { build?: string; params?: Record<string, string | number>; research?: string; why: string }
export interface Opening { name: string; goal: string; steps: Step[] }

/** A line of records.jsonl: a build placed, how one turned out, a moment of a run, or a research step seen done. */
export type PlayRecord =
  | { kind: "build"; id: string; at: string; game: string; seed: number; surface: string; tick: number; build: string; params: Record<string, string | number>; mode: string; anchor: Point; rotation: number; entities: { name: string; position: Point }[]; situation: unknown; opening?: string; step?: number; stopped?: string }
  | { kind: "outcome"; id: string; at: string; tick: number; minutes: number; entities: number; working: number; statuses: Record<string, number>; products_finished: number; per_minute: number }
  | { kind: "run"; event: "started" | "loaded" | "ended"; at: string; game: string; seed: number; tick: number; name: string; fair: boolean }
  | { kind: "step"; at: string; game: string; seed: number; tick: number; opening: string; step: number; research: string };

/** Standard builds, the opening book and the records of play, all kept as files in one folder. */
export class Library {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  builds(): BuildDef[] {
    return readdirSync(join(this.#folder, "builds"))
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((f) => JSON.parse(readFileSync(join(this.#folder, "builds", f), "utf8")) as BuildDef);
  }

  build(name: string): BuildDef {
    const file = join(this.#folder, "builds", `${name}.json`);
    if (!existsSync(file)) {
      throw new Error(`no standard build named ${name}; there are: ${this.builds().map((b) => b.name).join(", ")}`);
    }
    return JSON.parse(readFileSync(file, "utf8")) as BuildDef;
  }

  saveBuild(def: BuildDef, replace: boolean): string {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(def.name)) {
      throw new Error(`a build's name is lowercase letters, digits and dashes: ${def.name}`);
    }
    const file = join(this.#folder, "builds", `${def.name}.json`);
    if (existsSync(file) && !replace) {
      throw new Error(`a build named ${def.name} exists; pass replace to write over it`);
    }
    writeFileSync(file, JSON.stringify(def, null, 2) + "\n");
    return file;
  }

  openings(): Opening[] {
    return (JSON.parse(readFileSync(join(this.#folder, "openings.json"), "utf8")) as { openings: Opening[] }).openings;
  }

  records(): PlayRecord[] {
    const file = join(this.#folder, "records.jsonl");
    if (!existsSync(file)) {
      return [];
    }
    return readFileSync(file, "utf8").split("\n").filter((l) => l.trim() !== "").map((l) => JSON.parse(l) as PlayRecord);
  }

  record(entry: PlayRecord): void {
    appendFileSync(join(this.#folder, "records.jsonl"), JSON.stringify(entry) + "\n");
  }

  static newId(): string {
    return randomUUID().slice(0, 8);
  }
}

/** A build with its parameters filled in and repeats laid out, ready to fit. */
export function expand(def: BuildDef, given: Record<string, string | number> = {}): Expanded {
  const params: Record<string, string | number> = {};
  for (const name of Object.keys(given)) {
    if (def.params?.[name] === undefined) {
      throw new Error(`${def.name} has no parameter ${name}; it has: ${Object.keys(def.params ?? {}).join(", ") || "none"}`);
    }
  }
  for (const [name, spec] of Object.entries(def.params ?? {})) {
    const value = given[name] ?? spec.default;
    if (spec.choices !== undefined && !spec.choices.includes(value)) {
      throw new Error(`${def.name}: ${name} is one of ${spec.choices.join(", ")}, not ${value}`);
    }
    params[name] = value;
  }
  const fill = <T>(v: T): T | string | number => {
    if (typeof v === "string" && v.startsWith("$")) {
      const value = params[v.slice(1)];
      if (value === undefined) {
        throw new Error(`${def.name} uses ${v}, which is not one of its parameters`);
      }
      return value;
    }
    return v;
  };
  const one = (e: BuildEntity, offset: Point): LayoutEntity => {
    const direction = typeof e.direction === "string" ? DIRECTIONS[e.direction] : (e.direction ?? 0);
    if (direction === undefined) {
      throw new Error(`${def.name}: ${e.name} has no direction named ${e.direction}`);
    }
    const out: LayoutEntity = { name: String(fill(e.name)), position: { x: e.position.x + offset.x, y: e.position.y + offset.y }, direction };
    if (e.recipe !== undefined) {
      out.recipe = String(fill(e.recipe));
    }
    if (e.items !== undefined) {
      out.items = Object.fromEntries(Object.entries(e.items).map(([k, n]) => [String(fill(k)), Number(fill(n))]));
    }
    return out;
  };
  let count = 1;
  if (def.repeat !== undefined) {
    count = Number(params[def.repeat.count]);
    if (!Number.isInteger(count) || count < 1) {
      throw new Error(`${def.name}: ${def.repeat.count} is a whole number of at least 1, not ${params[def.repeat.count]}`);
    }
  }
  const entities: LayoutEntity[] = [];
  for (let k = 0; k < count; k++) {
    const offset = def.repeat === undefined ? { x: 0, y: 0 } : { x: def.repeat.step.x * k, y: def.repeat.step.y * k };
    for (const e of def.entities) {
      entities.push(one(e, offset));
    }
  }
  const site = { ...def.site };
  if (site.resource !== undefined) {
    site.resource = String(fill(site.resource));
  }
  return { entities, site, params };
}

/** What a layout costs a player: the item that places each entity, and the items put into it. */
export function cost(entities: (LayoutEntity & { item?: string })[]): Record<string, number> {
  const total: Record<string, number> = {};
  for (const e of entities) {
    if (e.item === undefined) {
      throw new Error(`${e.name} is placed by no item`);
    }
    total[e.item] = (total[e.item] ?? 0) + 1;
    for (const [name, n] of Object.entries(e.items ?? {})) {
      total[name] = (total[name] ?? 0) + n;
    }
  }
  return total;
}

export interface OpeningRun { game: string; seed: number; done: number; finishedTick?: number }
export interface RankedOpening extends Opening { runs: OpeningRun[]; best?: number }

/** Which steps of an opening a game has done: a build placed for it, or a research seen done. */
export function stepsDone(records: PlayRecord[], opening: string, game: string): Map<number, number> {
  const done = new Map<number, number>();
  for (const r of records) {
    if ((r.kind === "build" || r.kind === "step") && r.opening === opening && r.game === game && r.step !== undefined && !done.has(r.step)) {
      done.set(r.step, r.tick);
    }
  }
  return done;
}

/** The openings, best first: those finished in the fewest ticks, then the unfinished in the book's order. */
export function rank(openings: Opening[], records: PlayRecord[]): RankedOpening[] {
  const ranked = openings.map((o): RankedOpening => {
    const games = new Map<string, number>();
    for (const r of records) {
      if ((r.kind === "build" || r.kind === "step") && r.opening === o.name) {
        games.set(r.game, r.seed);
      }
    }
    const runs = [...games].map(([game, seed]): OpeningRun => {
      const done = stepsDone(records, o.name, game);
      const run: OpeningRun = { game, seed, done: done.size };
      if (done.size === o.steps.length) {
        run.finishedTick = Math.max(...done.values());
      }
      return run;
    });
    const finished = runs.flatMap((r) => (r.finishedTick === undefined ? [] : [r.finishedTick]));
    return { ...o, runs, best: finished.length > 0 ? Math.min(...finished) : undefined };
  });
  return ranked
    .map((o, i) => ({ o, i }))
    .sort((a, b) => (a.o.best ?? Infinity) - (b.o.best ?? Infinity) || a.i - b.i)
    .map(({ o }) => o);
}

/** How each build has turned out across its recorded outcomes. */
export function outcomes(records: PlayRecord[]): Record<string, { placed: number; judged: number; mean_per_minute?: number; mean_working?: number }> {
  const byId = new Map<string, string>();
  const out: Record<string, { placed: number; judged: number; perMinute: number[]; working: number[] }> = {};
  for (const r of records) {
    if (r.kind === "build") {
      byId.set(r.id, r.build);
      (out[r.build] ??= { placed: 0, judged: 0, perMinute: [], working: [] }).placed++;
    }
  }
  for (const r of records) {
    const build = r.kind === "outcome" ? byId.get(r.id) : undefined;
    if (r.kind === "outcome" && build !== undefined) {
      const entry = out[build]!;
      entry.judged++;
      entry.perMinute.push(r.per_minute);
      entry.working.push(r.entities === 0 ? 0 : r.working / r.entities);
    }
  }
  const mean = (xs: number[]) => (xs.length === 0 ? undefined : xs.reduce((a, b) => a + b, 0) / xs.length);
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { placed: v.placed, judged: v.judged, mean_per_minute: mean(v.perMinute), mean_working: mean(v.working) }]));
}
