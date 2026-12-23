import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plan, Row } from "./player.ts";

/** Where everything stands on this map (seed 1014). Water is to the east, coal west, iron and copper south. */

const N = 0, E = 4, S = 8, W = 12;

/** The pole between the inserters of two boilers stands at the even one; the last of a row has its own. */
const LAST_BOILER = 3;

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
    { name: "small-electric-pole", x: x + 1, y: y + 1.5 * out }, ...(n % 2 === 0 || n === LAST_BOILER ? [{ name: "small-electric-pole", x: x + 1, y: y - 1.5 * out }] : []),
    { name: "inserter", x, y: y - 1.5 * out, direction: top ? S : N },
    // The lower row's water comes round the end of the coal belt from the upper row's.
    ...(!top && n === 0 ? [13.5, 14.5, 15.5, 16.5].map((py) => ({ name: "pipe", x: 36.5, y: py })) : []),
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
  const x = -57.5 + 14 * (n % 2), y = 40.5 + 5 * Math.floor(n / 2);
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
    ...(pole ? poles([[cx + 3, cy - 1], [cx + 7, cy - 1]]) : []),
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
export function smelterColumn(ore: "i" | "c" | "s", cx: number, from: number, to: number, furnace: string = "stone-furnace", only?: "west" | "east"): { plans: Plan[][]; units: number } {
  const plans: Plan[][] = [];
  let units = 0;
  const good = (x: number, y: number) => {
    const under = oreUnder(x, y);
    return (under[ore] ?? 0) >= 13 && Object.keys(under).length === 1;
  };
  for (let y = from, k = 0; y <= to; y += 3, k++) {
    const west = only !== "east" && good(cx, y), east = only !== "west" && good(cx + 10, y);
    units += Number(west) + Number(east);
    // A line of poles reaches the row above it and its own, so the last row has one whatever its number.
    const pole = k % 2 === 1 || y + 3 > to;
    if (west || east || pole) {
      const plan = smelterPlan(cx, y, { west, east }, furnace, pole);
      plans.push(west || east ? plan : plan.filter((e) => e.name.endsWith("pole")));
    }
  }
  return { plans, units };
}

/** Every row of smelters by name, for telling when its ore is spent. */
export const rows = new Map<string, Row>();

/** The second round of a column: in each row a drill on the strip between the two spent ones, feeding the same furnace from its other side. */
function secondRound(ore: "i" | "c", cx: number, column: { plans: Plan[][] }): Plan[][] {
  const out: Plan[][] = [];
  for (const plan of column.plans) {
    const drills = plan.filter((e) => e.name === "electric-mining-drill");
    const cy = drills[0]?.y;
    if (cy === undefined) {
      continue;
    }
    const under = oreUnder(cx + 5, cy);
    if ((under[ore] ?? 0) < 13 || Object.keys(under).length !== 1) {
      continue;
    }
    const name = `${cx},${cy}`;
    const next: Plan = { name: "electric-mining-drill", x: cx + 5, y: cy, direction: W, after: name };
    const store: Plan = { name: "iron-chest", x: cx, y: cy, after: name };
    rows.set(name, { drills, next, store });
    plan.filter((e) => !e.name.endsWith("pole")).forEach((e) => { e.row = name; });
    out.push([
      store, { name: "steel-furnace", x: cx + 2.5, y: cy + 0.5, after: name }, next, { name: "inserter", x: cx + 1, y: cy, direction: E, after: name },
    ]);
  }
  return out;
}

/** From the engines down to the iron. */
export const southLine: Plan[] = poles([[37.5, 3.5], [40.5, 9.5], [40.5, 16.5], [40.5, 22.5], [40.5, 29.5], [37.5, 35.5], [33.5, 41.5]]);
export const ironEast = smelterColumn("i", 27.5, 46.5, 70.5);
export const ironWest = smelterColumn("i", 13.5, 46.5, 58.5);
export const copperWest = smelterColumn("c", 1.5, 56.5, 77.5);
export const copperEast = smelterColumn("c", 16.5, 62.5, 74.5, "stone-furnace", "west");
/** The narrow strip east of the iron's last column: two drills that feed furnaces to their south. */
export const ironEdge: Plan[] = [
  ...poles([[41.5, 51.5], [41.5, 58.5]]),
  ...[49.5, 56.5].flatMap((y): Plan[] => [
    { name: "iron-chest", x: 40.5, y: y + 5 }, { name: "inserter", x: 40.5, y: y + 4, direction: N }, { name: "steel-furnace", x: 40, y: y + 2.5 }, { name: "electric-mining-drill", x: 40.5, y, direction: S },
  ]),
];

/** They sweep the map round the factory for ore, the home patch of iron being too small for the whole game. */
export const radars: Plan[] = [...poles([[-22.5, -19.5]]), ...[-19.5, -16.5].flatMap((y): Plan[] => [{ name: "radar", x: -24.5, y }, { name: "radar", x: -20.5, y }])];

/** The northern rim of the iron, which no column reaches: drills in a row that feed furnaces to their north. */
export const ironRim: Plan[] = [
  ...poles([[28.5, 38.5], [22.5, 38.5], [19.5, 38.5]]),
  ...[27.5, 24.5, 21.5, 18.5, 30.5].flatMap((x): Plan[] => [
    { name: "iron-chest", x, y: 36.5 }, { name: "inserter", x, y: 37.5, direction: S }, { name: "steel-furnace", x: x + (x === 30.5 ? 0.5 : -0.5), y: 39 }, { name: "electric-mining-drill", x, y: 41.5 },
  ]),
];
/** One more on the strip beside the copper, once the row east of it is spent. */
export const ironStrip: Plan[] = [
  ...poles([[25.5, 62.5]]), { name: "iron-chest", x: 26.5, y: 61.5 }, { name: "inserter", x: 25.5, y: 61.5, direction: W }, { name: "steel-furnace", x: 24, y: 62 },
  { name: "electric-mining-drill", x: 21.5, y: 61.5, direction: E },
].map((e): Plan => ({ ...e, after: "27.5,61.5" }));
export const ironAgain = [...secondRound("i", 27.5, ironEast), ...secondRound("i", 13.5, ironWest)];
export const copperAgain = [...secondRound("c", 1.5, copperWest), ...secondRound("c", 16.5, copperEast)];
/** The same smelters with furnaces twice as fast, which keep up with their drills. */
export const faster = (plans: Plan[][]): Plan[] => plans.flat().map((e) => (e.name === "stone-furnace" ? { ...e, name: "steel-furnace" } : e));
export const stoneField = smelterColumn("s", -50.5, -19.5, -13.5);

/** Stone as it is, for rails: drills that fill a chest themselves, on the rims of the field and, once its rows are spent, between them. */
export const rawStone: Plan[] = [
  ...[-22.5, -9.5].flatMap((y): Plan[] => [{ name: "iron-chest", x: -47.5, y }, { name: "electric-mining-drill", x: -45.5, y, direction: W }]),
  ...poles([[-47.5, -21.5], [-47.5, -10.5]]),
];
export const stoneAgain: Plan[] = stoneField.plans.flatMap((plan) => {
  const drills = plan.filter((e) => e.name === "electric-mining-drill"), cy = drills[0]!.y, name = `stone ${cy}`;
  const next: Plan = { name: "electric-mining-drill", x: -45.5, y: cy, direction: W, after: name };
  const store: Plan = { name: "iron-chest", x: -50.5, y: cy, after: name };
  rows.set(name, { drills, next, store });
  plan.filter((e) => !e.name.endsWith("pole")).forEach((e) => { e.row = name; });
  return [store, { name: "iron-chest", x: -47.5, y: cy, after: name }, next];
});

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

/** From the green science down to the circuits, and to the blue science. */
export const circuitLine: Plan[] = poles([[-38.5, 22.5], [-38.5, 28.5], [-38.5, 34.5]]);
export const blueLine: Plan[] = poles([[-48.5, 16.5]]);

/** Steel south of the iron: a chest with plates and coal, a furnace, a chest. Three rows of five. */
export function steelPlan(col: number, row: number, furnace: string): Plan[] {
  const x = 12.5 + 7 * col, y = 79.5 + 3 * row;
  const poleY = 79.5 + 3 * (2 * Math.floor(row / 2)) + 1;
  return [
    ...poles([[x + 1, poleY], [x + 4, poleY]]),
    { name: "iron-chest", x, y }, { name: "inserter", x: x + 1, y, direction: W }, { name: furnace, x: x + 2.5, y: y + 0.5 }, { name: "inserter", x: x + 4, y, direction: W }, { name: "iron-chest", x: x + 5, y },
  ];
}
export const steelLine: Plan[] = poles([[10.5, 80.5]]);

/** From the labs west to the stone and the machine that makes the turrets' magazines. */
export const westLine: Plan[] = poles([[-13.5, 4.5], [-15.5, 0.5], [-21.5, 0.5], [-27.5, 0.5], [-33.5, 0.5], [-39.5, 0.5], [-43.5, -3.5], [-43.5, -7.5], [-43.5, -11.5], [-43.5, -17.5], [-47.5, -17.5], [-53.5, -18.5], [-56.5, -24.5], [-59.5, -20.5]]);

/** One machine makes magazines for the two belts that run round the factory, one along the north, one down the west, the south and the east. */
export const magazines: Plan[] = [
  { name: "iron-chest", x: -57.5, y: -19.5 }, { name: "inserter", x: -57.5, y: -20.5, direction: S },
  { name: "assembling-machine-1", x: -57.5, y: -22.5, recipe: "firearm-magazine" },
  { name: "inserter", x: -57.5, y: -24.5, direction: S }, { name: "inserter", x: -59.5, y: -22.5, direction: E },
];

/** The same machine on piercing rounds, which the belts then carry behind the plain ones. */
export const piercing: Plan[] = [{ name: "assembling-machine-1", x: -57.5, y: -22.5, recipe: "piercing-rounds-magazine", change: true }];

const belt = (n: number, at: (i: number) => { x: number; y: number }, direction: number): Plan[] => Array.from({ length: n }, (_, i) => ({ name: "transport-belt", ...at(i), direction }));
export const beltNorth: Plan[] = belt(102, (i) => ({ x: -57.5 + i, y: -25.5 }), E);
export const beltWest: Plan[] = belt(113, (i) => ({ x: -60.5, y: -22.5 + i }), S);
export const beltSouth: Plan[] = belt(174, (i) => ({ x: -60.5 + i, y: 90.5 }), E);
export const beltEast: Plan[] = belt(41, (i) => ({ x: 113.5, y: 90.5 - i }), N);

/** East of the iron, inside the belts and before they reach round: filled by hand. */
export const yardTurrets: Plan[] = [48, 56, 64, 72].flatMap((y) => [{ name: "gun-turret", x: 43, y }, { name: "gun-turret", x: 43, y: y + 2 }]);

/** Round the power, between it and the lake: without it nothing else runs. */
export const powerTurrets: Plan[] = [[41, -6], [43, -6], [46, 1], [46, 3], [43, 19], [43, 21], [43, 30], [43, 32]].map(([x, y]) => ({ name: "gun-turret", x: x!, y: y! }));

/** A turret beside a belt and the burner inserter that fills it from there, which no loss of power stops. */
const turret = (x: number, y: number, side: "north" | "west" | "south" | "east"): Plan[] => {
  const inserter = { north: { x: x + 0.5, y: y + 1.5, direction: S }, south: { x: x + 0.5, y: y - 1.5, direction: N }, west: { x: x + 1.5, y: y + 0.5, direction: E }, east: { x: x - 1.5, y: y + 0.5, direction: W } }[side];
  return [{ name: "gun-turret", x, y }, { name: "burner-inserter", ...inserter, items: { coal: 2 } }];
};
export const turretsNorth: Plan[][] = [32, 4, -24, -52, 18, -10, -38].flatMap((x) => [[4, 6, 8], [0, 2, 10, 12]].map((ds) => ds.flatMap((d) => turret(x + d, -28, "north")))).sort((a, b) => b.length - a.length).reverse();
export const turretsWest: Plan[][] = [-14, 22, 58, 4, 40, 76].map((y) => [0, 2, 4, 6].flatMap((d) => turret(-63, y + d, "west")));
/** A second line on the other side of the western belt: the nests nearest the factory are there. */
export const turretsWestInner: Plan[][] = [22, 4, 58, -14].map((y) => [0, 2, 4, 6].flatMap((d) => turret(-58, y + d, "east")));
export const turretsSouth: Plan[][] = [98, 54, 10, -34, 76, 32, -12, -56].map((x) => [0, 2, 4].flatMap((d) => turret(x + d, 93, "south")));
export const turretsEast: Plan[][] = [54, 80, 67].map((y) => [0, 2, 4, 6].flatMap((d) => turret(116, y + d, "east")));

/** From the iron on to the copper. */
export const copperLine: Plan[] = poles([[25.5, 48.5], [20.5, 48.5], [20.5, 54.5], [14.5, 56.5]]);
