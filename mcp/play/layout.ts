import { type Ground, tilesOf } from "./ground.ts";
import type { Plan, Point, Row } from "./player.ts";

/**
 * The parts of the factory, each in coordinates of its own: a block of buildings with its poles, its top left corner at 0,0 unless it says
 * otherwise. Where each stands on a map is worked out in site.ts. Everything between them is carried by hand, so a block needs only power.
 */

const N = 0, E = 4, S = 8, W = 12;
const small = (x: number, y: number): Plan => ({ name: "small-electric-pole", x, y });

export const move = (plan: Plan[], dx: number, dy: number): Plan[] => plan.map((e) => ({ ...e, x: e.x + dx, y: e.y + dy }));

/** A layout turned clockwise by quarter turns about 0,0. */
export function turn(plan: Plan[], quarters: number): Plan[] {
  return plan.map((e) => {
    let { x, y } = e;
    for (let i = 0; i < quarters; i++) {
      [x, y] = [-y, x];
    }
    return { ...e, x: x + 0, y: y + 0, ...(e.direction !== undefined || quarters % 2 === 1 ? { direction: ((e.direction ?? 0) + 4 * quarters) % 16 } : {}) };
  });
}

/**
 * Steam power, about a coal belt that runs east along y 0 to a chest at 0,0: the first boiler is fed from it, and what lies in it, brought by
 * the belt or by hand, keeps that one going when the belt stops. Boilers stand on both sides, numbered from the chest, each with two engines behind it. They are fed
 * by burner inserters, which take their own coal from the belt and need no power to begin again. Water comes in at the east end.
 */
export const BOILERS = 5;
export const WATER_INLET: Point = { x: 3, y: -1 };
export function boiler(n: number, row: "top" | "bottom"): Plan[] {
  const x = -3 * n, side = row === "top" ? -1 : 1;
  return [
    { name: "boiler", x, y: 2.5 * side, direction: row === "top" ? N : S }, { name: "burner-inserter", x, y: side, direction: row === "top" ? S : N, items: { coal: 2 } },
    { name: "steam-engine", x, y: 6 * side, direction: N }, { name: "pipe", x, y: 9 * side }, { name: "steam-engine", x, y: 12 * side, direction: N },
    ...(n % 2 === 0 ? [small(x + 1, 9 * side)] : []),
  ];
}
/** The pipe along the east end, which gives water to both rows. */
export const manifold: Plan[] = [-2, -1, 0, 1, 2].map((y) => ({ name: "pipe", x: 2, y }));
export const reserve: Plan[] = [{ name: "iron-chest", x: 0, y: 0 }];
/** Between the engines of the two rows, and on to the belt. */
export const powerLink: Plan[] = [small(4, -6), small(4, 0), small(4, 6), small(1, -1)];

/** Poles beside the belt from the boilers to a gap between drills so far west. */
export function beltPoles(to: number): Plan[] {
  const out: number[] = [];
  let x = 1;
  while (x - 7 > to) {
    // Between the inserters as long as there are boilers.
    x -= x - 6 >= -3 * BOILERS ? 6 : 7;
    out.push(x);
  }
  return [...out, to].map((x) => small(x, -1));
}
export const coalBelt = (length: number): Plan[] => [
  ...Array.from({ length: length - 1 }, (_, i): Plan => ({ name: "transport-belt", x: -length + i, y: 0, direction: E })), { name: "burner-inserter", x: -1, y: 0, direction: W, items: { coal: 2 } },
];
/** A gap with its pole, and west of it up to two drills on each side of the belt. */
export const COAL_PITCH = 7;
export const coalDrill = (gap: number, k: number, side: 1 | -1): Plan => ({ name: "electric-mining-drill", x: gap - 2 - 3 * k, y: 2 * side, direction: side === -1 ? S : N });

/** Sixteen labs, four by four, with the poles in the gaps between their columns. */
export const labs: Plan[] = [1.5, 4.5, 7.5, 10.5].flatMap((y) => [1.5, 5.5, 9.5, 13.5].map((x) => ({ name: "lab", x, y })));
export const labPoles: Plan[] = [3.5, 9.5].flatMap((y) => [3.5, 7.5, 11.5].map((x) => small(x, y)));

/** An assembler with a chest it is fed from and a chest it fills. */
export interface Cell { recipe: string; machine: string }
/** Cells stand in strips, one above the other. Left to right: chest, inserter, assembler, inserter, chest; poles under the inserters of every second one. */
export const STRIP = 6;
export function cellPlan(c: Cell, row: number): Plan[] {
  const y = 1.5 + 3 * row, poleY = 2.5 + 6 * Math.floor(row / 2);
  return [
    small(1.5, poleY), small(5.5, poleY),
    { name: "iron-chest", x: 0.5, y }, { name: "inserter", x: 1.5, y, direction: W },
    { name: c.machine, x: 3.5, y, recipe: c.recipe },
    { name: "inserter", x: 5.5, y, direction: W }, { name: "iron-chest", x: 6.5, y },
  ];
}

/** Electronic circuits with their copper cable made beside them: copper left, iron from above, circuits right. */
export function circuitPlan(machine: string): Plan[] {
  const x = 0.5, y = 3.5;
  return [
    small(x + 1, y + 1), small(x + 5, y), small(x + 9, y + 1),
    { name: "iron-chest", x, y }, { name: "fast-inserter", x: x + 1, y, direction: W },
    { name: machine, x: x + 3, y, recipe: "copper-cable" },
    { name: "fast-inserter", x: x + 5, y: y - 1, direction: W }, { name: "fast-inserter", x: x + 5, y: y + 1, direction: W },
    { name: machine, x: x + 7, y, recipe: "electronic-circuit" },
    { name: "iron-chest", x: x + 7, y: y - 3 }, { name: "fast-inserter", x: x + 7, y: y - 2, direction: N },
    { name: "fast-inserter", x: x + 9, y, direction: W }, { name: "iron-chest", x: x + 10, y },
  ];
}

/** Steel: a chest with plates and coal, a furnace, a chest. Units stand one above the other. */
export function steelPlan(row: number, furnace: string): Plan[] {
  const y = 0.5 + 3 * row, poleY = 1.5 + 6 * Math.floor(row / 2);
  return [
    small(1.5, poleY), small(4.5, poleY),
    { name: "iron-chest", x: 0.5, y }, { name: "inserter", x: 1.5, y, direction: W }, { name: furnace, x: 3, y: y + 0.5 }, { name: "inserter", x: 4.5, y, direction: W }, { name: "iron-chest", x: 5.5, y },
  ];
}

/** They sweep the map round the factory: for ore, the home patches being too small for the whole game, and for nests. */
export const radars: Plan[] = [small(3.5, 1.5), { name: "radar", x: 1.5, y: 1.5 }, { name: "radar", x: 5.5, y: 1.5 }, { name: "radar", x: 1.5, y: 4.5 }, { name: "radar", x: 5.5, y: 4.5 }];

export const silo: Plan[] = [
  small(1.5, 4.5), { name: "rocket-silo", x: 6.5, y: 4.5, recipe: "rocket-part" },
  ...[2.5, 3.5, 6.5].flatMap((y): Plan[] => [{ name: "iron-chest", x: 0.5, y }, { name: "inserter", x: 1.5, y, direction: W }]),
];

/** An electric drill that drops ore into a furnace, whose plates go to a chest two such units share. cy is the drills' middle row. */
export function smelterPlan(cx: number, cy: number, sides: { west: boolean; east: boolean }, furnace: string, pole: boolean): Plan[] {
  return [
    ...(pole ? [small(cx + 3, cy - 1), small(cx + 7, cy - 1)] : []),
    ...(sides.west || sides.east ? [{ name: "iron-chest", x: cx + 5, y: cy }] : []),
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

export type Ore = "i" | "c" | "k" | "s";
/** Rows of smelters from one column down a patch, in the order they are built, and how many drills they have. */
export interface Smelters { rows: Plan[][]; drills: number }

/** Enough of the one ore under a drill, and none of another. */
const RICH = 13, RIM = 9;
const rich = (ground: Ground, ore: Ore, x: number, y: number, least = RICH): boolean => {
  const under = ground.oreUnder(x, y);
  return (under[ore] ?? 0) >= least && Object.keys(under).length === 1;
};

/** A column of smelter units down a patch: every row where a drill sees enough of the one ore and stands on open ground. */
export function smelterColumn(ground: Ground, ore: Ore, cx: number, from: number, to: number, furnace: string): Smelters {
  const sides: { y: number; west: boolean; east: boolean }[] = [];
  for (let y = from; y <= to; y += 3) {
    const good = (x: number, half: { west: boolean; east: boolean }) => rich(ground, ore, x, y) && ground.fits(smelterPlan(cx, y, half, furnace, true));
    sides.push({ y, west: good(cx, { west: true, east: false }), east: good(cx + 10, { west: false, east: true }) });
  }
  const first = sides.findIndex((s) => s.west || s.east), last = sides.findLastIndex((s) => s.west || s.east);
  const rows: Plan[][] = [];
  let drills = 0;
  if (first >= 0) {
    sides.slice(first, last + 1).forEach((s, k, all) => {
      if (s.west || s.east) {
        drills += Number(s.west) + Number(s.east);
        // A pole reaches the row above it and its own, so a row with none below it has one whatever its number.
        const below = all[k + 1];
        rows.push(smelterPlan(cx, s.y, s, furnace, k % 2 === 1 || below === undefined || !(below.west || below.east)));
      }
    });
  }
  return { rows, drills };
}

/** Columns of smelters over a patch, set so that they hold the most drills, the richest column first. */
export function smelterField(ground: Ground, ore: Ore, box: { left: number; top: number; right: number; bottom: number }, most: number, furnace = "stone-furnace"): Smelters[] {
  let best: Smelters[] = [], bestDrills = -1;
  const PITCH = 14;
  for (let ox = 0; ox < PITCH; ox++) {
    for (let oy = 0; oy < 3; oy++) {
      const columns: Smelters[] = [];
      for (let cx = Math.floor(box.left) - PITCH + ox + 0.5; cx < box.right; cx += PITCH) {
        const column = smelterColumn(ground, ore, cx, Math.floor(box.top) + oy + 0.5, box.bottom, furnace);
        if (column.drills > 0) {
          columns.push(column);
        }
      }
      columns.sort((a, b) => b.drills - a.drills);
      // Fewer columns hold as many: those past what is wanted are left out.
      let sum = 0;
      const kept = columns.filter((c) => { const need = sum < most; sum += need ? c.drills : 0; return need; });
      const score = Math.min(sum, most) - 0.8 * kept.length;
      if (score > bestDrills) {
        best = kept;
        bestDrills = score;
      }
    }
  }
  return best;
}

/** The second round of a column: in each row a drill on the strip between the two spent ones, feeding a furnace from its other side. */
export function secondRound(ground: Ground, ore: Ore, column: Smelters, rows: Map<string, Row>): Plan[][] {
  const out: Plan[][] = [];
  for (const plan of column.rows) {
    const chest = plan.find((e) => e.name === "iron-chest")!, drills = plan.filter((e) => e.name === "electric-mining-drill");
    const cx = chest.x - 5, cy = chest.y;
    const name = `${cx},${cy}`;
    const next: Plan = { name: "electric-mining-drill", x: cx + 5, y: cy, direction: W, after: name };
    const store: Plan = { name: "iron-chest", x: cx, y: cy, after: name };
    const again: Plan[] = [store, { name: "steel-furnace", x: cx + 2.5, y: cy + 0.5, after: name }, next, { name: "inserter", x: cx + 1, y: cy, direction: E, after: name }];
    // It stands on the ground of the row itself, which is spoken for already, and on what is still open between.
    const own = new Set(plan.filter((e) => !e.name.endsWith("-pole")).flatMap((e) => tilesOf(e)).map(([x, y]) => `${x},${y}`));
    if (!rich(ground, ore, cx + 5, cy) || again.some((e) => tilesOf(e).some(([x, y]) => !own.has(`${x},${y}`) && !ground.isOpen(x, y)))) {
      continue;
    }
    ground.take(again, 0);
    rows.set(name, { drills, next, store });
    plan.filter((e) => !e.name.endsWith("pole")).forEach((e) => { e.row = name; });
    out.push(again);
  }
  return out;
}

/** Ore as it is: a chest between two drills that fill it, one such row under the other, with a pole between two rows. On the richest of the field, or on the poorest that will do. */
export function digColumn(ground: Ground, ore: Ore, box: { left: number; top: number; right: number; bottom: number }, most: number, poor = false): Plan[][] {
  let best: Plan[][] = [], bestOre = 0;
  for (let x = Math.floor(box.left) + 0.5; x < box.right; x++) {
    for (let top = Math.floor(box.top) + 0.5; top < box.bottom; top++) {
      const rows: Plan[][] = [];
      for (let k = 0; k < most; k++) {
        const y = top + 3 * k;
        const row: Plan[] = [{ name: "iron-chest", x, y }, { name: "electric-mining-drill", x: x + 2, y, direction: W }, { name: "electric-mining-drill", x: x - 2, y, direction: E }, small(x, top + 1 + 6 * Math.floor(k / 2))];
        // Such a row digs for the hand, not for furnaces that have to be kept busy: the rim of a field does.
        if (!rich(ground, ore, x + 2, y, RIM) || !rich(ground, ore, x - 2, y, RIM) || !ground.fits(row)) {
          break;
        }
        rows.push(row);
      }
      const under = rows.flat().filter((e) => e.name === "electric-mining-drill").reduce((n, e) => n + (ground.oreUnder(e.x, e.y)[ore] ?? 0), 0);
      if (rows.length > best.length || (rows.length === best.length && (poor ? under < bestOre : under > bestOre))) {
        best = rows;
        bestOre = under;
      }
    }
  }
  return best;
}
