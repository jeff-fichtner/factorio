import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GameError } from "../src/link.ts";
import { clearNest } from "./clear.ts";
import { comeHome, stands, trip } from "./outpost.ts";
import { Factory, waitsFor } from "./factory.ts";
import { apart, Ground } from "./ground.ts";
import { burners } from "./opening.ts";
import { bestFields, firstThatFits, nestsRound, oilFields, scout, wideGround } from "./scout.ts";
import { addWells, isHome, planOutpost, planSite, type Outpost, type Site } from "./site.ts";
import { Library } from "../src/library.ts";
import { add, at, clock, Died, far, Full, Player, type Entity, type Items, type Point } from "./player.ts";
import { research, type Stage } from "./stages.ts";

/**
 * Plays the game on from wherever it stands: node play/play.ts <real seconds> [<name of the last stage to build>]
 * Where everything stands is worked out from the map when a game is first played, and kept beside its saves.
 * Every step checks that the character lives, fills turrets and fires first, then does the first stage that is not whole.
 */
const [seconds, last] = process.argv.slice(2) as [string, string | undefined];
/** The game ends at this hour, rocket or not. */
const LAST_HOUR = 48;
/** With nothing new for this long, in ticks, the script stops and says what it waits for. */
const PATIENCE = 20 * 3600;
const HOUR = 216_000;
/** Times the normal speed between waits: as fast as the requests that build and haul keep up with. */
const SPEED = 60;
/** How far off the factory nests are cleared: what they send comes from no further, and what they settle reaches the factory from there. */
const WATCHED = 170;
/** How near to the wells or an outpost a nest is too near to work there. */
const TOO_NEAR = 60;
/** A nest this near to the factory stands at its guns. */
const AT_THE_WALL = 50;
/** Hours of the game: when the search for the next iron begins, and when digging there may begin. */
const SEARCH = 3, DIG = 7;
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
/** The name this game keeps in its saves: two games on one map, or in one folder, are told apart by it. */
const { game: GAME } = await p.op<{ game: string }>("situation", { new_game_name: Library.newId() });
const SITE = join(p.data, `site-${GAME}.json`);
interface Kept extends Site { /** How far out the character has walked round to look. */ scouted: number }
const site: Kept = existsSync(SITE) ? JSON.parse(readFileSync(SITE, "utf8")) as Kept : await newSite();
p.home = (e) => isHome(site, e);
const f = new Factory(p, site);
if (last !== undefined && !site.stages.some((s) => s.name === last)) {
  throw new Error(`no stage named ${last}; there are: ${site.stages.map((s) => s.name).join(", ")}`);
}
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

/** The factory planned on the ground the character knows when the game begins. */
async function newSite(): Promise<Kept> {
  const { x, y } = p.position;
  const START = 224;
  const ground = await Ground.read(p, { left: Math.floor(x) - START, top: Math.floor(y) - START, right: Math.floor(x) + START, bottom: Math.floor(y) + START });
  const planned = { ...planSite(ground, { spawn: p.position, nests: await nestsRound(p, p.position, 400) }), scouted: 0 };
  console.log(clock(p.tick), "the site", JSON.stringify(planned.home), planned.posts.length, "posts", planned.lacks.length > 0 ? `| ${planned.lacks.join("; ")}` : "");
  keepSite(planned);
  return planned;
}

function keepSite(planned: Kept): void {
  writeFileSync(SITE, JSON.stringify(planned));
  copyFileSync(SITE, join(SAFE, `site-${GAME}.json`));
}

/** When the map is looked over again for oil and iron, in ticks. */
let nextLook = 0;

/** Finds the wells and the next iron as the map grows, and walks out to look where it does not show them. */
async function explore(done: Set<string>): Promise<void> {
  const seeksOil = site.wells === undefined && site.crude !== undefined, seeksIron = site.outpost === undefined && p.tick > SEARCH * HOUR;
  if ((!seeksOil && !seeksIron) || p.tick < nextLook) {
    return;
  }
  nextLook = p.tick + 15 * 3600;
  const search = async () => {
    const ground = await wideGround(p, site);
    const known = await nestsRound(p, site.middle, 900);
    const oil = seeksOil ? firstThatFits(bestFields(oilFields(ground), site.middle, known, 6), (field) => addWells(site, ground, field)) : undefined;
    if (oil !== undefined) {
      say(`oil: ${oil.tiles} wells ${Math.round(far(oil.middle, site.middle))} tiles off, at ${Math.round(oil.middle.x)},${Math.round(oil.middle.y)}`);
      refresh();
    }
    const iron = seeksIron ? firstThatFits(bestFields(ground.patches("i").filter((e) => e.tiles > 300 && apart(site.home, e.middle) > 40), site.middle, known, 600), (field) => {
      site.outpost = planOutpost(site, ground, field, "iron", known);
    }) : undefined;
    if (iron !== undefined) {
      say(`the next iron: ${iron.tiles} tiles of it ${Math.round(far(iron.middle, site.middle))} tiles off, at ${Math.round(iron.middle.x)},${Math.round(iron.middle.y)}`);
    }
  };
  await search();
  // On foot before there are biters worth fearing; again, and further, when the oil is wanted and no radar has shown any.
  const radius = site.scouted === 0 ? 330 : done.has("oil-gathering") && seeksOil && site.scouted < 600 ? site.scouted + 130 : undefined;
  if (seeksOil && site.wells === undefined && radius !== undefined) {
    site.scouted = radius;
    keepSite(site);
    await scout(p, site, radius);
    await search();
  }
  keepSite(site);
}

const say = (what: string) => console.log(clock(p.tick), what);

/** Faults the next step can get over: what biters destroyed since the last look is not there to be walked to or filled. */
const passing = (error: unknown) => error instanceof GameError || error instanceof Full || /could not walk|no way off|no way over|not enough to make more|nothing else gives|no answer from the game/.test((error as Error).message);

/** Where the character died, by the bags it left. */
const deaths: Point[] = [];

/** After a death: up again, to the bag if nothing stands near it, and the gun back in hand. */
async function recover(): Promise<void> {
  await p.begin(SPEED, 100_000);
  const { entities } = await p.op<{ entities: Record<string, Entity & { position: Point }> }>("find", { near: p.position, radius: 1200, type: "character-corpse", limit: 100 });
  const bags = Object.values(entities).sort((a, b) => far(a.position, p.position) - far(b.position, p.position));
  for (const { position } of bags.filter((bag) => !deaths.some((d) => at(d) === at(bag.position)))) {
    console.log(`  died at ${Math.round(position.x)},${Math.round(position.y)}`);
    deaths.push(position);
  }
  console.log(`  up again, ${bags.length} bags`);
  const late = (await f.researched()).has("chemical-science-pack");
  for (const bag of bags) {
    // Medium biters roam between the nests by then, and the walk costs more than a bag holds.
    if (late && !p.home(bag.position)) {
      continue;
    }
    if (deaths.filter((d) => far(d, bag.position) < 60).length > 1) {
      console.log(`  a bag at ${Math.round(bag.position.x)},${Math.round(bag.position.y)} is left: that place has killed twice`);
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

/** Nests to be cleared: those too near to the factory, and those where the character works further off, the nearest first. */
async function nests(within = WATCHED): Promise<Point[]> {
  const all = await nestsRound(p, site.middle, 900);
  return all.filter((n) => apart(site.home, n) < within || (within === WATCHED && inFields(n)));
}
const inFields = (n: Point) => atTheOil(n) || (site.outpost !== undefined && p.tick > DIG * HOUR && onTheWay(site.outpost, n));
/** How near to a pole or a pipe a nest falls on whoever builds or mends it. */
const BESIDE_A_LINE = 45;
/** Whether a nest stands where a trip leads: at the outpost or at a pole on the way there. */
const onTheWay = (o: Outpost, n: Point) => apart(o.box, n) < TOO_NEAR || o.line.some((e) => far(e, n) < BESIDE_A_LINE);
/** Whether a nest stands at the wells or beside their pipes and poles. */
const atTheOil = (n: Point) => site.wells !== undefined && (apart(site.wells, n) < TOO_NEAR || site.stages.find((s) => s.name === "wells")!.plan!.some((e) => far(e, n) < BESIDE_A_LINE));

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
    changed = p.tick;
  }
  f.keep = {};
  return {};
}

p.rows = new Map(site.rows);
/** The nests known round the factory as of this step. */
let known: Point[] = [];
/** Nests that settle once the factory has grown past a stage are for the sweeps. */
const isDone = (s: Stage): boolean => s.plan !== undefined ? p.missing(s.plan).length === 0
  : known.every((n) => apart(site.home, n) >= s.reach!) || site.stages.slice(site.stages.indexOf(s) + 1, site.stages.indexOf(s) + 6).some((later) => later.plan !== undefined && isDone(later));
/** What the stage in hand lacks and machines make, so that they make it. */
let ordered: Items = {};
let needs = waitsFor(site.stages);
/** After stages were added. */
function refresh(): void {
  needs = waitsFor(site.stages);
}
const isOpen = (s: Stage, done: Set<string>) => [...needs.get(s)!].every((t) => done.has(t));
/** Technologies worth their plates whatever is being saved up for: most of what is built waits for them. */
const URGENT = new Set(["gun-turret", "military", "electric-mining-drill", "automation", "logistic-science-pack"]);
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
const emptyTurrets = () => [...p.standing.values()].filter((e) => e.name === "gun-turret" && p.home(e) && Object.values(e.holds ?? {}).reduce((sum, n) => sum + n, 0) < 3).length;

async function step(): Promise<boolean> {
  // A wait or a fight that was cut short leaves the game at another speed.
  await p.speed(SPEED);
  await comeHome(p, site);
  const done = await f.researched();
  // Once machines work on while the character is away.
  if ([...p.standing.values()].some((e) => e.name.startsWith("assembling-machine"))) {
    await explore(done);
  }
  const at = research.findIndex((g) => g.wanted.some((t) => !done.has(t)));
  const group = research.at(at)!;
  f.wanted = group.wanted;
  f.ahead = at === -1 ? [] : research[at + 1]?.wanted ?? [];
  f.later = at === -1 ? [] : research.slice(at + 1).flatMap((g) => g.wanted);
  // Rounds lie ready for the guns and for a nest that settles at the wall.
  const armed = [...p.standing.values()].some((e) => e.recipe === "firearm-magazine");
  f.extra = add(add({ ...ordered }, group.extra ?? {}), armed ? { "firearm-magazine": done.has("chemical-science-pack") ? 500 : 250, ...(done.has("military-2") ? { "piercing-rounds-magazine": 300 } : {}) } : {});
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
  known = await nests();
  const upTo = last === undefined ? site.stages : site.stages.slice(0, site.stages.findIndex((s) => s.name === last) + 1);
  // With hardly a plate left of iron or of copper, what makes it comes before all that takes it, but for the power it runs on.
  const starved = (f.stock(await p.inventory())["iron-plate"] ?? 0) < 400;
  const open = upTo.filter((s) => isOpen(s, done) && !isDone(s));
  const bare = starved ? /^(coal by hand|coal belt|boiler 1)$|^iron \d/ : (f.stock(await p.inventory())["copper-plate"] ?? 0) < 200 ? /^(coal|copper)/ : undefined;
  const stage = open[0]?.name === "power" || bare === undefined ? open[0] : open.find((s) => bare.test(s.name)) ?? open[0];
  const study = await f.study(done);
  if (await launch()) {
    return true;
  }
  if (last !== undefined && upTo.length > 0 && upTo.every(isDone)) {
    return true;
  }
  // The next field is opened while the iron at home still pays for it, and dug from then on when plates run low. Its drills hang on medium poles.
  const { outpost } = site;
  const due = outpost !== undefined && p.tick > DIG * HOUR && done.has("electric-energy-distribution-1") && done.has("advanced-material-processing") && p.tick >= nextTrip
    && ((f.stock(await p.inventory())["iron-plate"] ?? 0) < 8000 || !stands(p, outpost));
  const between = due ? known.filter((n) => onTheWay(outpost, n)) : [];
  if (between.length > 0 && p.tick - lastRaid > 20 * 3600) {
    // No plates come home past a nest, so it goes whatever the stores hold, if they give a kit at all.
    const kit = await sweep(between, SMALL_KIT);
    if (Object.keys(kit).length === 0) {
      lastRaid = p.tick;
      return false;
    }
  }
  if (due && between.length === 0) {
    say("to the outpost for iron");
    f.keep = {};
    // Put off before it begins, so that a trip that ends in a death is not begun again at once.
    nextTrip = p.tick + 30 * 3600;
    const brought = await trip(p, f, site);
    changed = p.tick;
    nextTrip = p.tick + (brought >= 1000 ? 10 : 30) * 3600;
    say(`back with ${brought} plates`);
    return false;
  }
  // What is built next waits for some of it, so it goes on beside the building.
  if (URGENT.has(study.current ?? "")) {
    await scienceByHand(short, 5);
  }
  let lacking: Items = {};
  const empty = emptyTurrets();
  if (empty > 0) {
    // A turret without rounds comes before anything else is built.
    lacking = await rounds(Math.min(100, 10 * empty));
  }
  if (Object.keys(lacking).length === 0 && p.tick - lastSweep > (done.has("physical-projectile-damage-4") ? 45 : 15) * 3600 && done.has("gun-turret") && site.stages.filter((s) => s.reach !== undefined).every((s) => isDone(s))) {
    sweeping = known;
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
    const close = known.filter((n) => apart(site.home, n) < AT_THE_WALL);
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
  } else if (stage?.reach !== undefined) {
    lacking = await sweep(known.filter((n) => apart(site.home, n) < stage.reach!), stage.kit!);
  } else if (stage?.name === "wells" && known.some(atTheOil)) {
    lacking = await sweep(known.filter(atTheOil), KIT);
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
  if (starved && lacking["iron-plate"] !== undefined && ![...p.standing.values()].some((e) => e.name.endsWith("mining-drill") && far(e, site.iron) < 60 && /working|low_power/.test(e.status ?? ""))) {
    await f.ironByHand(150);
    changed = p.tick;
  }
  ordered = Object.fromEntries(Object.entries(lacking).filter(([item]) => !/^(iron|copper)-plate$|^stone|^coal$|^wood$/.test(item)));
  // While something is being saved up for, only plates beyond it go into science.
  if (Object.keys(lacking).length === 0 || URGENT.has(study.current ?? "")) {
    await scienceByHand(short, 10);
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

/** Until machines make them, red and green science are made by hand while the character does other things. */
async function scienceByHand(short: Items, count: number): Promise<void> {
  const all = [...p.standing.values()];
  for (const pack of all.some((e) => e.name === "lab") ? ["automation-science-pack", "logistic-science-pack"] : []) {
    if ((short[pack] ?? 0) > 0 && !all.some((e) => e.recipe === pack) && Object.keys(await f.fetch(f.bill({ [pack]: count }, await p.inventory()))).length === 0) {
      await p.craftOnTheWay(pack, count);
    }
  }
}

let faults = 0;
let finished = false;
while (Date.now() < until && !finished && p.tick < LAST_HOUR * HOUR) {
  try {
    if (![...p.standing.values()].some((e) => p.home(e) && (e.name === "boiler" || e.name === "lab"))) {
      await burners(p, site.opening);
      await f.look();
    }
    finished = await step();
    await keep();
    faults = 0;
  } catch (error) {
    if (error instanceof Died) {
      say("died");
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
