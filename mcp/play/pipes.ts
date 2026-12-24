import type { Plan } from "./player.ts";

const N = 0, E = 4, S = 8, W = 12;
/** Tiles from one end of an underground pipe to the other, at most. */
export const HOP = 10;

const pipe = (x: number, y: number): Plan => ({ name: "pipe", x, y });

/** What fills the tiles strictly between two pipes on one line: underground pipes, which touch nothing they pass. */
function between(ax: number, ay: number, bx: number, by: number, keepOff: (x: number, y: number) => boolean): Plan[] {
  const dx = Math.sign(bx - ax), dy = Math.sign(by - ay);
  const length = Math.abs(bx - ax) + Math.abs(by - ay) - 1;
  const [back, ahead] = dx !== 0 ? (dx > 0 ? [W, E] : [E, W]) : (dy > 0 ? [N, S] : [S, N]);
  const spot = (k: number) => ({ x: ax + dx * k, y: ay + dy * k });
  const out: Plan[] = [];
  let k = 1;
  while (k <= length) {
    const left = length - k + 1;
    if (left === 1) {
      out.push(pipe(spot(k).x, spot(k).y));
      break;
    }
    // The far end: as far as it goes, on a free tile, leaving no single tile over and a free tile for the next one's start.
    let far = Math.min(HOP, left - 1);
    const free = (n: number) => !keepOff(spot(k + n).x, spot(k + n).y) && (n === left - 1 || !keepOff(spot(k + n + 1).x, spot(k + n + 1).y));
    while (far > 1 && (!free(far) || left - 1 - far === 1)) {
      far--;
    }
    out.push({ name: "pipe-to-ground", ...spot(k), direction: back }, { name: "pipe-to-ground", ...spot(k + far), direction: ahead });
    k += far + 1;
  }
  return out;
}

/** A pipeline through these points, each on one line with the one before: a pipe at every point, underground in between. */
export function pipeline(points: [number, number][], keepOff: (x: number, y: number) => boolean = () => false): Plan[] {
  const out: Plan[] = [pipe(...points[0]!)];
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!, [bx, by] = points[i]!;
    if (ax !== bx && ay !== by) {
      throw new Error(`${ax},${ay} and ${bx},${by} are not on one line`);
    }
    out.push(...between(ax, ay, bx, by, keepOff), pipe(bx, by));
  }
  return out;
}

/** Throws when two parts of a layout stand on one tile, naming both. The same thing planned twice is one thing. */
export function mustNotOverlap(plan: Plan[]): void {
  const taken = new Map<string, Plan>();
  for (const e of plan) {
    const [w, h] = size(e);
    for (let x = Math.floor(e.x - w / 2 + 0.01); x < e.x + w / 2 - 0.01; x++) {
      for (let y = Math.floor(e.y - h / 2 + 0.01); y < e.y + h / 2 - 0.01; y++) {
        const other = taken.get(`${x},${y}`);
        if (other !== undefined && !(other.name === e.name && other.x === e.x && other.y === e.y && (other.direction ?? 0) === (e.direction ?? 0))) {
          throw new Error(`${e.name} at ${e.x},${e.y} and ${other.name} at ${other.x},${other.y} both stand on ${x},${y}`);
        }
        taken.set(`${x},${y}`, e);
      }
    }
  }
}

const SIZE: Record<string, [number, number]> = {
  "gun-turret": [2, 2], "stone-furnace": [2, 2], "steel-furnace": [2, 2], "burner-mining-drill": [2, 2], "electric-mining-drill": [3, 3], "assembling-machine-1": [3, 3],
  "assembling-machine-2": [3, 3], "chemical-plant": [3, 3], "oil-refinery": [5, 5], lab: [3, 3], boiler: [3, 2], "steam-engine": [3, 5], pumpjack: [3, 3], pump: [1, 2], radar: [3, 3], "storage-tank": [3, 3], "rocket-silo": [9, 9],
};

/** Width and height of a thing as it stands. */
export function size(e: Plan): [number, number] {
  const [w, h] = SIZE[e.name] ?? [1, 1];
  return (e.direction ?? 0) % 8 === 4 ? [h, w] : [w, h];
}

/** Pairs of plain pipes that touch: what a plan must only have where one fluid is meant to go from the one to the other. */
export function touching(a: Plan[], b: Plan[]): string[] {
  const places = new Set(b.filter((e) => e.name === "pipe").map((e) => `${e.x},${e.y}`));
  const own = new Set(a.map((e) => `${e.x},${e.y}`));
  return a.filter((e) => e.name === "pipe").flatMap((e) => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => `${e.x + dx!},${e.y + dy!}`).filter((n) => places.has(n) && !own.has(n)).map((n) => `${e.x},${e.y} and ${n}`));
}
