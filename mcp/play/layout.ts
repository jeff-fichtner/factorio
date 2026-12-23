import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plan } from "./player.ts";

/** Where everything stands on this map (seed 1014). Water is to the east, coal west, iron and copper south. */

const N = 0, E = 4, S = 8, W = 12;

/**
 * Steam power: boilers in two rows either side of a coal belt at y 14.5, two engines behind each, numbered from the east.
 * A pipe between boiler and engines leaves room for the poles that reach the inner engine.
 */
export function boiler(n: number, row: "top" | "bottom"): Plan[] {
  const x = 34.5 - 3 * n;
  const top = row === "top";
  if (top && n === 0) {
    return [
      { name: "boiler", x, y: 12, direction: N }, { name: "steam-engine", x, y: 8.5, direction: N }, { name: "steam-engine", x, y: 3.5, direction: N },
      { name: "inserter", x, y: 13.5, direction: S }, { name: "small-electric-pole", x: 37.5, y: 8.5 },
    ];
  }
  const y = top ? 12 : 17, out = top ? -1 : 1;
  return [
    { name: "boiler", x, y, direction: top ? N : S }, { name: "pipe", x, y: y + 1.5 * out },
    { name: "steam-engine", x, y: y + 4.5 * out, direction: N }, { name: "steam-engine", x, y: y + 9.5 * out, direction: N },
    { name: "small-electric-pole", x: x + 1, y: y + 1.5 * out }, ...(n % 2 === 0 ? [{ name: "small-electric-pole", x: x + 1, y: y - 1.5 * out }] : []),
    { name: "inserter", x, y: y - 1.5 * out, direction: top ? S : N },
  ];
}

export const directions = { N, E, S, W };

const poles = (list: [number, number][]): Plan[] => list.map(([x, y]) => ({ name: "small-electric-pole", x, y }));

/** From the engines west along the top of the power block to the labs. */
export const powerLine: Plan[] = poles([[33.5, 0.5], [27.5, -0.5], [21.5, -0.5], [15.5, -0.5], [9.5, -0.5], [3.5, 0.5], [-3.5, 0.5]]);

/** Sixteen labs, four by four, with the poles in the gaps between their columns. */
export const labs: Plan[] = [2.5, 5.5, 8.5, 11.5].flatMap((y) => [2.5, -1.5, -5.5, -9.5].map((x) => ({ name: "lab", x, y })));
export const labPoles: Plan[] = poles([4.5, 10.5].flatMap((y) => [-3.5, 0.5, -7.5].map((x): [number, number] => [x, y])));

/** An assembler with a chest it is fed from and a chest it fills: hauled to and from by hand. */
export interface Cell { recipe: string; machine: string; col: number; row: number; inserter?: string }

const COLS = [-23.5, -33.5, -43.5, -53.5];
export const cellPlace = (c: Cell) => ({ x: COLS[c.col]!, y: 3.5 + 3 * c.row });

/** Left to right: chest, inserter, assembler, inserter, chest. Poles stand under the inserters of every second row. */
export function cellPlan(c: Cell): Plan[] {
  const { x, y } = cellPlace(c);
  const inserter = c.inserter ?? "inserter";
  const poleY = 3.5 + 3 * (2 * Math.floor(c.row / 2)) + 1;
  return [
    ...poles([[x + 5, poleY], [x + 1, poleY]]),
    { name: "iron-chest", x, y }, { name: inserter, x: x + 1, y, direction: W },
    { name: c.machine, x: x + 3, y, recipe: c.recipe },
    { name: inserter, x: x + 5, y, direction: W }, { name: "iron-chest", x: x + 6, y },
  ];
}

/** Electronic circuits with their copper cable made beside them: copper left, iron from above, circuits right. */
export function circuitPlan(n: number, machine: string): Plan[] {
  const x = -57.5 + 14 * (n % 2), y = 35.5 + 5 * Math.floor(n / 2);
  return [
    ...poles([[x + 1, y + 1], [x + 5, y], [x + 9, y + 1]]),
    { name: "iron-chest", x, y }, { name: "fast-inserter", x: x + 1, y, direction: W },
    { name: machine, x: x + 3, y, recipe: "copper-cable" },
    { name: "fast-inserter", x: x + 5, y: y - 1, direction: W }, { name: "fast-inserter", x: x + 5, y: y + 1, direction: W },
    { name: machine, x: x + 7, y, recipe: "electronic-circuit" },
    { name: "iron-chest", x: x + 7, y: y - 3 }, { name: "fast-inserter", x: x + 7, y: y - 2, direction: N },
    { name: "fast-inserter", x: x + 9, y, direction: W }, { name: "iron-chest", x: x + 10, y },
  ];
}

/** An electric drill that drops ore into a furnace, whose plates go to a chest two such units share. cy is the drills' middle row. */
export function smelterPlan(cx: number, cy: number, sides: { west: boolean; east: boolean }, furnace: string, pole: boolean): Plan[] {
  return [
    ...(pole ? poles([...(sides.west ? [[cx + 3, cy - 1] as [number, number]] : []), [cx + 7, cy - 1]]) : []),
    { name: "iron-chest", x: cx + 5, y: cy },
    ...(sides.west ? [
      { name: "electric-mining-drill", x: cx, y: cy, direction: E }, { name: furnace, x: cx + 2.5, y: cy + 0.5 },
      { name: "inserter", x: cx + 4, y: cy, direction: W },
    ] : []),
    ...(sides.east ? [
      { name: "electric-mining-drill", x: cx + 10, y: cy, direction: W }, { name: furnace, x: cx + 7.5, y: cy + 0.5 },
      { name: "inserter", x: cx + 6, y: cy, direction: E },
    ] : []),
  ];
}

const GROUND = JSON.parse(readFileSync(join(import.meta.dirname, "terrain.json"), "utf8")) as { left: number; top: number; rows: string[] };

/** The tiles of each ore an electric drill at a place mines. */
export function oreUnder(x: number, y: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (let dx = -2; dx <= 2; dx++) {
    for (let dy = -2; dy <= 2; dy++) {
      const tile = GROUND.rows[Math.floor(y + dy) - GROUND.top]?.[Math.floor(x + dx) - GROUND.left] ?? ".";
      if ("icks".includes(tile)) {
        out[tile] = (out[tile] ?? 0) + 1;
      }
    }
  }
  return out;
}

/** A column of smelter units down a patch: every row where a drill sees enough of the one ore and none of another. */
export function smelterColumn(ore: "i" | "c" | "s", cx: number, from: number, to: number, furnace = "stone-furnace", only?: "west" | "east"): { plans: Plan[][]; units: number } {
  const plans: Plan[][] = [];
  let units = 0;
  const good = (x: number, y: number) => {
    const under = oreUnder(x, y);
    return (under[ore] ?? 0) >= 13 && Object.keys(under).length === 1;
  };
  for (let y = from, k = 0; y <= to; y += 3, k++) {
    const west = only !== "east" && good(cx, y), east = only !== "west" && good(cx + 10, y);
    units += Number(west) + Number(east);
    if (west || east || k % 2 === 1) {
      const plan = smelterPlan(cx, y, { west, east }, furnace, k % 2 === 1);
      plans.push(west || east ? plan : plan.filter((e) => e.name.endsWith("pole")));
    }
  }
  return { plans, units };
}

/** From the engines down to the iron. */
export const southLine: Plan[] = poles([[37.5, 3.5], [40.5, 9.5], [40.5, 16.5], [40.5, 22.5], [40.5, 29.5], [37.5, 35.5], [33.5, 41.5]]);
export const ironEast = smelterColumn("i", 27.5, 46.5, 70.5);
export const ironWest = smelterColumn("i", 13.5, 46.5, 58.5);
export const copperWest = smelterColumn("c", 1.5, 56.5, 77.5);
export const copperEast = smelterColumn("c", 16.5, 62.5, 74.5, "stone-furnace", "west");
export const stoneField = smelterColumn("s", -50.5, -19.5, -13.5);

/** Coal for the furnaces and the first boilers, dug into a chest. */
export const coalLine: Plan[] = poles([[-13.5, 4.5], [-13.5, 10.5], [-13.5, 17.5], [-13.5, 24.5], [-13.5, 30.5], [-13.5, 36.5], [-16.5, 39.5]]);
export const coalChest: Plan[] = [
  { name: "iron-chest", x: -16.5, y: 41.5 }, { name: "electric-mining-drill", x: -14.5, y: 41.5, direction: W }, { name: "electric-mining-drill", x: -18.5, y: 41.5, direction: E },
];
export const moreCoal: Plan[] = [
  ...poles([[-16.5, 43.5], [-16.5, 49.5]]),
  ...[44.5, 47.5, 50.5].flatMap((y): Plan[] => [{ name: "iron-chest", x: -16.5, y }, { name: "electric-mining-drill", x: -14.5, y, direction: W }, { name: "electric-mining-drill", x: -18.5, y, direction: E }]),
];
/** The first boiler is fed from a chest filled by hand, so that a stop on the belt cannot stop everything. */
export const reserve: Plan[] = [{ name: "iron-chest", x: 34.5, y: 14.5 }, { name: "small-electric-pole", x: 38.5, y: 13.5 }, { name: "small-electric-pole", x: 33.5, y: 13.5 }];
export const water: Plan[] = [{ name: "offshore-pump", x: 43.5, y: 12.5, direction: E }, ...[36.5, 37.5, 38.5, 39.5, 40.5, 41.5, 42.5].map((x) => ({ name: "pipe", x, y: 12.5 }))];

/** The coal belt: up from the coal, then east between the boilers. */
export const coalBelt: Plan[] = [
  ...Array.from({ length: 38 }, (_, i) => ({ name: "transport-belt", x: -8.5, y: 52.5 - i, direction: N })),
  ...Array.from({ length: 42 }, (_, i) => ({ name: "transport-belt", x: -8.5 + i, y: 14.5, direction: E })),
];
const COAL_ROWS = [38.5, 41.5, 45.5, 48.5, 52.5];
/** Two drills on the coal belt, and the pole that reaches them. */
export const coalDrills = (k: number): Plan[] => [
  { name: "small-electric-pole", x: -9.5, y: [36.5, 43.5, 43.5, 50.5, 50.5][k]! },
  { name: "electric-mining-drill", x: -10.5, y: COAL_ROWS[k]!, direction: E }, { name: "electric-mining-drill", x: -6.5, y: COAL_ROWS[k]!, direction: W },
];

/** Gun turrets in pairs round everything that stands. */
export const guards: Plan[] = ([
  [13, 40], [34, 39], [-26, 40], [-6, 66], [-28, 6], [-6, -5], [44, 56], [16, -5], [12, 82], [-26, 50], [46, 4], [-28, 18], [32, 76], [36, -5], [-24, -6], [-8, 56], [44, 66], [24, 80],
] as [number, number][]).flatMap(([x, y]) => [{ name: "gun-turret", x, y }, { name: "gun-turret", x: x + 2, y }]);

/** From the iron on to the copper. */
export const copperLine: Plan[] = poles([[25.5, 48.5], [20.5, 48.5], [20.5, 54.5], [14.5, 56.5]]);
