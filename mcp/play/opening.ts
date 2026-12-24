import { tour } from "./burners.ts";
import { near } from "./factory.ts";
import { at, clock, Player, type Plan } from "./player.ts";

const say = async (p: Player, what: string) => { const s = await p.check(); console.log(clock(s.tick), what, JSON.stringify(s.inventory)); };

const smelter = (x: number, y: number, up: boolean): Plan[] => [
  { name: "burner-mining-drill", x, y, direction: up ? 0 : 8 }, { name: "stone-furnace", x, y: up ? y - 2 : y + 2 },
];
const order: Plan[][] = [
  smelter(20, 48, true), smelter(22, 48, true), smelter(24, 48, true),
  [{ name: "iron-chest", x: -20.5, y: 46.5 }, { name: "burner-mining-drill", x: -22, y: 47, direction: 4 }],
  smelter(28, 44, true), smelter(4, 57, true),
  [{ name: "iron-chest", x: -20.5, y: 43.5 }, { name: "burner-mining-drill", x: -22, y: 44, direction: 4 }],
  smelter(30, 44, true), smelter(6, 57, true), smelter(18, 44, true), smelter(8, 57, true),
];


const COST: Record<string, { "iron-plate": number; stone: number }> = {
  "burner-mining-drill": { "iron-plate": 9, stone: 5 }, "stone-furnace": { "iron-plate": 0, stone: 5 }, "iron-chest": { "iron-plate": 8, stone: 0 },
};
/** Burner drills feeding furnaces, grown from their own plates; coal into chests. Goes on until all of it stands. */
export async function burners(p: Player): Promise<void> {
  for (const unit of order) {
    const todo = p.missing(unit);
    // Electric drills on the coal make the hand-fed ones there needless.
    if (todo.length === 0 || (unit[0]!.name === "iron-chest" && p.standing.has("-14.5,41.5"))) {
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
        const chest = p.standing.get("-43.5,-16.5");
        const drawn = chest === undefined ? {} : await p.take(chest);
        if ((drawn.stone ?? 0) < stone) {
          await p.gather("stone", 60);
        }
      }
      if ((held["iron-plate"] ?? 0) >= iron) {
        break;
      }
      // What a razed base left in its chests comes before what the burners make.
      for (const chest of [...p.standing.values()].filter((e) => e.name === "iron-chest" && near(e) && (e.holds?.["iron-plate"] ?? 0) > 0)) {
        if ((await p.have("iron-plate")) < iron) {
          await p.take(chest, { "iron-plate": Math.min(200, chest.holds!["iron-plate"]!) });
        }
      }
      if ((await p.have("iron-plate")) >= iron) {
        break;
      }
      await tour(p);
      if ((await p.have("iron-plate")) < iron) {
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
