import { Factory } from "./factory.ts";
import { clock, Player } from "./player.ts";
import { stages } from "./stages.ts";

/**
 * Plays on: tours the factory, builds the first stage that is not whole, keeps ammunition, researches.
 * node play/main.ts <real seconds> <technologies wanted, comma separated> ['{"extra": 1}']
 */
const [seconds, wanted, extra] = process.argv.slice(2) as [string, string, string | undefined];
const p = new Player();
await p.begin(60, 240);
const f = new Factory(p);
f.wanted = wanted.split(",").filter((w) => w !== "");
f.extra = JSON.parse(extra ?? "{}") as Record<string, number>;
const until = Date.now() + Number(seconds) * 1000;
let told = "";
let lastLine = 0;
while (Date.now() < until) {
  const { short } = await f.tour();
  const done = await f.researched();
  await f.look();
  const stage = stages.find((s) => (s.after === undefined || done.has(s.after)) && p.missing(s.plan).length > 0);
  let lacking: Record<string, number> = {};
  // Nothing is built while a turret stands without ammunition, or none is at hand for the next.
  const empty = short["firearm-magazine"] ?? 0;
  if ((await p.have("firearm-magazine")) < 60 || empty > 0) {
    const mags = { "firearm-magazine": 100 + empty };
    lacking = await f.fetch(f.bill(mags, await p.inventory(), new Set()));
    if (Object.keys(lacking).length === 0) {
      await p.craft(mags);
      continue;
    }
  } else if (stage !== undefined) {
    lacking = await f.buildSome(stage.plan);
    if (Object.keys(lacking).length === 0) {
      console.log(`${clock(f.tick)} built ${stage.name}`);
      continue;
    }
  }
  const line = `${stage?.name ?? "all built"} lacking ${JSON.stringify(lacking)}`;
  if (line !== told && f.tick - lastLine > 7200 || f.tick - lastLine > 36000) {
    const { current, progress } = await f.study(done);
    console.log(`${clock(f.tick)} ${line} | ${current ?? "no research"} ${progress.toFixed(2)} | short ${JSON.stringify(short)}`);
    told = line;
    lastLine = f.tick;
  }
  await p.wait(45);
  await f.look();
}
const s = await p.op<{ inventory: unknown; evolution: number; deaths: number }>("state");
console.log(clock(f.tick), `deaths ${s.deaths} evolution ${s.evolution.toFixed(3)}`, JSON.stringify(s.inventory));
p.end();
