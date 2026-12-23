import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GameError } from "../src/link.ts";
import { clearNest } from "./clear.ts";
import { Factory, neededFor } from "./factory.ts";
import { burners } from "./opening.ts";
import { clock, Died, far, Player, type Entity, type Items, type Point } from "./player.ts";
import { research, stages, type Stage } from "./stages.ts";

/**
 * Plays the game on from wherever it stands: node play/play.ts <real seconds> [<name of the last stage to build>]
 * Every step checks that the character lives, fills turrets and fires first, then does the first stage that is not whole.
 */
const [seconds, last] = process.argv.slice(2) as [string, string | undefined];
/** With nothing new for this long, in ticks, the script stops and says what it waits for. */
const PATIENCE = 20 * 3600;
const HOME = { x: 0, y: 20 };
/** How far out nests are cleared: what they send comes from no further, and what they settle reaches the factory from there. */
const WATCHED = 260;
/** What is taken to a nest, besides what stays behind for the turrets at home. */
const KIT: Items = { "gun-turret": 10, "firearm-magazine": 150 };

const p = new Player();
await p.begin(60, 100_000);
const f = new Factory(p);
const until = Date.now() + Number(seconds) * 1000;
let changed = 0;
let told = "";
let lastSweep = -Infinity;
let sweeping: Point[] = [];

const say = (what: string) => console.log(clock(f.tick), what);

/** After a death: up again, to the bag if nothing stands near it, and the gun back in hand. */
async function recover(): Promise<void> {
  await p.begin(60, 100_000);
  const { entities } = await p.op<{ entities: Record<string, Entity & { position: Point }> }>("find", { near: p.position, radius: 400, type: "character-corpse", limit: 20 });
  const bags = Object.values(entities).sort((a, b) => far(a.position, p.position) - far(b.position, p.position));
  console.log(`  up again, ${bags.length} bags`);
  for (const bag of bags) {
    const foes = await p.op<{ entities: Record<string, unknown> }>("find", { near: bag.position, radius: 30, force: "enemy", limit: 20 });
    if (Object.keys(foes.entities).length > 3) {
      console.log(`  a bag at ${Math.round(bag.position.x)},${Math.round(bag.position.y)} is left: enemies stand round it`);
      continue;
    }
    await p.take({ ...bag, x: bag.position.x, y: bag.position.y });
  }
  await arm();
}

/** The best gun, armour and rounds at hand are worn. */
async function arm(): Promise<void> {
  const { inventory, wearing } = await p.op<{ inventory: Items; wearing: { guns: Items; ammo: Items; armor: Items } }>("state");
  if (inventory["submachine-gun"] !== undefined && wearing.guns["submachine-gun"] === undefined) {
    await p.op("equip", { item: "submachine-gun", slot: 1, gun: 1 });
  }
  if (inventory["heavy-armor"] !== undefined && wearing.armor["heavy-armor"] === undefined) {
    await p.op("equip", { item: "heavy-armor" });
  }
  if (Object.keys(wearing.ammo).length === 0 && (inventory["firearm-magazine"] ?? 0) > 10) {
    await p.op("equip", { item: "firearm-magazine", slot: 1 });
  }
}

/** Nests in the watched ground, one point for each group. */
async function nests(): Promise<Point[]> {
  const { entities } = await p.op<{ entities: Record<string, { position: Point }> }>("find", { near: HOME, radius: WATCHED, force: "enemy", type: ["unit-spawner", "turret"], limit: 500 });
  const groups: Point[] = [];
  for (const e of Object.values(entities)) {
    if (!groups.some((g) => far(g, e.position) < 35)) {
      groups.push(e.position);
    }
  }
  return groups.sort((a, b) => far(a, HOME) - far(b, HOME));
}

async function makings(items: Items): Promise<Items> {
  const held = await p.inventory();
  const lacking = await f.fetch(f.bill(items, held, new Set()));
  if (Object.keys(lacking).length === 0) {
    await p.craft(items);
  }
  return lacking;
}

/** Gets the kit and clears what nests are there. Answers what the kit lacks. */
async function sweep(where: Point[]): Promise<Items> {
  f.keep = { ...KIT };
  const lacking = await makings(KIT);
  if (Object.keys(lacking).length > 0) {
    return lacking;
  }
  await arm();
  for (const nest of where) {
    if ((await p.have("firearm-magazine")) < 100 || (await p.have("gun-turret")) < 7) {
      break;
    }
    const gone = await clearNest(p, nest.x, nest.y, 35);
    say(`nest at ${Math.round(nest.x)},${Math.round(nest.y)} ${gone ? "cleared" : "not cleared"}`);
    if (gone) {
      cleared.add(`${nest.x},${nest.y}`);
      writeFileSync(CLEARED, JSON.stringify([...cleared]));
    }
    changed = f.tick;
  }
  f.keep = {};
  return {};
}

const isDone = (s: Stage) => s.plan !== undefined ? p.missing(s.plan).length === 0 : s.nests!.every((n) => cleared.has(`${n.x},${n.y}`));
const isOpen = (s: Stage, done: Set<string>) => (s.after === undefined || done.has(s.after)) && [...neededFor(s.plan ?? [])].every((t) => done.has(t));
/** Technologies worth their plates whatever is being saved up for: most of what is built waits for them. */
const URGENT = new Set(["gun-turret", "military", "electric-mining-drill", "automation", "logistic-science-pack"]);
/** Nests of the stages found gone, kept beside the game's saves so that the next script knows. */
const CLEARED = join(p.data, "cleared.json");
const cleared = new Set<string>(existsSync(CLEARED) ? JSON.parse(readFileSync(CLEARED, "utf8")) as string[] : []);

async function step(): Promise<boolean> {
  const done = await f.researched();
  f.wanted = research.find((group) => group.some((t) => !done.has(t))) ?? [];
  const { short } = await f.tour();
  await f.look();
  const upTo = last === undefined ? stages : stages.slice(0, stages.findIndex((s) => s.name === last) + 1);
  const stage = upTo.find((s) => isOpen(s, done) && !isDone(s));
  const study = await f.study(done);
  if (last !== undefined && upTo.every(isDone)) {
    return true;
  }
  let lacking: Items = {};
  const all = [...p.standing.values()];
  const turrets = all.filter((e) => e.name === "gun-turret");
  if (turrets.some((e) => (e.holds?.["firearm-magazine"] ?? 0) < 3)) {
    // A turret without rounds comes before anything else is built.
    lacking = await makings({ "firearm-magazine": (await p.have("firearm-magazine")) + 20 });
  }
  if (Object.keys(lacking).length === 0 && f.tick - lastSweep > 15 * 3600 && done.has("gun-turret") && stages.filter((s) => s.nests !== undefined).every((s) => isDone(s))) {
    sweeping = await nests();
    lastSweep = f.tick;
  }
  if (Object.keys(lacking).length > 0) {
    // Waits for the rounds.
  } else if (sweeping.length > 0) {
    lacking = await sweep(sweeping);
    if (Object.keys(lacking).length === 0) {
      sweeping = [];
      return false;
    }
  } else if (stage?.nests !== undefined) {
    lacking = await sweep(stage.nests.filter((n) => !cleared.has(`${n.x},${n.y}`)));
  } else if (stage?.plan !== undefined) {
    f.keep = {};
    lacking = await f.buildSome(stage.plan);
    if (Object.keys(lacking).length === 0) {
      say(`built ${stage.name}`);
      changed = f.tick;
      return false;
    }
    f.keep = { "iron-plate": 200, "copper-plate": 100 };
  }
  // Until machines make them, red and green science are made by hand, from what building leaves.
  if (all.some((e) => e.name === "lab")) {
    for (const pack of ["automation-science-pack", "logistic-science-pack"]) {
      if ((short[pack] ?? 0) > 0 && !all.some((e) => e.recipe === pack)) {
        // While something is being saved up for, only plates beyond it go into science.
        const batch = { [pack]: 10 };
        if (Object.keys(lacking).length > 0 && !URGENT.has(study.current ?? "")) {
          continue;
        }
        if (Object.keys(await f.fetch(f.bill(batch, await p.inventory(), new Set()))).length === 0) {
          await p.craftOnTheWay(pack, 10);
        }
      }
    }
  }
  const line = `${stage?.name ?? "all built"} lacking ${JSON.stringify(lacking)} | ${study.current ?? "no research"} ${study.progress.toFixed(2)}`;
  if (line !== told) {
    if (line.split(" | ")[0] !== told.split(" | ")[0]) {
      say(`${line} | short ${JSON.stringify(short)}`);
    }
    told = line;
    changed = f.tick;
  } else if (f.tick - changed > PATIENCE) {
    throw new Error(`nothing has changed for twenty minutes of the game: ${line}, short ${JSON.stringify(short)}`);
  }
  await p.wait(20);
  return false;
}

let faults = 0;
let finished = false;
while (Date.now() < until && !finished) {
  try {
    if (![...p.standing.values()].some((e) => e.name === "boiler")) {
      await burners(p);
      await f.look();
    }
    finished = await step();
    faults = 0;
  } catch (error) {
    if (error instanceof Died) {
      console.log(clock(f.tick), "died at", Math.round(p.position.x), Math.round(p.position.y));
      await recover().catch((e: Error) => { if (!(e instanceof Died)) { throw e; } });
    } else if (error instanceof GameError || /could not walk|no way off|not enough to make more|nothing else gives/.test((error as Error).message)) {
      // What biters destroyed since the last look is not there to be walked to or filled; the next step goes by what stands.
      console.log(clock(f.tick), "  ", (error as Error).message.slice(0, 220));
      if (++faults > 5) {
        throw error;
      }
      await p.wait(5);
    } else {
      throw error;
    }
  }
}
const s = await p.check().catch(() => undefined);
console.log(clock(s?.tick ?? f.tick), finished ? "finished" : "time up", JSON.stringify(s?.inventory));
p.end();
