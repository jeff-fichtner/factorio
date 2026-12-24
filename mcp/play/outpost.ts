import { clearNest } from "./clear.ts";
import { near, stackOf, type Factory } from "./factory.ts";
import { safeWay } from "./way.ts";
import { at, clock, far, mustGoOn, type Entity, type Items, type Plan, type Player, type Point } from "./player.ts";

/**
 * Iron from the patch 620 tiles north-east, for when the home patch is dug out.
 * One boiler by the lake, drills that feed furnaces, chests between two columns of them, and what the character carries.
 */
const N = 0, E = 4, S = 8, W = 12;
const pole = (x: number, y: number): Plan => ({ name: "medium-electric-pole", x, y });

const power: Plan[] = [
  { name: "offshore-pump", x: 516.5, y: -393.5, direction: E }, ...[-393.5, -394.5, -395.5, -396.5, -397.5].map((y): Plan => ({ name: "pipe", x: 515.5, y })),
  ...[512.5, 513.5, 514.5, 515.5].map((x): Plan => ({ name: "pipe", x, y: -398.5 })),
  { name: "boiler", x: 510.5, y: -399, direction: N }, { name: "steam-engine", x: 510.5, y: -402.5, direction: N }, { name: "steam-engine", x: 510.5, y: -407.5, direction: N },
  { name: "iron-chest", x: 510.5, y: -396.5 }, { name: "burner-inserter", x: 510.5, y: -397.5, direction: S },
  pole(513.5, -402.5), pole(505.5, -405.5), pole(498.5, -409.5),
];
/** Two drills face each other across a chest, each behind its furnace; a pair of poles serves two such rows. */
const row = (n: number): Plan[] => {
  const y = -409.5 - 3 * n;
  return [
    ...(n % 2 === 0 ? [pole(489.5, y - 2), pole(491.5, y - 2)] : []),
    { name: "iron-chest", x: 490.5, y },
    { name: "steel-furnace", x: 488, y: y + 0.5 }, { name: "inserter", x: 489.5, y, direction: W }, { name: "electric-mining-drill", x: 485.5, y, direction: E },
    { name: "steel-furnace", x: 493, y: y + 0.5 }, { name: "inserter", x: 491.5, y, direction: E }, { name: "electric-mining-drill", x: 495.5, y, direction: W },
  ];
};
/** Round the boiler, then north and west of the drills. */
export const guard: Plan[] = [[506, -400], [506, -396], [515, -408], [507, -412], [519, -402], [510, -392], [500, -436], [504, -434], [496, -437], [506, -428], [476, -428], [476, -432], [476, -424], [480, -436], [484, -436], [476, -420], [488, -436], [476, -416]].map(([x, y]) => ({ name: "gun-turret", x: x!, y: y! }));
const ROWS = 8;
export const outpost: Plan[] = [...power, ...Array.from({ length: ROWS }, (_, n) => row(n)).flat()];

const OUT: Point = { x: 500, y: -385 }, HOME: Point = { x: 0, y: 0 };
const here = (e: Point) => e.x > 440 && e.y < -340;

/** Plates for one way home. */
const LOAD = 5500;
/** The least that is taken along for its fires. */
const COAL = 300;

/** What the stores give, ready or as makings, and the drills whose ore at home is spent. What works at home, and what guards it, stays. */
async function pack(p: Player, f: Factory): Promise<void> {
  await f.look();
  const want: Items = { "electric-mining-drill": 16, "offshore-pump": 1, inserter: 16, "iron-chest": 9, "medium-electric-pole": 11, "gun-turret": 8 };
  const drill = "electric-mining-drill";
  for (const e of [...p.standing.values()].filter((e) => e.name === drill && !here(e) && e.status === "no_minable_resources").sort((a, b) => far(a, p.position) - far(b, p.position))) {
    if ((await p.have(drill)) >= want[drill]!) {
      break;
    }
    await p.mineEntity(e);
  }
  await f.fetch(want);
  await f.look();
  const makings = f.bill(want, await p.inventory());
  const lacking = await f.fetch({ ...makings, coal: 1400, "steel-plate": 120 + (makings["steel-plate"] ?? 0), "stone-brick": 170, stone: 20, "copper-plate": 200 + (makings["copper-plate"] ?? 0), "electronic-circuit": 60 + (makings["electronic-circuit"] ?? 0), pipe: 30, "firearm-magazine": 100, "burner-inserter": 1 });
  console.log(clock(f.tick), "packed, lacking", JSON.stringify(lacking), "| bag", JSON.stringify(await p.inventory()));
}

async function walk(p: Player, to: Point): Promise<void> {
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

const standing = (p: Player, name: string) => [...p.standing.values()].filter((e) => e.name === name && here(e));

/** Empties the chests into the bag, as far as it holds, and fills the fires. */
async function serve(p: Player): Promise<void> {
  await p.survey();
  for (const e of standing(p, "iron-chest").filter((e) => e.x === 490.5 && (e.holds?.["iron-plate"] ?? 0) > 0)) {
    await p.take(e);
  }
  const feed = async (e: Entity, count: number, slot?: string) => {
    const lacks = count - (e.holds?.coal ?? 0), give = Math.min(lacks, await p.have("coal"));
    if (lacks > Math.min(count / 2, 40) && give > 0) {
      await p.put(e, { coal: give }, slot);
    }
  };
  // The boiler and the furnaces take about as much as one another, so its chest never gets more than half: the rest stays at hand for them.
  for (const e of standing(p, "iron-chest").filter((e) => e.x === 510.5 && (e.holds?.coal ?? 0) > 60)) {
    if (standing(p, "steel-furnace").some((f) => f.status === "no_fuel") && (await p.have("coal")) < 50) {
      e.holds!.coal! -= (await p.take(e, { coal: Math.floor(e.holds!.coal! / 2) })).coal ?? 0;
    }
  }
  const coal = await p.have("coal"), furnaces = standing(p, "steel-furnace");
  for (const e of furnaces) {
    await feed(e, Math.max(2, Math.min(20, Math.floor(coal / 2 / furnaces.length))), "fuel");
  }
  for (const e of standing(p, "iron-chest").filter((e) => e.x === 510.5)) {
    const solid = await p.have("solid-fuel");
    if (solid > 0) {
      await p.put(e, { "solid-fuel": solid });
    }
    await feed(e, Math.min(900, (e.holds?.coal ?? 0) + Math.floor(coal / 2)));
  }
  for (const e of standing(p, "gun-turret")) {
    if ((e.holds?.["firearm-magazine"] ?? 0) < 5 && (await p.have("firearm-magazine")) >= 10) {
      await p.put(e, { "firearm-magazine": 10 });
    }
  }
}

/** Those loaded in the gun count as held but are not in the bag, so only the new ones are asked for. */
async function makeMagazines(p: Player, more: number): Promise<void> {
  if (more > 0) {
    await p.craft({ "firearm-magazine": (await p.have("firearm-magazine")) + more });
  }
}

/** Stays until the bag holds a load of plates, and makes magazines for the guns here and at home meanwhile. */
async function fill(p: Player): Promise<void> {
  let most = 0, since = 0;
  for (let round = 0; round < 30; round++) {
    await serve(p);
    // A pole or a pipe taken down to get through may be what all the drills hang on.
    await p.settle();
    const { "iron-plate": plates = 0, "firearm-magazine": magazines = 0 } = await p.inventory();
    since = plates > most ? 0 : since + 1;
    most = Math.max(most, plates);
    if (since > 4) {
      const states: Items = {};
      for (const e of [...p.standing.values()].filter((e) => here(e) && /drill|furnace|boiler|engine|pump/.test(e.name))) {
        states[`${e.name} ${e.status}`] = (states[`${e.name} ${e.status}`] ?? 0) + 1;
      }
      console.log("  nothing more comes, with", plates, "plates in the bag:", JSON.stringify(states));
      return;
    }
    if (magazines < 400 && plates > 100) {
      most = 0;
      await makeMagazines(p, Math.floor(Math.min(plates, 400) / 4));
    } else if (plates >= LOAD) {
      return;
    } else {
      // As long as the drills run there is more to come.
      if (!standing(p, "electric-mining-drill").some((e) => e.status === "working" || e.status === "waiting_for_space_in_destination" || e.status === "low_power") && round > 2) {
        console.log("  the outpost stands still:", standing(p, "electric-mining-drill")[0]?.status, "with", plates, "plates in the bag");
        return;
      }
      await p.wait(40);
    }
  }
}
/** Digs ore and smelts it in furnaces that stand here: the first plates. Answers whether there is a furnace for it. */
async function byHand(p: Player, count: number): Promise<boolean> {
  const furnaces = (await p.survey()).filter((e) => e.name === "steel-furnace" && here(e)).slice(0, 4);
  if (furnaces.length === 0) {
    return false;
  }
  await p.gather("iron-ore", count, 60);
  for (const e of furnaces) {
    await p.put(e, { "iron-ore": Math.floor(count / furnaces.length) });
    await p.put(e, { coal: 3 }, "fuel");
  }
  await p.wait(count / furnaces.length / 0.625 + 3);
  for (const e of furnaces) {
    await p.take(e);
  }
  return true;
}

/** Builds what is missing, part after part, from the bag, from what the drills here have given, and from ore dug by hand while none works. */
async function raise(p: Player): Promise<void> {
  await p.survey();
  for (const e of [...row(0), ...row(1)].filter((e) => e.name === "steel-furnace")) {
    const { "steel-plate": steel = 0, "stone-brick": bricks = 0, "steel-furnace": ready = 0 } = await p.inventory();
    if (p.missing([e]).length > 0 && (ready > 0 || (steel >= 6 && bricks >= 10))) {
      await p.craft({ "steel-furnace": 1 });
      await p.build(e);
    }
  }
  const arm = async () => {
    for (const e of p.missing(guard)) {
      const { "iron-plate": plates = 0, "gun-turret": turrets = 0, "firearm-magazine": magazines = 0, "copper-plate": copper = 0 } = await p.inventory();
      if ((turrets === 0 && copper < 10) || plates < (turrets > 0 ? 0 : 60) + (magazines >= 10 ? 0 : 40)) {
        return;
      }
      await p.craft({ "gun-turret": 1 });
      await makeMagazines(p, 10 - magazines);
      await p.build(e, { "firearm-magazine": 10 });
    }
  };
  await arm();
  const add = async (e: Plan) => {
    let lacks = false;
    for (let tries = 0; !lacks && (await p.have(e.name)) === 0; tries++) {
      const plates = await p.have("iron-plate");
      try {
        await p.craft({ [e.name]: 1 });
      } catch (error) {
        if (!/not enough to make more|cannot|lack|ingredient/.test((error as Error).message)) {
          throw error;
        }
        await serve(p);
        if (plates >= 30 || tries > 12) {
          // It is not iron that is short: the rest of the outpost works without this one until the next trip brings what it takes.
          console.log("  left for the next trip:", e.name, at(e));
          lacks = true;
        } else if ((await p.have("iron-plate")) < 30) {
          const works = standing(p, "electric-mining-drill").some((d) => d.status === "working");
          if (works) {
            await p.wait(40);
          } else if (!(await byHand(p, 100))) {
            console.log("  no furnace stands to smelt in: left for the next trip:", e.name, at(e));
            lacks = true;
          }
        }
      }
    }
    if (lacks || (await p.build(e, e.name === "burner-inserter" ? { coal: 2 } : undefined)) === undefined) {
      return;
    }
    if (e.name === "burner-inserter") {
      await serve(p);
    }
    console.log(clock((await p.check()).tick), "built", e.name, at(e));
  };
  for (const e of p.missing(outpost)) {
    await add(e);
  }
  await p.settle();
  // What stood in the way was often the character itself, or a part not yet in its place.
  for (const e of outpost.filter((e) => p.blocked.delete(at(e)))) {
    await add(e);
  }
  await arm();
  await serve(p);
}

/** A load goes at once into the chests of the spent iron field that have room, the emptiest first, which the factory takes plates from: what is in the bag is lost with the next death. Answers how many plates came. */
export async function store(p: Player): Promise<number> {
  const brought = await p.have("iron-plate");
  await p.survey();
  const slots = (e: Entity) => Object.entries(e.holds ?? {}).reduce((n, [item, count]) => n + Math.ceil(count / stackOf(item)), 0);
  const roomy = [...p.standing.values()].filter((e) => e.name === "iron-chest" && e.x > 10 && e.x < 42 && e.y > 35 && e.y < 72 && slots(e) < 30).sort((a, b) => slots(a) - slots(b) || far(a, p.position) - far(b, p.position));
  for (const chest of roomy) {
    const plates = await p.have("iron-plate");
    if (plates < 200) {
      return brought;
    }
    await p.put(chest, { "iron-plate": plates - 100 });
  }
  const left = await p.have("iron-plate");
  if (left >= 200) {
    console.log("  no chest has room for", left, "plates");
  }
  return brought;
}

/** One trip: what the outpost lacks and coal for its fires out there, a load of plates back. Answers how many plates came home. */
export async function trip(p: Player, f: Factory): Promise<number> {
  await outfit(p, f);
  const stands = [...p.standing.values()].some((e) => e.name === "electric-mining-drill" && here(e));
  if (stands) {
    await f.fetch({ coal: 1500, "solid-fuel": 300, "gun-turret": 4, "firearm-magazine": 150, "copper-plate": 150, "steel-plate": 60, "stone-brick": 100, stone: 10, pipe: 20, "electronic-circuit": 40, "copper-cable": 40 });
    const coal = await p.have("coal");
    if (coal < COAL) {
      // Each piece of it is some fourteen plates: worth digging by hand when the stores hold none.
      await p.go({ x: -20, y: 52 }, 4);
      await p.gather("coal", COAL - coal, 14);
    }
  } else {
    await pack(p, f);
  }
  await walk(p, OUT);
  await finish(p);
  return store(p);
}

/** Home by the safe way with what is at hand, if a trip was broken off out there: the shortest way leads through nests. */
export async function comeHome(p: Player): Promise<void> {
  if (!near(p.position)) {
    await walk(p, HOME);
    await store(p);
  }
}

/** The part of a trip that begins at the outpost. */
export async function finish(p: Player): Promise<void> {
  const { entities } = await p.op<{ entities: Record<string, Entity & { position: Point }> }>("find", { near: p.position, radius: 90, type: "character-corpse", limit: 5 });
  for (const bag of Object.values(entities)) {
    await p.take({ ...bag, x: bag.position.x, y: bag.position.y });
  }
  await raise(p);
  await fill(p);
  const nest = await p.op<{ entities: Record<string, { position: Point }> }>("find", { near: { x: 490, y: -415 }, radius: 70, force: "enemy", type: ["unit-spawner", "turret"], limit: 50 });
  const first = Object.values(nest.entities).map((e) => e.position).sort((a, b) => far(a, p.position) - far(b, p.position))[0];
  const { "gun-turret": turrets = 0, "copper-plate": copper = 0 } = await p.inventory();
  if (first !== undefined && copper >= 10 * (12 - turrets)) {
    // It would send its biters at every load that is dug here.
    await p.craft({ "gun-turret": 12 });
    console.log("  the nest by the outpost", (await clearNest(p, first.x, first.y, 35)) ? "is cleared" : "is not cleared");
    await fill(p);
  }
  await walk(p, HOME);
}

