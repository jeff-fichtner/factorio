import type { Plan, Player, Point } from "./player.ts";
import { HOP, size } from "./pipes.ts";

/** The land as the map shows it, a letter for each tile (see the terrain tool), and what of it is spoken for. */

export interface Box { left: number; top: number; right: number; bottom: number }

/** Nothing can be built on these: water, cliffs, what is not on the map, buildings that stand, oil (which takes a pumpjack only). */
const HARD = "~#?BXO";
const ORE = "icksu";

export const grow = (b: Box, by: number): Box => ({ left: b.left - by, top: b.top - by, right: b.right + by, bottom: b.bottom + by });
export const inside = (b: Box, p: Point): boolean => p.x >= b.left && p.x < b.right && p.y >= b.top && p.y < b.bottom;
export const middle = (b: Box): Point => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 });
export const apart = (b: Box, p: Point): number => Math.hypot(Math.max(b.left - p.x, 0, p.x - b.right), Math.max(b.top - p.y, 0, p.y - b.bottom));

/** The box round a layout. */
export function boxOf(plan: Plan[]): Box {
  const out = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const e of plan) {
    const [w, h] = size(e);
    out.left = Math.min(out.left, e.x - w / 2);
    out.top = Math.min(out.top, e.y - h / 2);
    out.right = Math.max(out.right, e.x + w / 2);
    out.bottom = Math.max(out.bottom, e.y + h / 2);
  }
  return out;
}

/** The tiles a thing stands on. */
export function tilesOf(e: Plan): [number, number][] {
  const [w, h] = size(e);
  const out: [number, number][] = [];
  for (let x = Math.floor(e.x - w / 2 + 0.01); x < e.x + w / 2 - 0.01; x++) {
    for (let y = Math.floor(e.y - h / 2 + 0.01); y < e.y + h / 2 - 0.01; y++) {
      out.push([x, y]);
    }
  }
  return out;
}

interface Sums { hard: Uint32Array; ore: Uint32Array; trees: Uint32Array; taken: Uint32Array }

export interface Patch { letter: string; tiles: number; box: Box; middle: Point }

/** Free, close beside something planned (room to walk, where a pole or pipe may still go), or planned on. */
const FREE = 0, BESIDE = 1, PLANNED = 2;

export class Ground {
  readonly box: Box;
  readonly width: number;
  readonly height: number;
  readonly #rows: string[];
  readonly #taken: Uint8Array;
  /** Tiles where a fluid stands: a pipe set down beside one joins it. */
  readonly fluid = new Set<string>();
  /** Tiles an underground pipe passes, with the way it runs: a second one set down in the same line there would part the two ends. */
  readonly under = new Set<string>();
  /** For each letter group, sums over the rectangle from the corner, for counting in any rectangle at once. */
  #sums: Sums | undefined;
  /** Those that what is planned does not change. */
  #still: Sums | undefined;

  constructor(left: number, top: number, rows: string[]) {
    this.#rows = rows;
    this.height = rows.length;
    this.width = rows[0]!.length;
    this.box = { left, top, right: left + this.width, bottom: top + this.height };
    this.#taken = new Uint8Array(this.width * this.height);
  }

  static async read(p: Player, box: Box): Promise<Ground> {
    const rows: string[] = [];
    const PART = 256;
    for (let top = box.top; top < box.bottom; top += PART) {
      const strips: string[] = Array.from({ length: Math.min(PART, box.bottom - top) }, () => "");
      for (let left = box.left; left < box.right; left += PART) {
        const area = { left_top: { x: left, y: top }, right_bottom: { x: Math.min(left + PART, box.right), y: Math.min(top + PART, box.bottom) } };
        const answer = await p.op<{ rows: Record<string, string> }>("terrain", { area });
        Object.values(answer.rows).forEach((row, i) => { strips[i] += row; });
      }
      rows.push(...strips);
    }
    return new Ground(box.left, box.top, rows);
  }

  /** The same land with nothing planned on it. */
  bare(): Ground {
    return new Ground(this.box.left, this.box.top, this.#rows);
  }

  at(x: number, y: number): string {
    return this.#rows[y - this.box.top]?.[x - this.box.left] ?? "?";
  }

  isHard(x: number, y: number): boolean {
    return HARD.includes(this.at(x, y));
  }

  #index(x: number, y: number): number {
    return x < this.box.left || x >= this.box.right || y < this.box.top || y >= this.box.bottom ? -1 : (y - this.box.top) * this.width + x - this.box.left;
  }

  /** Whether a single tile is open for a pole or a pipe. */
  isOpen(x: number, y: number): boolean {
    const i = this.#index(x, y);
    return i >= 0 && this.#taken[i]! < PLANNED && !this.isHard(x, y);
  }

  /** Whether every part of a layout stands on open ground: clear of what is planned and of the room to walk beside it. */
  fits(plan: Plan[], beside = false): boolean {
    return plan.every((e) => tilesOf(e).every(([x, y]) => {
      const i = this.#index(x, y);
      return i >= 0 && this.#taken[i]! <= (beside ? BESIDE : FREE) && !this.isHard(x, y);
    }));
  }

  /** Speaks for the ground of a layout, with so many tiles beside it left to walk on. */
  take(plan: Plan[], margin: number): void {
    plan.forEach((e, i) => {
      const next = plan[i + 1];
      // The two ends of an underground pipe stand one after the other in a plan.
      if (e.name === "pipe-to-ground" && next?.name === "pipe-to-ground" && (e.x === next.x) !== (e.y === next.y) && Math.abs(e.x - next.x) + Math.abs(e.y - next.y) <= HOP) {
        const way = e.y === next.y ? "h" : "v", steps = Math.abs(e.x - next.x) + Math.abs(e.y - next.y);
        for (let k = 0; k <= steps; k++) {
          this.under.add(`${Math.floor(e.x + ((next.x - e.x) * k) / steps)},${Math.floor(e.y + ((next.y - e.y) * k) / steps)},${way}`);
        }
      }
    });
    for (const e of plan) {
      for (const [x, y] of tilesOf(e)) {
        for (let dx = -margin; dx <= margin; dx++) {
          for (let dy = -margin; dy <= margin; dy++) {
            const i = this.#index(x + dx, y + dy);
            if (i >= 0) {
              this.#taken[i] = Math.max(this.#taken[i]!, dx === 0 && dy === 0 ? PLANNED : BESIDE);
            }
          }
        }
        if (/pipe|pump|boiler|steam-engine|refinery|chemical-plant/.test(e.name)) {
          this.fluid.add(`${x},${y}`);
        }
      }
    }
    this.#sums = undefined;
  }

  #sum(): Sums {
    if (this.#sums === undefined) {
      const w = this.width + 1;
      const make = (is: (x: number, y: number) => boolean) => {
        const s = new Uint32Array(w * (this.height + 1));
        for (let y = 0; y < this.height; y++) {
          let row = 0;
          for (let x = 0; x < this.width; x++) {
            row += is(x, y) ? 1 : 0;
            s[(y + 1) * w + x + 1] = s[y * w + x + 1]! + row;
          }
        }
        return s;
      };
      const has = (letters: string) => (x: number, y: number) => letters.includes(this.#rows[y]![x]!);
      this.#sums = { hard: this.#still?.hard ?? make(has(HARD)), ore: this.#still?.ore ?? make(has(ORE)), trees: this.#still?.trees ?? make(has("to")), taken: make((x, y) => this.#taken[y * this.width + x]! > 0) };
      this.#still = this.#sums;
    }
    return this.#sums;
  }

  /** How many tiles in a rectangle are hard, hold ore, hold trees or rocks, or are spoken for. One that reaches over the edge is all hard. */
  count(left: number, top: number, w: number, h: number, of: "hard" | "ore" | "trees" | "taken"): number {
    const x = left - this.box.left, y = top - this.box.top, wide = this.width + 1;
    if (x < 0 || y < 0 || x + w > this.width || y + h > this.height) {
      return w * h;
    }
    const s = this.#sum()[of];
    return s[(y + h) * wide + x + w]! - s[y * wide + x + w]! - s[(y + h) * wide + x]! + s[y * wide + x]!;
  }

  /** Whether a rectangle is free land without ore. */
  isClear(left: number, top: number, w: number, h: number): boolean {
    return this.count(left, top, w, h, "hard") === 0 && this.count(left, top, w, h, "taken") === 0 && this.count(left, top, w, h, "ore") === 0;
  }

  /** The tiles of each ore an electric drill at a place mines. */
  oreUnder(x: number, y: number): Record<string, number> {
    const out: Record<string, number> = {};
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        const letter = this.at(Math.floor(x) + dx, Math.floor(y) + dy);
        if (ORE.includes(letter)) {
          out[letter] = (out[letter] ?? 0) + 1;
        }
      }
    }
    return out;
  }

  /** The fields of an ore: tiles no more than two apart belong to one. Oil counts by its wells, which stand further apart. */
  patches(letter: string): Patch[] {
    const gap = letter === "O" ? 24 : 3;
    const cell = (v: number) => Math.floor(v / gap);
    const cells = new Map<string, [number, number][]>();
    this.#rows.forEach((row, dy) => {
      for (let dx = row.indexOf(letter); dx >= 0; dx = row.indexOf(letter, dx + 1)) {
        const x = this.box.left + dx, y = this.box.top + dy, key = `${cell(x)},${cell(y)}`;
        (cells.get(key) ?? cells.set(key, []).get(key)!).push([x, y]);
      }
    });
    const out: Patch[] = [];
    while (cells.size > 0) {
      const open = [cells.keys().next().value!];
      const tiles: [number, number][] = [];
      while (open.length > 0) {
        const key = open.pop()!;
        const there = cells.get(key);
        if (there === undefined) {
          continue;
        }
        tiles.push(...there);
        cells.delete(key);
        const [cx, cy] = key.split(",").map(Number) as [number, number];
        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            open.push(`${cx + ox},${cy + oy}`);
          }
        }
      }
      const box = boxOf(tiles.map(([x, y]) => ({ name: "tile", x: x + 0.5, y: y + 0.5 })));
      const sum = tiles.reduce((s, [x, y]) => ({ x: s.x + x, y: s.y + y }), { x: 0, y: 0 });
      out.push({ letter, tiles: tiles.length, box, middle: { x: sum.x / tiles.length + 0.5, y: sum.y / tiles.length + 0.5 } });
    }
    return out.sort((a, b) => b.tiles - a.tiles);
  }
}
