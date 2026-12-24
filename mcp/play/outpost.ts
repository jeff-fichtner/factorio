import type { Factory } from "./factory.ts";
import { stackOf } from "./factory.ts";
import { inside } from "./ground.ts";
import { add, at, clock, far, mustGoOn, type Entity, type Items, type Plan, type Player, type Point } from "./player.ts";
import type { Outpost, Site } from "./site.ts";
import { safeWay } from "./way.ts";

/** Trips to a field further off, for when those at home are dug out: smelters on a line of poles from home, and what the character carries. */

/** Plates for one way home. */
const LOAD = 5500;

/** Coal a furnace is given for the time until the next trip. */
const FUEL = 40;

export async function walk(p: Player, to: Point): Promise<void> {
  const way = await safeWay(p, p.position, to).catch((error: Error) => {
    mustGoOn(error);
    // The game's own pathfinder may know a way through what the coarse map calls closed.
    console.log(" ", error.message);
    return [to];
  });
  console.log("  the way", way.map(at).join(" "));
  // On the open way it is faster to walk on than to stop for every biter.
  p.hunting = true;
  try {
    for (const point of way) {
      await p.go(point, 14);
      await p.settle();
    }
  } finally {
    p.hunting = false;
  }
  console.log(clock((await p.check()).tick), "at", at(p.position));
}

/** Gun, armour and the better rounds for the way, which leads past nests. */
async function outfit(p: Player, f: Factory): Promise<void> {
  const { wearing } = await p.op<{ wearing: { guns: Items; armor: Items } }>("state");
  for (const [item, on] of [["heavy-armor", wearing.armor], ["submachine-gun", wearing.guns]] as [string, Items][]) {
    if (on[item] !== undefined) {
      continue;
    }
    const missing = await f.fetch(f.bill({ [item]: 1 }, await p.inventory()));
    if (Object.keys(missing).length > 0) {
      console.log("  goes without", item, JSON.stringify(missing));
      continue;
    }
    await p.craft({ [item]: 1 });
    // Armour goes on by itself when none is worn.
    if ((await p.inventory())[item] !== undefined) {
      await p.op("equip", item === "submachine-gun" ? { item, slot: 1, gun: 1 } : { item });
    }
  }
  await f.fetch({ "piercing-rounds-magazine": 60 });
  if ((await p.inventory())["piercing-rounds-magazine"] !== undefined) {
    await p.op("equip", { item: "piercing-rounds-magazine", slot: 1 });
  }
}

/** The parts of an outpost in the order they are built: the line that brings its power, its guns with the first rows, then row after row. */
const parts = (o: Outpost): Plan[] => [...o.line, ...o.rows.slice(0, 2).flat(), ...o.guard, ...o.rows.slice(2).flat()];

/** Makes what of an outpost is missing, as much of it as the stores give, from the first part on. Answers those that are taken along. */
async function pack(p: Player, f: Factory, o: Outpost): Promise<Plan[]> {
  await f.look();
  let part = p.missing(parts(o));
  while (part.length > 0) {
    const cost: Items = {};
    part.forEach((e) => add(cost, { [e.name]: 1 }));
    add(cost, { "firearm-magazine": 10 * (cost["gun-turret"] ?? 0) });
    if (Object.keys(await f.fetch(f.bill(cost, await p.inventory()))).length === 0) {
      await p.craft(cost);
      return part;
    }
    part = part.slice(0, Math.floor(part.length / 2));
  }
  return part;
}

/** Empties the chests of an outpost into the bag, and fills its fires and guns. */
async function serve(p: Player, o: Outpost): Promise<void> {
  const here = (await p.survey()).filter((e) => inside(o.box, e));
  const plate = `${o.ore}-plate`;
  /** On the way to one thing the character may have to take down another to get by. */
  const stands = (e: Entity) => p.standing.get(at(e))?.$handle === e.$handle;
  for (const e of here.filter((e) => e.name === "iron-chest" && (e.holds?.[plate] ?? 0) > 0)) {
    await p.take(e, { [plate]: e.holds![plate]! });
  }
  for (const e of here.filter((e) => e.name.endsWith("furnace") && (e.holds?.coal ?? 0) < FUEL / 2)) {
    const give = Math.min(FUEL - (e.holds?.coal ?? 0), await p.have("coal"));
    if (give > 0 && stands(e)) {
      await p.put(e, { coal: give }, "fuel");
    }
  }
  for (const e of here.filter((e) => e.name === "gun-turret" && Object.values(e.holds ?? {}).reduce((n, c) => n + c, 0) < 5)) {
    if ((await p.have("firearm-magazine")) >= 10) {
      await p.put(e, { "firearm-magazine": 10 });
    }
  }
}

/** Stays until the bag holds a load of plates, or for ten rounds. */
async function fill(p: Player, o: Outpost): Promise<void> {
  for (let round = 0; round < 10; round++) {
    await serve(p, o);
    await p.settle();
    const plates = await p.have(`${o.ore}-plate`);
    const digs = [...p.standing.values()].some((e) => e.name === "electric-mining-drill" && inside(o.box, e) && /working|low_power|waiting/.test(e.status ?? ""));
    if (plates >= LOAD || !digs) {
      console.log(`  ${plates} plates in the bag${digs ? "" : ", and no drill works"}`);
      return;
    }
    await p.wait(40);
  }
}

/** A load goes at once into the chests of the smelters at home that have room, the emptiest first: what is in the bag is lost with the next death. */
export async function store(p: Player, site: Site): Promise<number> {
  await p.survey();
  const slots = (e: Entity) => Object.entries(e.holds ?? {}).reduce((n, [item, count]) => n + Math.ceil(count / stackOf(item)), 0);
  const smelters = new Set(site.stages.filter((s) => /^(iron|copper) \d/.test(s.name)).flatMap((s) => s.plan!).filter((e) => e.name === "iron-chest").map(at));
  let brought = 0;
  for (const plate of ["iron-plate", "copper-plate"]) {
    let left = await p.have(plate);
    brought += left;
    const roomy = [...p.standing.values()].filter((e) => smelters.has(at(e)) && slots(e) < 30).sort((a, b) => slots(a) - slots(b) || far(a, p.position) - far(b, p.position));
    for (const chest of roomy) {
      if (left < 200) {
        break;
      }
      left -= (await p.put(chest, { [plate]: left - 100 }))[plate] ?? 0;
    }
  }
  return brought;
}

/** One trip: what the outpost lacks and coal for its fires out there, a load of plates back. Answers how many plates came home. */
export async function trip(p: Player, f: Factory, site: Site): Promise<number> {
  const o = site.outpost!;
  await outfit(p, f);
  const carried = await pack(p, f, o);
  const furnaces = o.rows.flat().filter((e) => e.name.endsWith("furnace")).length;
  await f.fetch({ coal: FUEL * furnaces, "firearm-magazine": 100 });
  const line = new Set(o.line.map(at));
  await p.ensure(carried.filter((e) => line.has(at(e))));
  await walk(p, o.middle);
  await bags(p);
  await p.ensure(carried);
  await fill(p, o);
  await walk(p, site.middle);
  return store(p, site);
}

/** What the character dropped when it died near by. */
async function bags(p: Player): Promise<void> {
  const { entities } = await p.op<{ entities: Record<string, Entity & { position: Point }> }>("find", { near: p.position, radius: 90, type: "character-corpse", limit: 5 });
  for (const bag of Object.values(entities)) {
    await p.take({ ...bag, x: bag.position.x, y: bag.position.y });
  }
}

/** Home by the safe way with what is at hand, if a trip was broken off out there: the shortest way leads through nests. */
export async function comeHome(p: Player, site: Site): Promise<void> {
  if (!p.home(p.position)) {
    await walk(p, site.middle);
    await store(p, site);
  }
}
