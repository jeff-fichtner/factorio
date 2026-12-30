import { apart, boxOf, type Box, Ground, grow, inside, middle, type Patch, tilesOf } from "./ground.ts";
import {
  BOILERS, beltPoles, boiler, type Cell, cellPlan, circuitPlan, COAL_PITCH, coalBelt, coalDrill, digColumn, labPoles, labs, manifold, move, type Ore, powerLink, radars, reserve,
  secondRound, silo, smelterField, type Smelters, STRIP, steelPlan, turn, WATER_INLET,
} from "./layout.ts";
import { NoWay, pipeLine, wire } from "./lines.ts";
import * as oil from "./oil.ts";
import { at, far, type Plan, type Point, type Row } from "./player.ts";
import { CELLS, stagesOf, type Stage } from "./stages.ts";

/**
 * Where the factory stands on a map: worked out once from what is charted when the game begins, and kept beside the game's saves.
 * Fields of ore are chosen near one another and near where the character comes back to life; the blocks go on free land between them,
 * as close together as they fit, because everything is carried by hand and guarded all round.
 */
export interface Site {
  /** Round everything at home but the wells. */
  home: Box;
  /** Round the pumpjacks and the guns beside them, once they are known. The pipes and poles that lead there run outside it. */
  wells?: Box;
  middle: Point;
  iron: Point;
  coal: Point;
  /** What the hand-fed opening sets down, unit after unit. */
  opening: Plan[][];
  stages: Stage[];
  rows: [string, Row][];
  /** Pairs of guns round the factory, those nearest a nest first. */
  posts: Plan[][];
  /** Where the pipe for the crude oil comes to the refineries. */
  crude?: [number, number];
  /** What the plan had to do without on this map. */
  lacks: string[];
  outpost?: Outpost;
}

/** A field further off, dug when those at home run out: smelters as at home, on a line of poles from there, and furnaces for steel, which takes a fifth of the room in the bag. */
export interface Outpost { ore: "iron" | "copper"; box: Box; middle: Point; line: Plan[]; rows: Plan[][]; steel: Plan[]; guard: Plan[] }

const N = 0, E = 4, S = 8, W = 12;

/** Turrets and their first rounds. */
const gun = (x: number, y: number): Plan => ({ name: "gun-turret", x, y, items: { "firearm-magazine": 10 } });

/** The nearest free place for a block, by the middle of it to a point, with trees and rocks counted as a longer way. */
function placeBlock(ground: Ground, w: number, h: number, to: Point, other?: Point): { x: number; y: number } | undefined {
  let best: { x: number; y: number } | undefined, least = Infinity;
  for (let y = ground.box.top; y + h <= ground.box.bottom; y++) {
    for (let x = ground.box.left; x + w <= ground.box.right; x++) {
      const mid = { x: x + w / 2, y: y + h / 2 };
      let cost = far(mid, to) + (other === undefined ? 0 : 0.35 * far(mid, other));
      if (cost < least && ground.isClear(x, y, w, h)) {
        cost += (ground.count(x, y, w, h, "trees") / (w * h)) * 60;
        if (cost < least) {
          least = cost;
          best = { x, y };
        }
      }
    }
  }
  return best;
}

/** Shores where an offshore pump stands: the tile its pipe goes to, and the pump. */
export function shores(ground: Ground, bad: ReadonlySet<string>): Map<string, Plan> {
  const out = new Map<string, Plan>();
  const water = (x: number, y: number) => ground.at(x, y) === "~";
  for (let y = ground.box.top + 3; y < ground.box.bottom - 3; y++) {
    for (let x = ground.box.left + 3; x < ground.box.right - 3; x++) {
      if (!ground.isOpen(x, y)) {
        continue;
      }
      for (const [dx, dy, direction] of [[0, -1, 0], [1, 0, 4], [0, 1, 8], [-1, 0, 12]] as const) {
        // A straight piece of shore, three wide, with water two deep.
        const straight = [-1, 0, 1].every((k) => water(x + dx + k * dy, y + dy + k * dx) && water(x + 2 * dx + k * dy, y + 2 * dy + k * dx) && !water(x + k * dy, y + k * dx));
        if (straight && ground.isOpen(x - dx, y - dy) && !bad.has(`${x},${y}`)) {
          out.set(`${x - dx},${y - dy}`, { name: "offshore-pump", x: x + 0.5, y: y + 0.5, direction });
        }
      }
    }
  }
  return out;
}

interface Power { turns: number; origin: Point; gaps: number[]; drills: { gap: number; k: number; side: 1 | -1 }[] }

/** Where the coal belt runs: a straight line that crosses the coal and ends in free land wide enough for the boilers and engines on both sides. */
function placePower(ground: Ground, coal: Patch, to: Point, water: Point[]): Power | undefined {
  let best: Power | undefined, most = -Infinity;
  // What each boiler has of its own: the lot has to stand on open ground whichever way it is turned.
  const block = [...Array(BOILERS).keys()].flatMap((n) => [...boiler(n, "top"), ...boiler(n, "bottom")]).concat(manifold, powerLink, { name: "pipe", x: WATER_INLET.x, y: WATER_INLET.y });
  for (let turns = 0; turns < 4; turns++) {
    const lot = boxOf(turn(block, turns));
    // The way the belt runs, and the way across it.
    const [dx, dy] = [[1, 0], [0, 1], [-1, 0], [0, -1]][turns]! as [number, number];
    const [ax, ay] = [-dy, dx];
    const across = (p: Point) => p.x * ax + p.y * ay, along = (p: Point) => p.x * dx + p.y * dy;
    const corners = [{ x: coal.box.left, y: coal.box.top }, { x: coal.box.right, y: coal.box.bottom }];
    const [a0, a1] = corners.map(across).sort((a, b) => a - b) as [number, number], [l0, l1] = corners.map(along).sort((a, b) => a - b) as [number, number];
    const place = (l: number, a: number): Point => ({ x: Math.floor(l * dx + a * ax) + 0.5, y: Math.floor(l * dy + a * ay) + 0.5 });
    for (let a = Math.floor(a0) + 0.5; a < a1; a++) {
      // Along this line: where a drill stands well on each side, and where the belt can run.
      const from = Math.floor(l0) - 8, to_ = Math.floor(l1) + 70;
      const cache = new Map<number, { sides: [boolean, boolean]; open: boolean; pole: boolean }>();
      const look = (l: number) => {
        let there = cache.get(l);
        if (there === undefined) {
          const side = (s: 1 | -1) => {
            const c = place(l + 0.5, a + 2 * s), x = Math.floor(c.x), y = Math.floor(c.y);
            return (ground.oreUnder(c.x, c.y).k ?? 0) >= 13 && ground.count(x - 1, y - 1, 3, 3, "hard") === 0 && ground.count(x - 1, y - 1, 3, 3, "taken") === 0;
          };
          const b = place(l + 0.5, a), p = place(l + 0.5, a - 1);
          there = { sides: [side(-1), side(1)], open: ground.isOpen(Math.floor(b.x), Math.floor(b.y)), pole: ground.isOpen(Math.floor(p.x), Math.floor(p.y)) };
          cache.set(l, there);
        }
        return there;
      };
      for (let l = Math.floor(l0) + 10; l < to_; l++) {
        const origin = place(l + 0.5, a);
        const left = Math.floor(origin.x + lot.left + 0.01), top = Math.floor(origin.y + lot.top + 0.01), w = Math.round(lot.right - lot.left), h = Math.round(lot.bottom - lot.top);
        if (ground.count(left, top, w, h, "hard") > 0 || ground.count(left, top, w, h, "taken") > 0) {
          continue;
        }
        const wet = Math.min(300, ...water.map((p) => Math.abs(p.x - origin.x) + Math.abs(p.y - origin.y)));
        // The drills begin where the boilers end, in any of the seven ways to divide the line.
        for (let phase = 0; phase < COAL_PITCH; phase++) {
          const drills: Power["drills"] = [], gaps: number[] = [];
          for (let gap = -3 * (BOILERS - 1) - 3 - phase; l + gap - COAL_PITCH > from && drills.length < 14; gap -= COAL_PITCH) {
            if (!Array.from({ length: COAL_PITCH }, (_, i) => look(l + gap - i).open).every(Boolean)) {
              break;
            }
            if (!look(l + gap).pole) {
              break;
            }
            // The second pair has power from the pole of the gap after it.
            const here = (look(l + gap - COAL_PITCH).pole ? [0, 1] : [0]).flatMap((k) => ([-1, 1] as const).filter((side) => look(l + gap - 2 - 3 * k).sides[side === -1 ? 0 : 1]).map((side) => ({ gap, k, side })));
            gaps.push(gap);
            drills.push(...here);
          }
          while (gaps.length > 0 && !drills.some((d) => d.gap === gaps.at(-1))) {
            gaps.pop();
          }
          if (drills.length === 0) {
            continue;
          }
          const length = -Math.min(...drills.map((d) => d.gap - 3 * d.k)) + 3;
          const score = 5 * Math.min(12, drills.length) - 0.3 * length - 0.15 * wet - 0.2 * far(origin, to) - (30 * ground.count(left, top, w, h, "trees")) / (w * h);
          if (score > most) {
            most = score;
            best = { turns, origin, gaps, drills };
          }
        }
      }
    }
  }
  return best;
}

/** The fields to live from: iron near the middle of the map, and the others near it. */
function chooseFields(ground: Ground, spawn: Point): { iron: Patch; copper: Patch; coal: Patch; stone: Patch } {
  const pick = (letter: string, near: Point[], enough: number) => {
    // Every tile short of enough counts as a longer way.
    const cost = (p: Patch) => near.reduce((s, n) => s + far(p.middle, n), 0) / near.length + Math.max(0, enough - p.tiles) * 0.35;
    const found = ground.patches(letter).sort((a, b) => cost(a) - cost(b))[0];
    if (found === undefined) {
      throw new Error(`no ${letter} is on the map yet`);
    }
    return found;
  };
  const iron = pick("i", [spawn], 700);
  const coal = pick("k", [spawn, iron.middle], 500);
  return { iron, coal, copper: pick("c", [iron.middle, coal.middle], 500), stone: pick("s", [iron.middle, coal.middle], 200) };
}

export interface Look {
  /** Where the character begins and comes back to life. */
  spawn: Point;
  /** Nests known, for which side the guns go up on first. */
  nests: Point[];
  /** Places the game says a pump cannot stand on. */
  dry?: ReadonlySet<string>;
}

/** Works out the whole factory on this ground. */
export function planSite(ground: Ground, { spawn, nests, dry = new Set() }: Look): Site {
  const lacks: string[] = [];
  const parts: Record<string, Plan[]> = {};
  const rows = new Map<string, Row>();
  const fields = chooseFields(ground, spawn);
  const centre = { x: (3 * fields.iron.middle.x + 2 * fields.copper.middle.x + 2 * fields.coal.middle.x + spawn.x) / 8, y: (3 * fields.iron.middle.y + 2 * fields.copper.middle.y + 2 * fields.coal.middle.y + spawn.y) / 8 };

  // The coal belt first: of all the parts it has the fewest places.
  const pumps = shores(ground, dry);
  const pumpPlaces = [...pumps.values()].filter((_, i) => i % 5 === 0);
  const coalFields = [fields.coal, ...ground.patches("k").filter((p) => p !== fields.coal && p.tiles > 150 && far(p.middle, centre) < 220)];
  const powers = coalFields.slice(0, 3).map((coal) => placePower(ground, coal, centre, pumpPlaces)).filter((p) => p !== undefined);
  const power = powers.find((p) => p.drills.length >= 6) ?? powers[0];
  if (power === undefined) {
    throw new Error("no coal on the map has room beside it for the boilers");
  }
  if (power.drills.length < 8) {
    lacks.push(`only ${power.drills.length} drills on the coal belt`);
  }
  const set = (plan: Plan[]) => move(turn(plan, power.turns), power.origin.x, power.origin.y);
  const strips = power.gaps.map((gap) => power.drills.filter((d) => d.gap === gap));
  const beltLength = -Math.min(...power.drills.map((d) => d.gap - 3 * d.k)) + 3;
  const boilers = [...Array(BOILERS).keys()].flatMap((n) => [boiler(n, "top"), boiler(n, "bottom")]);
  // Seven tiles of belt carry two drills on each side; the poles run along all of it.
  const poleGaps = power.gaps.concat(power.drills.some((d) => d.gap === power.gaps.at(-1) && d.k === 1) ? [power.gaps.at(-1)! - COAL_PITCH] : []);
  const polesTo = beltPoles(poleGaps[0]!).concat(poleGaps.slice(1).map((gap): Plan => ({ name: "small-electric-pole", x: gap, y: -1 })));
  const drillPlans = strips.map((s) => s.map((d) => coalDrill(d.gap, d.k, d.side)));
  parts.engine = set([...boiler(0, "top"), ...manifold, ...powerLink, ...reserve]);
  boilers.slice(1).forEach((b, i) => { parts[`boiler ${i + 1}`] = set(b); });
  const firstDrills = drillPlans.findIndex((_, i) => drillPlans.slice(0, i + 1).flat().length >= 2);
  parts["coal belt"] = set([...polesTo.slice(0, polesTo.length - poleGaps.length + 2 + firstDrills), ...drillPlans.slice(0, firstDrills + 1).flat(), ...coalBelt(beltLength)]);
  parts["coal belt drills"] = set([...polesTo, ...drillPlans.slice(firstDrills + 1).flat()]);
  const whole = [parts.engine, ...boilers.map(set), parts["coal belt"], parts["coal belt drills"]].flat();
  ground.take(whole, 1);

  // Water for the boilers. Its way is spoken for before the blocks are set down, or they would close it.
  const inlet = set([{ name: "pipe", x: WATER_INLET.x, y: WATER_INLET.y }])[0]!;
  const wet = new Set(whole.filter((e) => e.name === "pipe").map((e) => `${Math.floor(e.x)},${Math.floor(e.y)}`));
  const main = pipeLine(ground, [Math.floor(inlet.x), Math.floor(inlet.y)], new Map(pumps), wet);
  const pump = pumps.get(main.goal)!;
  ground.take([pump, ...main.plan], 0);
  parts.water = [pump, ...main.plan];
  const waterPipes = new Map<string, true>([...main.plan].filter((e) => e.name === "pipe").map((e) => [`${Math.floor(e.x)},${Math.floor(e.y)}`, true] as const));

  // Smelters on the ore, then what digs coal and stone into chests.
  const dig = (name: string, ore: Ore, boxes: Box[], most: number, poor = false) => {
    const found = boxes.map((box) => digColumn(ground, ore, box, most, poor)).sort((a, b) => b.length - a.length)[0] ?? [];
    ground.take(found.flat(), 1);
    if (found.length === 0) {
      lacks.push(`no room for ${name}`);
    }
    return found;
  };
  // Concrete takes iron ore as it is: a little of it, from where the smelters miss it least.
  parts["iron ore"] = dig("iron ore as it is", "i", [fields.iron.box], 1, true).flat();
  const iron = smelterField(ground, "i", fields.iron.box, 30);
  iron.forEach((c) => c.rows.forEach((r) => ground.take(r, 1)));
  const copper = smelterField(ground, "c", fields.copper.box, 18);
  copper.forEach((c) => c.rows.forEach((r) => ground.take(r, 1)));
  const more = (ore: "i" | "c", have: Smelters[], enough: number, box: Box): Smelters[] => {
    // A small or crooked field leaves too few drills: another of the same ore not far off gives the rest.
    const drills = have.reduce((n, c) => n + c.drills, 0);
    const next = ground.patches(ore).find((p) => p.box.left !== box.left && p.tiles > 200 && far(p.middle, centre) < 200);
    if (drills >= enough || next === undefined) {
      if (drills < enough) {
        lacks.push(`only ${drills} drills on ${ore === "i" ? "iron" : "copper"}`);
      }
      return have;
    }
    const other = smelterField(ground, ore, next.box, enough - drills + 6);
    other.forEach((c) => c.rows.forEach((r) => ground.take(r, 1)));
    return [...have, ...other];
  };
  const ironAll = more("i", iron, 16, fields.iron.box), copperAll = more("c", copper, 10, fields.copper.box);
  const again = (ore: Ore, all: Smelters[]) => all.flatMap((c) => secondRound(ground, ore, c, rows));
  const ironAgain = again("i", ironAll), copperAgain = again("c", copperAll);
  const split = (name: string, all: Smelters[], first: number) => {
    const queue = all.flatMap((c) => c.rows);
    /** Rows from one to before another, with the poles of the row after, which the last of them may hang on. */
    const some = (from: number, to: number) => [...queue.slice(from, to).flat(), ...(queue[to] ?? []).filter((e) => e.name.endsWith("-pole"))];
    parts[`${name} 0`] = some(0, first);
    parts[`${name} 1`] = some(first, first + 6);
    parts[`${name} 2`] = some(first + 6, queue.length);
  };
  split("iron", ironAll, 4);
  split("copper", copperAll, 3);
  parts["raw stone"] = dig("raw stone", "s", ground.patches("s").slice(0, 3).map((p) => p.box), 1).flat();
  const stone = smelterField(ground, "s", fields.stone.box, 6);
  stone.forEach((c) => c.rows.forEach((r) => ground.take(r, 1)));
  parts.stone = stone.flatMap((c) => c.rows).flat();
  const coalBoxes = coalFields.slice(0, 3).map((p) => p.box);
  const coalRows = dig("coal chests", "k", coalBoxes, 4);
  parts["coal by hand"] = coalRows.slice(0, 1).flat();
  parts["more coal"] = [...coalRows.slice(1).flat(), ...dig("more coal chests", "k", coalBoxes, 3).flat()];

  // The blocks, those the character visits most nearest the middle.
  const block = (name: string, plan: Plan[], w: number, h: number, to: Point, other?: Point): Plan[] => {
    const spot = placeBlock(ground, w + 2, h + 2, to, other);
    if (spot === undefined) {
      lacks.push(`no room for ${name}`);
      return [];
    }
    const placed = move(plan, spot.x + 1, spot.y + 1);
    ground.take(placed, 1);
    return placed;
  };
  const lab = block("labs", [...labs, ...labPoles], 15, 12, centre);
  parts["lab poles"] = lab.slice(labs.length);
  parts["two labs"] = lab.slice(0, 2);
  parts["four labs"] = lab.slice(0, 4);
  parts["eight labs"] = lab.slice(0, 8);
  parts["sixteen labs"] = lab.slice(0, 16);
  const radarBlock = block("radars", radars, 7, 6, centre);
  parts["first radar"] = radarBlock.slice(0, 2);
  parts.radars = radarBlock;
  // Cells fill strip after strip in the order their stages come.
  const stripAt: Point[] = [];
  let cell = 0;
  for (const [name, list] of Object.entries(CELLS)) {
    parts[name] = list.flatMap((c: Cell) => {
      const strip = Math.floor(cell / STRIP), row = cell % STRIP;
      if (stripAt[strip] === undefined) {
        const spot = placeBlock(ground, 9, 3 * STRIP + 2, centre);
        if (spot === undefined) {
          throw new Error("no room for the machines");
        }
        stripAt[strip] = { x: spot.x + 1, y: spot.y + 1 };
        ground.take(move(Array.from({ length: STRIP }, (_, r) => cellPlan(c, r)).flat(), spot.x + 1, spot.y + 1), 1);
      }
      cell++;
      return move(cellPlan(c, row), stripAt[strip]!.x, stripAt[strip]!.y);
    });
  }
  for (const n of [0, 1, 2, 3]) {
    parts[`circuits ${n}`] = block("circuits", circuitPlan("assembling-machine-2"), 11, 5, centre);
  }
  [0, 1, 2].forEach((n) => { parts[`steel ${n}`] = block("steel", [0, 1, 2, 3, 4].flatMap((r) => steelPlan(r, n === 0 ? "stone-furnace" : "steel-furnace")), 6, 15, fields.iron.middle, centre); });
  parts.silo = block("the silo", silo, 11, 9, centre);

  // Oil: one block with its two inlets. The wells are added to the plan once they are found.
  const w = oil.BLOCK.right - oil.BLOCK.left, h = oil.BLOCK.bottom - oil.BLOCK.top;
  const oilSpot = placeBlock(ground, w + 2, h + 4, centre);
  const site: Site = { home: { left: 0, top: 0, right: 0, bottom: 0 }, middle: centre, iron: fields.iron.middle, coal: fields.coal.middle, opening: [], stages: [], rows: [], posts: [], lacks };
  if (oilSpot === undefined) {
    lacks.push("no room for the oil block");
  } else {
    const ox = oilSpot.x + 1 - oil.BLOCK.left, oy = oilSpot.y + 2 - oil.BLOCK.top;
    const put = (name: string, plan: Plan[]) => { parts[name] = move(plan, ox, oy); };
    put("oil poles", oil.oilPoles);
    put("refineries", [...oil.refineries, ...oil.crude, ...oil.water]);
    put("plastic and sulfur", [...oil.plastics, ...oil.sulfurCell]);
    put("acid", oil.acidCell);
    put("crackers", oil.crackers);
    put("oil lines", oil.oilLines);
    put("second recipe", oil.secondRecipe);
    put("fuel from gas", oil.gasFuel);
    put("processing units", [...oil.processingUnits, ...oil.batteries, ...oil.electricMotors]);
    put("rocket fuel", [...oil.solidFuel, ...oil.rocketFuels]);
    put("concrete", oil.concreteCell);
    ground.take(["oil poles", "refineries", "plastic and sulfur", "acid", "crackers", "oil lines", "processing units", "rocket fuel", "concrete"].flatMap((n) => parts[n]!), 1);
    const inletOf = (p: Point): [number, number] => [Math.floor(p.x + ox), Math.floor(p.y + oy)];
    const joined = new Set<string>(parts.refineries!.filter((e) => e.name === "pipe").map((e) => `${Math.floor(e.x)},${Math.floor(e.y)}`));
    const oilWater = pipeLine(ground, inletOf(oil.WATER_INLET), new Map<string, unknown>([...shores(ground, dry), ...waterPipes]), new Set<string>([...joined, ...waterPipes.keys()]));
    const own = pumps.get(oilWater.goal);
    parts["oil water"] = [...(own === undefined || waterPipes.has(oilWater.goal) ? [] : [own]), ...oilWater.plan];
    ground.take(parts["oil water"], 0);
    site.crude = inletOf(oil.CRUDE_INLET);
  }

  // Every part gets the poles it needs from what stands before it.
  const threes = (name: string, all: Plan[][]) => {
    for (let i = 0; i < all.length; i += 3) {
      parts[`${name} ${i / 3}`] = all.slice(i, i + 3).flat();
    }
  };
  threes("iron again", ironAgain);
  threes("copper again", copperAgain);
  site.opening = openingUnits(ground, fields, [...parts["iron 0"]!, ...parts["copper 0"]!, ...parts["coal by hand"]!, ...parts["coal belt"]!]);
  const homeParts = Object.values(parts).flat();
  site.home = boxOf(homeParts.filter((e) => !/pipe|pump/.test(e.name)));
  site.posts = guard(ground, homeParts.filter((e) => !/pipe|pole|pump$/.test(e.name)), nests);
  site.stages = stagesOf(parts, site.posts);
  const standing: Plan[] = [];
  for (const stage of site.stages) {
    if (stage.plan !== undefined) {
      stage.plan.unshift(...wire(ground, standing, stage.plan));
      if (!stage.plan.some((e) => e.after !== undefined)) {
        standing.push(...stage.plan);
      }
    }
  }
  site.rows = [...rows];
  return site;
}

/** Everything the stages build that stands from the day it is built, for what is planned beside it later. */
export const planned = (stages: Stage[]): Plan[] => stages.flatMap((s) => (s.plan ?? []).filter((e) => e.after === undefined));

/** Units for the first minutes, fed by hand: burner drills with their furnaces on iron and copper, and drills that put coal into a chest. */
function openingUnits(ground: Ground, fields: { iron: Patch; copper: Patch; coal: Patch }, first: Plan[]): Plan[][] {
  const own = new Set(first.flatMap((e) => tilesOf(e)).map(([x, y]) => `${x},${y}`));
  /** The best row of units side by side, as many as asked, clear of what is built first: they work on until their ground is wanted. */
  const row = (letter: string, box: Box, count: number, unit: (x: number, y: number) => Plan[][], step: Point): Plan[][] => {
    const fits = (plan: Plan[]) => plan.every((e) => tilesOf(e).every(([x, y]) => !own.has(`${x},${y}`) && !ground.isHard(x, y) && (e.name !== "burner-mining-drill" || ground.at(x, y) === letter)));
    let best: Plan[][] = [];
    for (let y = box.top - 2; y <= box.bottom + 2; y++) {
      for (let x = box.left - 2; x <= box.right + 2; x++) {
        for (const start of unit(x, y)) {
          const units: Plan[][] = [];
          for (let k = 0; units.length < count; k++) {
            const next = start.map((e) => ({ ...e, x: e.x + k * step.x, y: e.y + k * step.y }));
            if (!fits(next)) {
              break;
            }
            units.push(next);
          }
          if (units.length > best.length) {
            best = units;
          }
        }
      }
    }
    return best;
  };
  const smelter = (x: number, y: number): Plan[][] => [
    [{ name: "burner-mining-drill", x, y, direction: N }, { name: "stone-furnace", x, y: y - 2 }], [{ name: "burner-mining-drill", x, y, direction: S }, { name: "stone-furnace", x, y: y + 2 }],
  ];
  const iron = row("i", fields.iron.box, 7, smelter, { x: 2, y: 0 }), copper = row("c", fields.copper.box, 3, smelter, { x: 2, y: 0 });
  const coal = row("k", fields.coal.box, 2, (x, y) => [[{ name: "iron-chest", x: x + 1.5, y: y - 0.5 }, { name: "burner-mining-drill", x, y, direction: E }]], { x: 0, y: 3 });
  return [...iron.slice(0, 3), ...copper.slice(0, 1), ...coal.slice(0, 1), ...iron.slice(3, 4), ...copper.slice(1, 2), ...coal.slice(1), ...iron.slice(4), ...copper.slice(2)];
}

/** A pipeline of one piece carries no further than this many tiles, along or across: past it a pump begins the next. */
const PIECE = 280;

/** Adds the wells of a field to the plan, on ground that reaches from the factory to them. Fails with NoWay, the site as it was, when none can be joined. */
export function addWells(site: Site, land: Ground, field: Patch): void {
  if (site.crude === undefined) {
    throw new Error("there are no refineries to lead the oil to");
  }
  const ground = land.bare(), { outpost } = site;
  ground.take([...planned(site.stages), ...(outpost === undefined ? [] : [...outpost.line, ...outpost.rows.flat(), ...outpost.steel, ...outpost.guard])], 0);
  const joined = new Set(site.stages.find((s) => s.name === "refineries")!.plan!.filter((e) => e.name === "pipe").map((e) => `${Math.floor(e.x)},${Math.floor(e.y)}`));
  const wells = planWells(ground, field, site.crude, joined);
  const at = site.stages.findIndex((s) => s.name === "refineries");
  const before = planned(site.stages.slice(0, at));
  const plan = [...wire(ground, before, wells), ...wells];
  // From the factory outwards, so that the character builds on ground it guards.
  const order = (e: Plan) => (e.name === "pumpjack" || e.name === "gun-turret" ? 1 : 0);
  plan.sort((a, b) => order(a) - order(b) || far(a, { x: site.crude![0], y: site.crude![1] }) - far(b, { x: site.crude![0], y: site.crude![1] }));
  site.wells = grow(boxOf(wells.filter((e) => e.name === "pumpjack")), 14);
  site.stages.splice(at, 0, { name: "wells", plan });
}

/** Pumpjacks on the wells of a field, their pipes to the refineries, and guns beside them. */
function planWells(ground: Ground, field: Patch, inlet: [number, number], joined: Set<string>): Plan[] {
  const key = (x: number, y: number) => `${Math.floor(x)},${Math.floor(y)}`;
  const spots: Point[] = [];
  for (let x = Math.floor(field.box.left); x < field.box.right; x++) {
    for (let y = Math.floor(field.box.top); y < field.box.bottom; y++) {
      if (ground.at(x, y) === "O") {
        spots.push({ x: x + 0.5, y: y + 0.5 });
      }
    }
  }
  const from = { x: inlet[0], y: inlet[1] };
  spots.sort((a, b) => far(a, from) - far(b, from));
  const jacks: { spot: Point; outputs: Map<string, number> }[] = [];
  for (const spot of spots) {
    const open = [-1, 0, 1].every((dx) => [-1, 0, 1].every((dy) => (dx === 0 && dy === 0) || ground.isOpen(Math.floor(spot.x) + dx, Math.floor(spot.y) + dy)));
    if (open && jacks.length < 6) {
      ground.take([{ name: "pumpjack", ...spot }], 0);
      jacks.push({ spot, outputs: new Map() });
    }
  }
  const out: Plan[] = [];
  const lay = (plan: Plan[]) => { ground.take(plan, 0); out.push(...plan); };
  /** The pipes the wells still to be joined can lead to: those behind the last pump. */
  let line: Set<string> | undefined;
  for (const { spot } of jacks) {
    const outputs = new Map(oil.JACK_OUTPUTS.filter((o) => ground.isOpen(Math.floor(spot.x + o.x), Math.floor(spot.y + o.y))).map((o): [string, number] => [key(spot.x + o.x, spot.y + o.y), o.direction]));
    if (outputs.size === 0) {
      continue;
    }
    let way: { plan: Plan[]; output: string };
    if (line === undefined) {
      const start = leadOut(ground, inlet, joined, spot, lay);
      const first = pipeLine(ground, start.from, outputs, start.joined);
      way = { plan: first.plan, output: first.goal };
      line = new Set([key(start.from[0], start.from[1])]);
    } else {
      const known: Set<string> = line;
      // From the output with the shortest way to the pipes that lie already.
      const ways = [...outputs.keys()].flatMap((output) => {
        try {
          return [{ plan: pipeLine(ground, output.split(",").map(Number) as [number, number], new Map([...known].map((k) => [k, true])), known).plan, output }];
        } catch (error) {
          if (!(error instanceof NoWay)) {
            throw error;
          }
          return [];
        }
      }).sort((x, y) => x.plan.length - y.plan.length);
      if (ways[0] === undefined) {
        continue;
      }
      way = ways[0];
    }
    lay(way.plan);
    way.plan.filter((e) => e.name === "pipe").forEach((e) => line!.add(key(e.x, e.y)));
    const pole = nearestFree(ground, spot, "small-electric-pole");
    const jack: Plan = { name: "pumpjack", ...spot, direction: outputs.get(way.output)! };
    out.push(jack);
    if (pole !== undefined && far(pole, spot) < 4) {
      lay([{ name: "small-electric-pole", ...pole }]);
    }
  }
  if (line === undefined) {
    throw new NoWay(`no pumpjack fits on the wells near ${at(field.middle)}`);
  }
  const box = boxOf(out.filter((e) => e.name === "pumpjack")), mid = middle(box);
  for (const [x, y] of [[box.left - 4, box.top - 4], [box.right + 4, box.top - 4], [box.right + 4, box.bottom + 4], [box.left - 4, box.bottom + 4], [mid.x, box.top - 5], [mid.x, box.bottom + 5], [box.left - 5, mid.y], [box.right + 5, mid.y]] as const) {
    const spot = nearestFree(ground, { x, y }, "gun-turret");
    if (spot !== undefined) {
      lay([gun(spot.x, spot.y)]);
    }
  }
  return out;
}

/** Leads a pipe from the refineries towards the wells, piece after piece with a pump between them, until the wells are within one piece. */
function leadOut(ground: Ground, inlet: [number, number], joined: Set<string>, to: Point, lay: (plan: Plan[]) => void): { from: [number, number]; joined: Set<string> } {
  let from = inlet, own = joined;
  for (;;) {
    const span = Math.max(Math.abs(to.x - from[0]), Math.abs(to.y - from[1]));
    if (span <= PIECE - 40) {
      return { from, joined: own };
    }
    // A pump with a pipe at each end, in a line of four, about a piece on towards the wells.
    const share = (PIECE - 60) / span;
    const aim = { x: Math.round(from[0] + (to.x - from[0]) * share), y: Math.round(from[1] + (to.y - from[1]) * share) };
    const station = pumpStation(ground, aim, to);
    const way = pipeLine(ground, from, new Map([[`${station.out[0]},${station.out[1]}`, true]]), own);
    lay(way.plan);
    lay(station.plan);
    from = station.in;
    own = new Set();
  }
}

/** Oil comes in at the pipe further from the refineries and goes out at the nearer one. */
function pumpStation(ground: Ground, aim: Point, to: Point): { plan: Plan[]; in: [number, number]; out: [number, number] } {
  const [dx, dy] = Math.abs(to.x - aim.x) > Math.abs(to.y - aim.y) ? [Math.sign(to.x - aim.x), 0] : [0, Math.sign(to.y - aim.y)];
  // A pump pushes the way it faces: here back towards the refineries.
  const direction = dx > 0 ? W : dx < 0 ? E : dy > 0 ? N : S;
  for (let r = 0; r < 50; r++) {
    for (let ox = -r; ox <= r; ox++) {
      for (let oy = -r; oy <= r; oy++) {
        const x = aim.x + ox, y = aim.y + oy;
        // The four tiles with one to spare on every side, so that the pipes to it touch nothing else.
        if (Math.max(Math.abs(ox), Math.abs(oy)) !== r || ![-1, 0, 1, 2, 3, 4].every((k) => [-1, 0, 1].every((side) => ground.isOpen(x + k * dx + side * dy, y + k * dy + side * dx) && !ground.fluid.has(`${x + k * dx + side * dy},${y + k * dy + side * dx}`)))) {
          continue;
        }
        return {
          // The first pipe is the end of the piece before, laid with it.
          plan: [{ name: "pump", x: x + 1.5 * dx + 0.5, y: y + 1.5 * dy + 0.5, direction }, { name: "small-electric-pole", x: x + dx + dy + 0.5, y: y + dy + dx + 0.5 }],
          out: [x, y], in: [x + 3 * dx, y + 3 * dy],
        };
      }
    }
  }
  throw new NoWay(`no room for a pump near ${at(aim)}`);
}

/** Plans an outpost on a field: as many smelters as asked, guns round them, and poles from the factory. */
export function planOutpost(site: Site, land: Ground, field: Patch, ore: "iron" | "copper", nests: Point[]): Outpost {
  const ground = land.bare(), stands = planned(site.stages);
  ground.take(stands, 0);
  const columns = smelterField(ground, ore === "iron" ? "i" : "c", field.box, 20, "steel-furnace");
  // Poles that take no wood: the makings are carried from the stores at home.
  const steady = (plan: Plan[]) => plan.map((e) => (e.name === "small-electric-pole" ? { ...e, name: "medium-electric-pole" } : e));
  const rows = columns.flatMap((c) => c.rows).map(steady);
  if (rows.length === 0) {
    throw new NoWay(`no smelter fits on the field at ${at(field.middle)}`);
  }
  ground.take(rows.flat(), 1);
  const spot = ore === "iron" ? placeBlock(ground, 8, 5 * 3 + 2, middle(boxOf(rows.flat()))) : undefined;
  const steel = spot === undefined ? [] : steady(move([0, 1, 2, 3, 4].flatMap((r) => steelPlan(r, "steel-furnace")), spot.x + 1, spot.y + 1));
  ground.take(steel, 1);
  const smelts = [...rows.flat(), ...steel];
  const posts = guard(ground, smelts, nests, 14);
  const line = wire(ground, stands, rows.flat(), "medium-electric-pole");
  const link = wire(ground, [...stands, ...rows.flat(), ...line], steel, "medium-electric-pole");
  return { ore, box: grow(boxOf(smelts), 14), middle: middle(boxOf(rows.flat())), line, rows, steel: [...link, ...steel], guard: posts.flat() };
}

/** The nearest place for a gun or a pole to a point. */
function nearestFree(ground: Ground, to: Point, name: string): Point | undefined {
  // What is two tiles wide stands on whole numbers, what is one wide on halves.
  const half = name === "gun-turret" ? 0 : 0.5;
  for (let r = 0; r < 14; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        const p = { x: Math.round(to.x - half) + dx + half, y: Math.round(to.y - half) + dy + half };
        if (Math.max(Math.abs(dx), Math.abs(dy)) === r && ground.fits([{ name, ...p }], true)) {
          return p;
        }
      }
    }
  }
  return undefined;
}

/** How far out from the buildings the guns stand, and how far one pair is from the next. */
const OUT = 6, SPACING = 11;

/**
 * Pairs of guns round everything that is built, wherever an enemy can walk up to it: along the line OUT tiles from the buildings,
 * where open land lies beyond. A shore needs none.
 */
export function guard(ground: Ground, buildings: Plan[], nests: Point[], spacing = SPACING): Plan[][] {
  const { left, top } = ground.box, w = ground.width, h = ground.height;
  const FAR = 40;
  // Tiles from the nearest building, as a king walks.
  const off = new Uint8Array(w * h).fill(FAR);
  let edge: number[] = [];
  for (const e of buildings) {
    for (const [x, y] of tilesOf(e).filter(([x, y]) => inside(ground.box, { x, y }))) {
      const i = (y - top) * w + x - left;
      if (off[i] !== 0) {
        off[i] = 0;
        edge.push(i);
      }
    }
  }
  const around = (i: number) => {
    const x = i % w, y = (i - x) / w, out: number[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if ((dx !== 0 || dy !== 0) && x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) {
          out.push(i + dx + dy * w);
        }
      }
    }
    return out;
  };
  for (let d = 1; d < FAR && edge.length > 0; d++) {
    const next: number[] = [];
    for (const i of edge) {
      for (const j of around(i)) {
        if (off[j]! > d) {
          off[j] = d;
          next.push(j);
        }
      }
    }
    edge = next;
  }
  // Land an enemy can come over: joined, outside the line of guns, to the open far from the factory.
  const dry = (i: number) => !"~#?".includes(ground.at(left + (i % w), top + Math.floor(i / w)));
  const outside = new Uint8Array(w * h);
  const open: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (off[i]! >= 30 && dry(i)) {
      outside[i] = 1;
      open.push(i);
    }
  }
  while (open.length > 0) {
    for (const j of around(open.pop()!)) {
      if (outside[j] === 0 && off[j]! > OUT + 1 && dry(j)) {
        outside[j] = 1;
        open.push(j);
      }
    }
  }
  const line: Point[] = [];
  for (let i = 0; i < w * h; i++) {
    if (off[i] === OUT + 2 && outside[i] === 1) {
      line.push({ x: left + (i % w), y: top + Math.floor(i / w) });
    }
  }
  // Post after post, each where the line has gone longest without one.
  const posts: Plan[][] = [], places: Point[] = [];
  const left_ = line.map((p) => ({ p, gap: Infinity }));
  let from = left_[0];
  while (from !== undefined && posts.length < 80) {
    const spot = from.p;
    const pair: Plan[] = [];
    for (let k = 0; k < 2; k++) {
      const at = nearestFree(ground, spot, "gun-turret");
      if (at !== undefined && far(at, spot) < 8) {
        pair.push(gun(at.x, at.y));
        ground.take([gun(at.x, at.y)], 0);
      }
    }
    if (pair.length > 0) {
      posts.push(pair);
      places.push(spot);
    }
    for (const e of left_) {
      e.gap = Math.min(e.gap, far(e.p, spot));
    }
    // The nearest stretch beyond the reach of those that stand, so that the pairs follow the line at even steps.
    from = left_.filter((e) => e.gap >= spacing).sort((a, b) => a.gap - b.gap)[0];
  }
  const threat = (post: Plan[]) => Math.min(1000, ...nests.map((n) => far(n, post[0]!)));
  // One pair in two all round first, the threatened side leading, then those between.
  const ordered = posts.map((post, i) => ({ post, i })).sort((a, b) => threat(a.post) - threat(b.post));
  return [...ordered.filter((e) => e.i % 2 === 0), ...ordered.filter((e) => e.i % 2 === 1)].map((e) => e.post);
}

/** Whether something belongs to the factory at home, wells included, and not to an outpost or a far nest. */
export function isHome(site: Site, e: Point): boolean {
  return apart(site.home, e) < 40 || (site.wells !== undefined && inside(site.wells, e));
}

