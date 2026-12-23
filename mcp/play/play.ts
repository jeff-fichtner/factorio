import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GameError } from "../src/link.ts";
import { clearNest } from "./clear.ts";
import { comeHome, trip } from "./outpost.ts";
import { Factory, near, waitsFor } from "./factory.ts";
import { burners } from "./opening.ts";
import { Library } from "../src/library.ts";
import { add, clock, Died, far, Full, Player, type Entity, type Items, type Point } from "./player.ts";
import { rows } from "./layout.ts";
import { research, stages, type Stage } from "./stages.ts";

/**
 * Plays the game on from wherever it stands: node play/play.ts <real seconds> [<name of the last stage to build>]
 * Every step checks that the character lives, fills turrets and fires first, then does the first stage that is not whole.
 */
const [seconds, last] = process.argv.slice(2) as [string, string | undefined];
/** With nothing new for this long, in ticks, the script stops and says what it waits for. */
const PATIENCE = 20 * 3600;
/** Times the normal speed between waits: as fast as the requests that build and haul keep up with. */
const SPEED = 60;
const HOME = { x: 0, y: 20 };
/** How far out nests are cleared: what they send comes from no further, and what they settle reaches the factory from there. */
const WATCHED = 260;
const SAFE = process.env.PLAY_SAFE ?? "";
if (!existsSync(SAFE)) {
  throw new Error("PLAY_SAFE is not a folder: where a copy of every save goes, outside what is deleted with the worktree");
}
let nextSave = 0;
/** What is taken to nests that settled since: they are few and young. */
const KIT: Items = { "gun-turret": 14, "firearm-magazine": 300 };
/** Once medium biters come. */
const LATE_KIT: Items = { "gun-turret": 20, "firearm-magazine": 400 };
/** For a nest at the wall, near enough to fetch more from home. */
const SMALL_KIT: Items = { "gun-turret": 12, "firearm-magazine": 400 };

const p = new Player();
await p.begin(SPEED, 100_000);
const f = new Factory(p);
if (last !== undefined && !stages.some((s) => s.name === last)) {
  throw new Error(`no stage named ${last}; there are: ${stages.map((s) => s.name).join(", ")}`);
}
/** The name this game keeps in its saves: two games on one map, or in one folder, are told apart by it. */
const { game: GAME } = await p.op<{ game: string }>("situation", { new_game_name: Library.newId() });
const until = Date.now() + Number(seconds) * 1000;
let changed = 0;
let told = "";
/** Seconds of the game the last tour took. */
let toured = 0;
let lastSweep = -Infinity;
let lastRaid = -Infinity;
let sweeping: Point[] = [];
let saidKit = -Infinity;

/** When the next trip to the outpost may begin: one that brought nothing is not repeated at once. */
let nextTrip = 0;

const say = (what: string) => console.log(clock(p.tick), what);

/** Faults the next step can get over: what biters destroyed since the last look is not there to be walked to or filled. */
const passing = (error: unknown) => error instanceof GameError || error instanceof Full || /could not walk|no way off|no way over|not enough to make more|nothing else gives|no answer from the game/.test((error as Error).message);

/** After a death: up again, to the bag if nothing stands near it, and the gun back in hand. */
async function recover(): Promise<void> {
  await p.begin(SPEED, 100_000);
  const { entities } = await p.op<{ entities: Record<string, Entity & { position: Point }> }>("find", { near: p.position, radius: 400, type: "character-corpse", limit: 20 });
  const bags = Object.values(entities).sort((a, b) => far(a.position, p.position) - far(b.position, p.position));
  console.log(`  up again, ${bags.length} bags`);
  const late = (await f.researched()).has("chemical-science-pack");
  for (const bag of bags) {
    // Medium biters roam between the nests by then, and the walk costs more than a bag holds.
    if (late && !(bag.position.x > -90 && bag.position.x < 140 && bag.position.y > -55 && bag.position.y < 120)) {
      continue;
    }
    const foes = await p.op<{ entities: Record<string, unknown> }>("find", { near: bag.position, radius: 30, force: "enemy", limit: 20 });
    if (Object.keys(foes.entities).length > 3) {
      console.log(`  a bag at ${Math.round(bag.position.x)},${Math.round(bag.position.y)} is left: enemies stand round it`);
      continue;
    }
    try {
      await p.take({ ...bag, x: bag.position.x, y: bag.position.y });
    } catch (error) {
      if (!passing(error)) {
        throw error;
      }
      console.log(`  a bag at ${Math.round(bag.position.x)},${Math.round(bag.position.y)} is left: ${(error as Error).message.slice(0, 160)}`);
    }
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
  const lacking = await f.fetch(f.bill(items, held));
  if (Object.keys(lacking).length === 0) {
    await p.craft(items);
  }
  return lacking;
}

/** Makes so many magazines more. Those loaded in the gun count as held but are not in the bag, so only the new ones are billed. */
async function rounds(more: number): Promise<Items> {
  // What lies in the stores first: new ones take plates.
  if (Object.keys(await f.fetch({ "firearm-magazine": more })).length === 0) {
    return {};
  }
  const lacking = await f.fetch(f.bill({ "firearm-magazine": more }, { ...(await p.inventory()), "firearm-magazine": 0 }));
  if (Object.keys(lacking).length === 0) {
    await p.craft({ "firearm-magazine": (await p.have("firearm-magazine")) + more });
  }
  return lacking;
}

/** Gets the kit and clears what nests are there. Answers what the kit lacks. */
async function sweep(where: Point[], kit: Items): Promise<Items> {
  f.keep = { ...kit };
  const { wearing } = await p.op<{ wearing: { guns: Items; armor: Items } }>("state");
  const done = await f.researched();
  const worn: Items = { ...(done.has("military") ? { "submachine-gun": 1 } : {}), ...(done.has("heavy-armor") ? { "heavy-armor": 1 } : {}) };
  const lacking = await makings(Object.fromEntries(Object.entries({ ...kit, ...worn }).filter(([item]) => wearing.guns[item] === undefined && wearing.armor[item] === undefined)));
  if (Object.keys(lacking).length > 0) {
    return lacking;
  }
  await arm();
  const left = [...where];
  // Two at most on one way out: nobody feeds the factory meanwhile.
  for (let outing = 0; outing < 2 && left.length > 0; outing++) {
    // The nearest next, so that the way to one does not lead through another.
    const nest = left.sort((a, b) => far(a, p.position) - far(b, p.position)).shift()!;
    if ((await p.have("firearm-magazine")) < 120 || (await p.have("gun-turret")) < 7) {
      break;
    }
    const gone = await clearNest(p, nest.x, nest.y, 35);
    say(`nest at ${Math.round(nest.x)},${Math.round(nest.y)} ${gone ? "cleared" : "not cleared"}`);
    if (gone) {
      cleared.add(`${nest.x},${nest.y}`);
      writeFileSync(CLEARED, JSON.stringify([...cleared]));
    }
    changed = p.tick;
  }
  f.keep = {};
  return {};
}

p.rows = rows;
const isDone = (s: Stage) => s.plan !== undefined ? p.missing(s.plan).length === 0 : s.nests!.every((n) => cleared.has(`${n.x},${n.y}`));
/** What the stage in hand lacks and machines make, so that they make it. */
let ordered: Items = {};
const needs = waitsFor(stages);
const isOpen = (s: Stage, done: Set<string>) => [...needs.get(s)!].every((t) => done.has(t));
/** Technologies worth their plates whatever is being saved up for: most of what is built waits for them. */
const URGENT = new Set(["gun-turret", "military", "electric-mining-drill", "automation", "logistic-science-pack"]);
/** Nests of the stages found gone, kept beside the game's saves so that the next script knows. */
const CLEARED = join(p.data, `cleared-${GAME}.json`);
const cleared = new Set<string>(existsSync(CLEARED) ? JSON.parse(readFileSync(CLEARED, "utf8")) as string[] : []);

/** Saves the game every half hour of its time, with a copy in the folder PLAY_SAFE names. */
async function keep(): Promise<void> {
  if (p.tick < nextSave) {
    return;
  }
  const name = `play-${clock(p.tick)}`;
  await p.game.save(name, true);
  copyFileSync(join(p.data, "saves", `${name}.zip`), join(SAFE, `${GAME}-${name}.zip`));
  nextSave = p.tick + 30 * 3600;
}

/** Launches the rocket once it stands ready. Answers whether one has gone up. */
async function launch(): Promise<boolean> {
  const silo = [...p.standing.values()].find((e) => e.name === "rocket-silo");
  if (silo === undefined) {
    return false;
  }
  const { rocket } = await p.op<{ rocket: { status: string; parts: number; of: number } }>("inspect", { entity: { $handle: silo.$handle } });
  if (rocket.parts !== rocketParts) {
    rocketParts = rocket.parts;
    changed = p.tick;
    say(`the rocket: ${rocket.parts} of ${rocket.of} parts, ${rocket.status}`);
  }
  if (rocket.status !== "rocket_ready") {
    return false;
  }
  await p.go(silo, 8);
  await p.op("launch_rocket", { entity: { $handle: silo.$handle } });
  say("the rocket is launched");
  for (let i = 0; i < 20; i++) {
    await p.wait(10);
    const { rockets_launched } = await p.op<{ rockets_launched: number }>("state");
    if (rockets_launched > 0) {
      say(`rockets launched: ${rockets_launched}`);
      await p.game.save("rocket-launched", true);
      copyFileSync(join(p.data, "saves", "rocket-launched.zip"), join(SAFE, `${GAME}-rocket-launched.zip`));
      return true;
    }
  }
  throw new Error("the rocket was launched and the game does not count it");
}
let rocketParts = 0;

/** How many turrets of the factory have next to nothing to fire. */
const emptyTurrets = () => [...p.standing.values()].filter((e) => e.name === "gun-turret" && near(e) && Object.values(e.holds ?? {}).reduce((sum, n) => sum + n, 0) < 3).length;

async function step(): Promise<boolean> {
  // A wait or a fight that was cut short leaves the game at another speed.
  await p.speed(SPEED);
  await comeHome(p);
  const done = await f.researched();
  const at = research.findIndex((g) => g.wanted.some((t) => !done.has(t)));
  const group = research.at(at)!;
  f.wanted = group.wanted;
  f.ahead = at === -1 ? [] : research[at + 1]?.wanted ?? [];
  f.extra = add({ ...ordered }, group.extra ?? {});
  // A round through the whole factory takes a quarter of an hour, so each visit brings more than that.
  f.horizon = done.has("chemical-science-pack") ? 2400 : 1200;
  const began = (await p.check()).tick;
  if (done.has("gun-turret")) {
    await arm();
  }
  // With turrets empty and hardly a plate to fill them, plates go into rounds and into nothing else.
  await f.look();
  const plates = f.stock(await p.inventory())["iron-plate"] ?? 0;
  f.fuelOnly = done.has("chemical-science-pack") && plates < 1500 && emptyTurrets() > 3;
  const { short } = await f.tour();
  toured = Math.round(((await p.check()).tick - began) / 60);
  await f.look();
  // Once plates come from the outpost, what stood on the spent iron at home is not put up again.
  const wanted = done.has("production-science-pack") ? stages.filter((s) => !/iron/.test(s.name)) : stages;
  const upTo = last === undefined ? wanted : wanted.filter((s) => stages.indexOf(s) <= stages.findIndex((s) => s.name === last));
  // With hardly a plate left of iron or of copper, what makes it comes before all that takes it, but for the power it runs on.
  const starved = (f.stock(await p.inventory())["iron-plate"] ?? 0) < 400;
  const open = upTo.filter((s) => isOpen(s, done) && !isDone(s));
  const bare = starved ? /^iron/ : (f.stock(await p.inventory())["copper-plate"] ?? 0) < 200 ? /^(coal|copper)/ : undefined;
  const stage = open[0]?.name === "power" || bare === undefined ? open[0] : open.find((s) => bare.test(s.name)) ?? open[0];
  const study = await f.study(done);
  if (await launch()) {
    return true;
  }
  if (last !== undefined && upTo.length > 0 && upTo.every(isDone)) {
    return true;
  }
  // The home patch is dug out by the time purple science is known: plates come from the outpost, which hangs on medium poles.
  if (done.has("production-science-pack") && done.has("electric-energy-distribution-1") && p.tick >= nextTrip && (f.stock(await p.inventory())["iron-plate"] ?? 0) < 1000) {
    say("to the outpost for iron");
    f.keep = {};
    const brought = await trip(p, f);
    changed = p.tick;
    nextTrip = brought >= 1000 ? 0 : p.tick + 30 * 3600;
    say(`back with ${brought} plates`);
    return false;
  }
  let lacking: Items = {};
  const all = [...p.standing.values()];
  const empty = emptyTurrets();
  if (empty > 0) {
    // A turret without rounds comes before anything else is built.
    lacking = await rounds(Math.min(100, 10 * empty));
  }
  if (Object.keys(lacking).length === 0 && p.tick - lastSweep > (done.has("physical-projectile-damage-4") ? 45 : 15) * 3600 && done.has("gun-turret") && stages.filter((s) => s.nests !== undefined).every((s) => isDone(s))) {
    sweeping = await nests();
    lastSweep = p.tick;
  }
  // Without plates for rounds, what makes plates is the only way to them.
  const forRounds = Object.keys(lacking).length > 0 && !starved;
  // Power, coal and metal that stood and are gone come before any nest: it may be the pole that everything hangs on. A lost turret does not:
  // the nest is what took it.
  const broken = stage?.plan !== undefined && /^(power|coal|boiler|iron|copper)/.test(stage.name) && !/again/.test(stage.name) && upTo.slice(upTo.indexOf(stage) + 1).some((s) => s.plan !== undefined && s.plan.some((e) => e.after === undefined && e.change !== true) && isDone(s));
  // A kit is a thousand plates: it goes out from plenty, not from what repairs need.
  const plenty = !done.has("chemical-science-pack") || (f.stock(await p.inventory())["iron-plate"] ?? 0) > 6000;
  if (!forRounds && !plenty && !broken && p.tick - lastRaid > 20 * 3600) {
    // A nest at the wall sends more than the wall can take, so it is worth a small kit even then.
    const close = (await nests()).filter((n) => n.x > -110 && n.x < 165 && n.y > -80 && n.y < 145);
    if (close.length > 0) {
      const kit = await sweep(close, SMALL_KIT);
      if (Object.keys(kit).length === 0) {
        lastRaid = p.tick;
        return false;
      }
      if (p.tick - saidKit > 10 * 3600) {
        say(`${close.length} nests at the wall, the kit lacks ${JSON.stringify(kit)}`);
        saidKit = p.tick;
      }
    }
  }
  if (!forRounds && plenty && sweeping.length > 0 && (!broken || p.tick - lastSweep > 60 * 3600)) {
    // What the kit lacks may wait for what a stage repairs, so building goes on beside it.
    const kit = await sweep(sweeping, done.has("chemical-science-pack") ? LATE_KIT : KIT);
    if (Object.keys(kit).length === 0) {
      sweeping = [];
      lastSweep = p.tick - 10 * 3600;
      return false;
    }
    if (p.tick - saidKit > 10 * 3600) {
      say(`${sweeping.length} nests to clear, the kit lacks ${JSON.stringify(kit)}`);
      saidKit = p.tick;
    }
  }
  if (forRounds) {
    // Waits for the rounds.
  } else if (stage?.nests !== undefined) {
    lacking = await sweep(stage.nests.filter((n) => !cleared.has(`${n.x},${n.y}`)), stage.kit!);
  } else if (stage?.plan !== undefined) {
    f.keep = {};
    const todo = p.missing(stage.plan);
    lacking = await f.buildSome(stage.plan);
    if (Object.keys(lacking).length === 0) {
      // Which few, when it is a repair, tells what keeps going missing.
      const which = todo.length < 6 ? `: ${todo.map((e) => `${e.name} ${e.x},${e.y}`).join(", ")}` : `, ${todo.length} parts`;
      say(`built ${stage.name}${which} (tour ${toured}s)`);
      changed = p.tick;
      return false;
    }
    f.keep = { "iron-plate": 200, "copper-plate": 100 };
  }
  if (starved && lacking["iron-plate"] !== undefined && done.has("electric-mining-drill")) {
    await f.ironByHand(150);
    changed = p.tick;
  }
  ordered = Object.fromEntries(Object.entries(lacking).filter(([item]) => !/^(iron|copper)-plate$|^stone|^coal$|^wood$/.test(item)));
  // Until machines make them, red and green science are made by hand, from what building leaves.
  if (all.some((e) => e.name === "lab")) {
    for (const pack of ["automation-science-pack", "logistic-science-pack"]) {
      if ((short[pack] ?? 0) > 0 && !all.some((e) => e.recipe === pack)) {
        // While something is being saved up for, only plates beyond it go into science.
        const batch = { [pack]: 10 };
        if (Object.keys(lacking).length > 0 && !URGENT.has(study.current ?? "")) {
          continue;
        }
        if (Object.keys(await f.fetch(f.bill(batch, await p.inventory()))).length === 0) {
          await p.craftOnTheWay(pack, 10);
        }
      }
    }
  }
  const line = `${stage?.name ?? "all built"} lacking ${JSON.stringify(lacking)} | ${study.current ?? "no research"} ${study.progress.toFixed(2)}`;
  if (line !== told) {
    if (line.split(" | ")[0] !== told.split(" | ")[0]) {
      say(`${line} | tour ${toured}s | short ${JSON.stringify(short)}`);
    }
    told = line;
    changed = p.tick;
  } else if (p.tick - changed > PATIENCE) {
    throw new Error(`nothing has changed for twenty minutes of the game: ${line}, short ${JSON.stringify(short)}`);
  }
  await p.wait(20);
  return false;
}

let faults = 0;
let finished = false;
while (Date.now() < until && !finished) {
  try {
    if (![...p.standing.values()].some((e) => near(e) && (e.name === "boiler" || e.name === "lab"))) {
      await burners(p);
      await f.look();
    }
    finished = await step();
    await keep();
    faults = 0;
  } catch (error) {
    if (error instanceof Died) {
      console.log(clock(p.tick), "died at", Math.round(p.position.x), Math.round(p.position.y));
      if (sweeping.length > 0) {
        // The nest won: the factory gets an hour of care before the next try, instead of one lost kit after another.
        sweeping = [];
        lastSweep = p.tick + 15 * 3600;
      }
      await recover().catch((e: Error) => { if (!(e instanceof Died) && !passing(e)) { throw e; } });
    } else if (passing(error)) {
      console.log(clock(p.tick), "  ", (error as Error).message.slice(0, 220));
      if (++faults > 5) {
        throw error;
      }
      // A death while it waits is met by the next step.
      await p.wait(5).catch((e: Error) => { if (!(e instanceof Died) && !passing(e)) { throw e; } });
    } else {
      throw error;
    }
  }
}
const s = await p.check().catch(() => undefined);
console.log(clock(s?.tick ?? p.tick), finished ? "finished" : "time up", JSON.stringify(s?.inventory));
p.end();
