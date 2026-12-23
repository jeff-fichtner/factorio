import { Factory } from "./factory.ts";
import { at, clock, Died, far, Player, type Entity, type Items, type Plan, type Point } from "./player.ts";

/**
 * Iron from the patch 620 tiles north-east, for when the home patch is dug out: node play/outpost.ts pack|walk|raise|serve|back.
 * One boiler by the lake, drills that feed furnaces, chests between two columns of them, and what the character carries.
 */
const N = 0, E = 4, S = 8, W = 12;
const pole = (x: number, y: number): Plan => ({ name: "medium-electric-pole", x, y });

const power: Plan[] = [
  { name: "offshore-pump", x: 519.5, y: -398.5, direction: E }, ...[512.5, 513.5, 514.5, 515.5, 516.5, 517.5, 518.5].map((x): Plan => ({ name: "pipe", x, y: -398.5 })),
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
/** Between the drills and the nest to their west. */
const guard: Plan[] = [[476, -428], [476, -432], [476, -424], [480, -436], [484, -436], [476, -420], [488, -436], [476, -416]].map(([x, y]) => ({ name: "gun-turret", x: x!, y: y! }));
const ROWS = 8;
export const outpost: Plan[] = [...power, ...Array.from({ length: ROWS }, (_, n) => row(n)).flat()];

/** The way round the nests between home and the ore, along the ground the scouting walk went. */
const WAY: Point[] = [{ x: 100, y: -5 }, { x: 240, y: 20 }, { x: 450, y: -20 }, { x: 540, y: -60 }, { x: 512, y: -208 }, { x: 489, y: -283 }, { x: 500, y: -385 }];
const here = (e: Point) => e.x > 440 && e.y < -340;

const p = new Player();
const f = new Factory(p);

/** What stands idle at home, taken up for the new place, and what the stores give. */
async function pack(): Promise<void> {
  await f.look();
  const want: Items = { "electric-mining-drill": 16, "offshore-pump": 1, inserter: 16, "iron-chest": 9, "medium-electric-pole": 11, "gun-turret": 8 };
  for (const [name, n] of Object.entries(want)) {
    const idle = [...p.standing.values()].filter((e) => e.name === name && !here(e) && (name !== "iron-chest" || Object.keys(e.holds ?? {}).length === 0));
    for (const e of idle.sort((a, b) => far(a, p.position) - far(b, p.position))) {
      if ((await p.have(name)) >= n) {
        break;
      }
      await p.take(e);
      await p.mineEntity(e);
    }
  }
  const lacking = await f.fetch({ coal: 1200, "steel-plate": 120, "stone-brick": 170, stone: 20, "copper-plate": 200, "electronic-circuit": 60, pipe: 30, "firearm-magazine": 100, "burner-inserter": 1 });
  console.log(clock(f.tick), "packed, lacking", JSON.stringify(lacking), "| bag", JSON.stringify(await p.inventory()));
}

async function walk(way: Point[]): Promise<void> {
  for (const point of way) {
    await p.go(point, 14, false);
  }
  console.log(clock((await p.check()).tick), "at", at(p.position));
}

const standing = (name: string) => [...p.standing.values()].filter((e) => e.name === name && here(e));

/** Empties the chests into the bag, as far as it holds, and fills the fires. */
async function serve(): Promise<void> {
  await p.survey();
  for (const e of standing("iron-chest").filter((e) => e.x === 490.5 && (e.holds?.["iron-plate"] ?? 0) > 0)) {
    await p.take(e);
  }
  const feed = async (e: Entity, count: number, slot?: string) => {
    const lacks = count - (e.holds?.coal ?? 0);
    if (lacks > count / 2 && (await p.have("coal")) >= lacks) {
      await p.put(e, { coal: lacks }, slot);
    }
  };
  for (const e of standing("iron-chest").filter((e) => e.x === 510.5)) {
    await feed(e, 500);
  }
  for (const e of standing("steel-furnace")) {
    await feed(e, 20, "fuel");
  }
  for (const e of standing("gun-turret")) {
    if ((e.holds?.["firearm-magazine"] ?? 0) < 5 && (await p.have("firearm-magazine")) >= 10) {
      await p.put(e, { "firearm-magazine": 10 });
    }
  }
}

/** Digs ore and smelts it in furnaces that stand here: the first plates. */
async function byHand(count: number): Promise<void> {
  const furnaces = (await p.survey()).filter((e) => e.name === "steel-furnace" && here(e)).slice(0, 4);
  await p.gather("iron-ore", count, 60);
  for (const e of furnaces) {
    await p.put(e, { "iron-ore": Math.floor(count / furnaces.length) });
    await p.put(e, { coal: 3 }, "fuel");
  }
  await p.wait(count / furnaces.length / 0.625 + 3);
  for (const e of furnaces) {
    await p.take(e);
  }
}

/** Builds what is missing, part after part, from the bag, from what the drills here have given, and from ore dug by hand while none works. */
async function raise(): Promise<void> {
  await p.survey();
  for (const e of [...row(0), ...row(1)].filter((e) => e.name === "steel-furnace")) {
    if (p.missing([e]).length > 0) {
      await p.craft({ "steel-furnace": 1 });
      await p.build(e);
    }
  }
  for (const e of p.missing(guard)) {
    if ((await p.have("gun-turret")) > 0 && (await p.have("firearm-magazine")) >= 10) {
      await p.build(e, { "firearm-magazine": 10 });
    }
  }
  for (const e of p.missing(outpost)) {
    for (let tries = 0; (await p.have(e.name)) === 0; tries++) {
      try {
        await p.craft({ [e.name]: 1 });
      } catch (error) {
        if (!/not enough to make more|cannot|lack|ingredient/.test((error as Error).message) || tries > 12) {
          throw error;
        }
        await serve();
        if ((await p.have("iron-plate")) < 30) {
          const works = standing("electric-mining-drill").some((d) => d.status === "working");
          await (works ? p.wait(40) : byHand(100));
        }
      }
    }
    await p.build(e, e.name === "burner-inserter" ? { coal: 2 } : undefined);
    if (e.name === "burner-inserter") {
      await serve();
    }
    console.log(clock((await p.check()).tick), "built", e.name, at(e));
  }
  await serve();
}

try {
  await p.begin(20, 100000);
  for (const what of process.argv.slice(2)) {
    await ({ pack, raise, serve, walk: () => walk(WAY), back: () => walk([...WAY].reverse()) } as Record<string, () => Promise<void>>)[what]!();
  }
  const s = await p.check();
  console.log(clock(s.tick), "done", JSON.stringify(s.inventory));
} catch (error) {
  console.log(error instanceof Died ? "died" : "failed", (error as Error).message);
  process.exitCode = 1;
}
p.end();
