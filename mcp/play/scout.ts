import { Ground, type Patch } from "./ground.ts";
import { NoWay } from "./lines.ts";
import { at, clock, far, mustGoOn, type Player, type Point } from "./player.ts";
import type { Site } from "./site.ts";

/** Finding what lies beyond the ground the game begins with: on foot at first, later from what the radars add to the map. */

/** How far out the map is read, either way from the middle of the factory. */
const WIDE = 640;

export async function wideGround(p: Player, site: Site): Promise<Ground> {
  const x = Math.round(site.middle.x), y = Math.round(site.middle.y);
  return Ground.read(p, { left: x - WIDE, top: y - WIDE, right: x + WIDE, bottom: y + WIDE });
}

/** Nests on the map round a place, one point for each group of them. */
export async function nestsRound(p: Player, near: Point, radius: number): Promise<Point[]> {
  const { entities } = await p.op<{ entities: Record<string, { position: Point }> }>("find", { near, radius, force: "enemy", type: ["unit-spawner", "turret"], limit: 2000 });
  const groups: Point[] = [];
  for (const e of Object.values(entities)) {
    if (!groups.some((g) => far(g, e.position) < 35)) {
      groups.push(e.position);
    }
  }
  return groups.sort((a, b) => far(a, near) - far(b, near));
}

const offLine = (p: Point, a: Point, b: Point): number => {
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / Math.max(1, far(a, b) ** 2)));
  return far(p, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
};

/** Fields by what their way is worth: near, large, and with few nests about them and on the way there. */
export function bestFields(fields: Patch[], from: Point, nests: Point[], enough: number): Patch[] {
  const cost = (f: Patch) => far(f.middle, from) * (2 - Math.min(1, f.tiles / enough)) + 60 * nests.filter((n) => far(n, f.middle) < 70).length + 30 * nests.filter((n) => offLine(n, from, f.middle) < 50).length;
  return [...fields].sort((a, b) => cost(a) - cost(b));
}

/** The first of these fields a plan can be made on. One that nothing leads to, or that has no room, is passed over. */
export function firstThatFits(fields: Patch[], plan: (field: Patch) => void): Patch | undefined {
  return fields.find((field) => {
    try {
      plan(field);
      return true;
    } catch (error) {
      if (!(error instanceof NoWay)) {
        throw error;
      }
      console.log(`  the field at ${at({ x: Math.round(field.middle.x), y: Math.round(field.middle.y) })} is passed over: ${error.message}`);
      return false;
    }
  });
}

export const oilFields = (ground: Ground): Patch[] => ground.patches("O").filter((f) => f.tiles >= 3);

/** Ways round what is ahead: straight on first, then further and further aside. */
const TURNS = [0, 25, -25, 50, -50, 80, -80, 115, -115].map((d) => (d * Math.PI) / 180);
const STRIDE = 60;

/** One stride towards a place over land on the map that keeps off nests. Answers whether there was one. */
async function stride(p: Player, to: Point): Promise<boolean> {
  const towards = Math.atan2(to.y - p.position.y, to.x - p.position.x);
  const nests = await nestsRound(p, p.position, 200);
  for (const turn of TURNS) {
    const next = { x: Math.round(p.position.x + STRIDE * Math.cos(towards + turn)), y: Math.round(p.position.y + STRIDE * Math.sin(towards + turn)) };
    if (nests.some((n) => far(n, next) < 80 && far(n, next) < far(n, p.position))) {
      continue;
    }
    const { rows } = await p.op<{ rows: Record<string, string> }>("terrain", { area: { left_top: { x: next.x - 3, y: next.y - 3 }, right_bottom: { x: next.x + 4, y: next.y + 4 } } });
    if (/[~?#]/.test(Object.values(rows).join(""))) {
      continue;
    }
    try {
      await p.go(next, 6);
      return true;
    } catch (error) {
      mustGoOn(error);
    }
  }
  return false;
}

/** Walks round the factory at a distance, until an oil field is on the map or the round is closed, and comes home. */
export async function scout(p: Player, site: Site, radius: number): Promise<void> {
  const start = Math.atan2(p.position.y - site.middle.y, p.position.x - site.middle.x);
  const LEGS = 10;
  console.log(clock(p.tick), `scouting at ${radius} tiles`);
  for (let leg = 0; leg < LEGS; leg++) {
    const angle = start + (leg * 2 * Math.PI) / LEGS;
    const to = { x: site.middle.x + radius * Math.cos(angle), y: site.middle.y + radius * Math.sin(angle) };
    for (let strides = 0; strides < 12 && far(p.position, to) > 70; strides++) {
      if (!(await stride(p, to))) {
        break;
      }
    }
    const { count } = await p.op<{ count: number }>("find", { near: p.position, radius: 250, name: "crude-oil", limit: 1 });
    if (count > 0 && oilFields(await wideGround(p, site)).length > 0) {
      break;
    }
  }
  for (let strides = 0; strides < 30 && !p.home(p.position); strides++) {
    if (!(await stride(p, site.middle))) {
      break;
    }
  }
  await p.go(site.middle, 20);
  console.log(clock((await p.check()).tick), "back from scouting");
}
