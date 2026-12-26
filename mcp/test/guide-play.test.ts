import assert from "node:assert/strict";
import { cpSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, it } from "node:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { connectOwnGame, tool } from "./game.ts";
import { plain } from "./guide-game.ts";

type Task = { key: string; kind: string; title: unknown; needs?: [string, number][]; at?: { x: number; y: number } };

let client: Client;
const call = (name: string, args: Record<string, unknown> = {}) => tool(client, name, args);
const lua = (code: string) => call("lua", { code });

/** A copy of a person's save, 23 minutes old: ore, furnaces and steam power stand, nothing is researched and no lab is built. */
before(async () => {
  const game = await connectOwnGame("guide-play");
  client = game.client;
  mkdirSync(join(game.data, "mods"), { recursive: true });
  mkdirSync(join(game.data, "saves"), { recursive: true });
  // The game turns on a mod it finds in its folder, so the guide runs beside Live Link.
  cpSync(resolve(import.meta.dirname, "..", "..", "mods", "guide"), join(game.data, "mods", "guide"), { recursive: true });
  cpSync(resolve(process.env.FACTORIO_TEST_SAVE!), join(game.data, "saves", "followed.zip"));
  await call("start_game", { save: "followed", window: false });
});

after(async () => {
  try {
    await call("stop_game", { discard: true });
  } finally {
    await client.close();
  }
});

/** What the guide has on its panel once it has settled. */
async function panel(): Promise<Task[]> {
  await call("wait", { seconds: 25, speed: 100, stop_when_attacked: false });
  return Object.values(await lua('return helpers.table_to_json(remote.call("guide", "tasks"))'));
}

const carried = async (item: string): Promise<number> => lua(`return storage.own.get_item_count("${item}")`);

/** The building of a name at a place, as a handle. */
const standing = (name: string, at: { x: number; y: number }) => lua(`return game.surfaces.nauvis.find_entities_filtered{ name = "${name}", position = { ${at.x}, ${at.y} }, radius = 1 }[1]`);

async function carry(item: string, count: number): Promise<void> {
  const short = count - (await carried(item));
  if (short > 0) {
    await call("craft", { recipe: item, count: short });
    await call("wait", { seconds: 600, speed: 100, until: { crafted: true } });
  }
  assert.ok((await carried(item)) >= count, `the character could not get ${count} ${item}`);
}

/** Builds machines in a row on free ground by the engines, each on the power line, and gives them back. */
async function stand(item: string, count: number): Promise<{ x: number; y: number }[]> {
  const spots: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i++) {
    const spot = await lua(`local s, own = game.surfaces.nauvis, storage.own
      local pole for _, one in pairs(s.find_entities_filtered{ type = "electric-pole", force = "player" }) do
        if pole == nil or (one.position.x + 12) ^ 2 + (one.position.y + 62) ^ 2 < (pole.position.x + 12) ^ 2 + (pole.position.y + 62) ^ 2 then pole = one end end
      local from = pole and pole.position or { x = -12, y = -61 }
      return s.find_non_colliding_position("${item}", from, 60, 1, true)`);
    await call("walk_to", { position: spot, radius: 6 });
    await call("build", { item, position: spot });
    const near = await lua(`local one = game.surfaces.nauvis.find_entities_filtered{ type = "generator", force = "player" }[1] return one.position`);
    await call("lay", { item: "small-electric-pole", from: near, to: spot });
    spots.push(spot);
  }
  return spots;
}

it("brings the next step, again and again, when a player does what it says", async (t) => {
  const followed: string[] = [];
  let labs: { x: number; y: number }[] = [];
  let packs: { x: number; y: number }[] = [];
  const machines: Record<string, { x: number; y: number }[]> = {};
  for (let turn = 0; turn < 14 && !followed.includes("set up red science"); turn++) {
    const tasks = await panel();
    t.diagnostic(tasks.map((task, i) => `${i + 1}. ${plain(task.title)}`).join("  "));
    const now = tasks[0];
    assert.ok(now, "the guide has nothing to say");
    const [what, thing] = now.key.split(":") as [string, string];
    if (what === "research") {
      await call("research", { action: "add", technology: thing });
      followed.push(`research ${thing}`);
    } else if (now.key === "setup:lab") {
      const count = now.needs![0]![1];
      await carry("lab", count);
      labs = await stand("lab", count);
      followed.push("build labs");
    } else if (what === "craft" && thing.endsWith("science-pack")) {
      const count = Math.ceil(Number(/Craft (\d+)/.exec(plain(now.title))![1]) / labs.length);
      await carry(thing, count * labs.length);
      for (const lab of labs) {
        await call("walk_to", { position: lab, radius: 5 });
        await call("put", { entity: await standing("lab", lab), items: { [thing]: count } });
      }
      followed.push(`craft ${thing}`);
    } else if (what === "fuel") {
      const cold: { x: number; y: number }[] = Object.values(await lua(`local out = {} for _, one in pairs(game.surfaces.nauvis.find_entities_filtered{ name = "${thing}", force = "player" }) do
        if one.status == defines.entity_status.no_fuel then out[#out + 1] = one.position end end return out`));
      if ((await carried("coal")) < cold.length * 25) {
        await call("gather", { item: "coal", count: cold.length * 25 });
      }
      for (const at of cold) {
        await call("walk_to", { position: at, radius: 6 });
        await call("put", { entity: await standing(thing, at), items: { coal: 25 } });
      }
      followed.push(`fuel ${thing}`);
    } else if (what === "setup" && now.needs?.[0]?.[0].startsWith("assembling-machine")) {
      const [machine, count] = now.needs[0];
      await carry(machine, count);
      packs = await stand(machine, count);
      machines[thing] = packs;
      for (const at of packs) {
        const entity = await standing(machine, at);
        await call("configure", { entity, settings: { recipe: thing } });
      }
      followed.push(thing === "automation-science-pack" ? "set up red science" : `set up ${thing}`);
    } else {
      assert.fail(`the guide says "${plain(now.title)}" (${now.key}), which this test does not know how to follow; so far: ${followed.join(", ")}`);
    }
    await call("wait", { seconds: 60, speed: 100, stop_when_attacked: false });
  }
  assert.deepEqual(followed.slice(0, 2), ["research automation", "build labs"]);
  assert.equal(await lua('return game.forces.player.technologies["automation"].researched'), true);
  assert.equal(followed.at(-1), "set up red science", followed.join(", "));
});
