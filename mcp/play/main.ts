import { GameError } from "../src/link.ts";
import { Factory } from "./factory.ts";
import { clock, Player } from "./player.ts";
import { stages } from "./stages.ts";

/**
 * Plays on: tours the factory, builds the first stage that is not whole, keeps ammunition, researches.
 * node play/main.ts <real seconds> <technologies wanted, comma separated> ['{"extra": 1}'] ['power|four labs']
 * The last limits it to those stages: few machines, little pollution, few attacks.
 */
const [seconds, wanted, extra, names] = process.argv.slice(2) as [string, string, string | undefined, string | undefined];
const chosen = names === undefined ? stages : stages.filter((s) => names.split("|").includes(s.name));
const p = new Player();
await p.begin(60, 240);
const f = new Factory(p);
f.wanted = wanted.split(",").filter((w) => w !== "");
f.extra = JSON.parse(extra ?? "{}") as Record<string, number>;
const until = Date.now() + Number(seconds) * 1000;
let told = "";
let lastLine = 0;
let stuckSince = 0;
let stuckOn = "";
let finished = false;
async function step(): Promise<void> {
  const { short } = await f.tour();
  const done = await f.researched();
  await f.look();
  const stage = chosen.find((s) => (s.after === undefined || done.has(s.after)) && p.missing(s.plan).length > 0);
  let lacking: Record<string, number> = {};
  const study = await f.study(done);
  if (study.left.length === 0 && stage === undefined) {
    finished = true;
    return;
  }
  // Until machines make them, red and green science are made by hand, before anything more is built.
  const all = [...p.standing.values()];
  const byHand: Record<string, number> = {};
  if (study.left.length > 0 && all.some((e) => e.name === "lab")) {
    for (const pack of ["automation-science-pack", "logistic-science-pack"]) {
      if ((short[pack] ?? 0) > 0 && !all.some((e) => e.recipe === pack)) {
        byHand[pack] = 20;
      }
    }
  }
  // Nothing is built while a turret stands without ammunition, or none is at hand for the next.
  const empty = short["firearm-magazine"] ?? 0;
  if ((await p.have("firearm-magazine")) < 60 || empty > 0) {
    // As many as the iron at hand gives, a few being worth more than none.
    const held = await p.have("firearm-magazine");
    for (const more of [140, 60, 25, 10]) {
      const mags = { "firearm-magazine": held + more };
      // Those loaded in the gun count as held but are not in the bag: only the new ones are billed.
      lacking = await f.fetch(f.bill({ "firearm-magazine": more }, { ...(await p.inventory()), "firearm-magazine": 0 }, new Set()));
      if (Object.keys(lacking).length === 0) {
        await p.craft(mags);
        return;
      }
    }
  } else if (Object.keys(byHand).length > 0 && Object.keys(await f.fetch(f.bill(byHand, await p.inventory(), new Set()))).length === 0) {
    await p.craft(byHand);
    return;
  } else if (stage !== undefined) {
    // What is brought for a stage that lacks something is not handed to the machines on the next tour.
    f.keep = {};
    lacking = await f.buildSome(stage.plan);
    if (Object.keys(lacking).length > 0) {
      f.keep = { "iron-plate": 200, "copper-plate": 100 };
    }
    if (Object.keys(lacking).length === 0) {
      console.log(`${clock(f.tick)} built ${stage.name}`);
      return;
    }
  }
  // Fires without coal are lit by hand: nothing else brings the first coal to the drills that dig it.
  if ((short.coal ?? 0) > 20 && (await p.have("coal")) < 20) {
    await p.go({ x: -20, y: 52 }, 4);
    await p.gather("coal", 150, 12);
    return;
  }
  const now = `${stage?.name} ${JSON.stringify(lacking)} ${study.current} ${study.progress.toFixed(1)}`;
  if (now !== stuckOn) {
    stuckOn = now;
    stuckSince = f.tick;
  } else if (f.tick - stuckSince > 15 * 3600 && Object.keys(lacking).length > 0) {
    throw new Error(`nothing has changed for fifteen minutes of the game: ${now}, short ${JSON.stringify(short)}`);
  }
  const line = `${stage?.name ?? "all built"} lacking ${JSON.stringify(lacking)}`;
  if (line !== told && f.tick - lastLine > 7200 || f.tick - lastLine > 36000) {
    const { current, progress } = study;
    console.log(`${clock(f.tick)} ${line} | ${current ?? "no research"} ${progress.toFixed(2)} | short ${JSON.stringify(short)}`);
    told = line;
    lastLine = f.tick;
  }
  await p.wait(45);
  await f.look();
}
while (Date.now() < until && !finished) {
  try {
    await step();
  } catch (error) {
    // What biters destroyed since the last look is not there to be walked to or filled; the next tour goes by what stands.
    if (!(error instanceof GameError) || !/is gone|was invalid/.test(error.message)) {
      throw error;
    }
    console.log(clock(f.tick), "something went while the character was on its way to it");
  }
}
const s = await p.op<{ inventory: unknown; evolution: number; deaths: number }>("state");
console.log(clock(f.tick), `deaths ${s.deaths} evolution ${s.evolution.toFixed(3)}`, JSON.stringify(s.inventory));
p.end();
