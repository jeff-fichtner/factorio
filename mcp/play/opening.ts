import { tour } from "./burners.ts";
import { at, clock, Player, type Plan } from "./player.ts";

const say = async (p: Player, what: string) => { const s = await p.check(); console.log(clock(s.tick), what, JSON.stringify(s.inventory)); };

const COST: Record<string, { "iron-plate": number; stone: number }> = {
  "burner-mining-drill": { "iron-plate": 9, stone: 5 }, "stone-furnace": { "iron-plate": 0, stone: 5 }, "iron-chest": { "iron-plate": 8, stone: 0 },
};
/** Plates with neither a drill nor a furnace to begin from: a furnace of stone, and ore dug by hand. Answers once it holds that many. */
async function byHand(p: Player, unit: Plan[], plates: number): Promise<void> {
  const place = unit.find((e) => e.name === "stone-furnace")!;
  if ((await p.have("stone-furnace")) === 0) {
    await p.gather("stone", Math.max(0, 5 - (await p.have("stone"))));
    await p.craft({ "stone-furnace": 1 });
  }
  const furnace = p.standing.get(at(place)) ?? await p.build(place);
  if (furnace === undefined) {
    throw new Error(`no furnace can stand at ${at(place)}`);
  }
  await p.gather("coal", Math.max(0, 5 - (await p.have("coal"))));
  await p.put(furnace, { coal: 5 }, "fuel");
  await p.go(place, 8);
  await p.gather("iron-ore", plates);
  await p.put(furnace, { "iron-ore": plates });
  await p.wait(plates * 3.2 + 2);
  await p.take(furnace);
}

/** The units that always go up, and the plates in hand that make more of them needless: they pay for the first boiler with its engines, pump and pipes. */
const LEAST = 8, ENOUGH = { "iron-plate": 320, "copper-plate": 60 };

/** Burner drills feeding furnaces, grown from their own plates; coal into chests. Goes on until all of it stands or there are plates enough for power. */
export async function burners(p: Player, order: Plan[][]): Promise<void> {
  for (const [i, unit] of order.entries()) {
    const has = await p.inventory();
    if (i >= LEAST && Object.entries(ENOUGH).every(([plate, n]) => (has[plate] ?? 0) >= n)) {
      return;
    }
    const todo = p.missing(unit);
    // Electric drills on the coal make the hand-fed ones there needless.
    if (todo.length === 0 || (unit[0]!.name === "iron-chest" && [...p.standing.values()].some((e) => e.name === "iron-chest" && p.home(e) && (e.holds?.coal ?? 0) > 200))) {
      continue;
    }
    for (let tries = 0; ; tries++) {
      if (tries > 60) {
        throw new Error(`the burners do not make enough for ${todo.map((e) => e.name).join(" and ")}`);
      }
      const held = await p.inventory();
      let iron = 0;
      let stone = 0;
      const spare = { ...held };
      for (const e of todo) {
        if ((spare[e.name] ?? 0) > 0) {
          spare[e.name]!--;
        } else {
          iron += COST[e.name]!["iron-plate"];
          stone += COST[e.name]!.stone;
        }
      }
      if ((held.stone ?? 0) < stone) {
        const chest = [...p.standing.values()].find((e) => e.name === "iron-chest" && p.home(e) && (e.holds?.stone ?? 0) > 0);
        const drawn = chest === undefined ? {} : await p.take(chest);
        if ((drawn.stone ?? 0) < stone) {
          await p.gather("stone", 60);
        }
      }
      if ((held["iron-plate"] ?? 0) >= iron) {
        break;
      }
      // What a razed base left in its chests comes before what the burners make.
      for (const chest of [...p.standing.values()].filter((e) => e.name === "iron-chest" && p.home(e) && (e.holds?.["iron-plate"] ?? 0) > 0)) {
        if ((await p.have("iron-plate")) < iron) {
          await p.take(chest, { "iron-plate": Math.min(200, chest.holds!["iron-plate"]!) });
        }
      }
      if ((await p.have("iron-plate")) >= iron) {
        break;
      }
      await tour(p);
      if (tries > 2 && (await p.have("iron-plate")) < iron && ![...p.standing.values()].some((e) => e.name.endsWith("mining-drill") && p.home(e))) {
        // Nothing digs any more and nothing lies about: a razed factory begins again with bare hands.
        await byHand(p, order[0]!, iron);
      } else if ((await p.have("iron-plate")) < iron) {
        await p.wait(20);
      }
    }
    const want: Record<string, number> = {};
    for (const e of todo) {
      want[e.name] = (want[e.name] ?? 0) + 1;
    }
    await p.craft(want);
    if ((await p.have("coal")) < 20) {
      await p.gather("coal", 40);
    }
    for (const e of todo) {
      const built = await p.build(e, e.name === "iron-chest" ? undefined : { coal: 5 });
      if (built !== undefined) {
        console.log(`  ${built.name} ${at(built)}`);
      }
    }
    await tour(p);
    await say(p, `${todo.map((e) => e.name).join("+")}`);
  }
}
