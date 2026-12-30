import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { join } from "node:path";

/**
 * Makes a new game on a map drawn at random, with the game's default settings, and begins a fair run on it before anything is done in it:
 * node play/start.ts <name> [seed]. Give a seed only for practice.
 */
const [name, asked] = process.argv.slice(2);
if (name === undefined) {
  throw new Error("name the game");
}
const seed = asked === undefined ? randomInt(0, 2 ** 32) : Number(asked);
const tool = (which: string, args: object) => execFileSync(process.execPath, [join(import.meta.dirname, "tool.ts"), which, JSON.stringify(args)], { encoding: "utf8" });
console.log(asked === undefined ? "drawn" : "given", "seed", seed);
console.log(tool("new_game", { name, seed, window: false }));
console.log(tool("run", { action: "start", name, fair: true }));
