import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { connectServer, startGame, tool, type TestGame } from "./game.ts";

type Point = { x: number; y: number };

let game: TestGame;
let client: Client;
let library: string;

before(async () => {
  game = await startGame("builds");
  ({ client, library } = await connectServer(game));
});

after(async () => {
  await client?.close();
  await game?.stop();
});

const lua = (code: string, depth?: number) => tool(client, "lua", { code, depth });
const seconds = (n: number) => new Promise((r) => setTimeout(r, n * 1000));
const records = () => readFileSync(join(library, "records.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

describe("standard builds", () => {
  it("lists the library's builds with their parameters", async () => {
    const builds = (await tool(client, "builds")) as { name: string; params?: object }[];
    assert.deepEqual(builds.map((b) => b.name), ["burner-coal-pair", "burner-smelter", "steam-power"]);
    const smelter = (await tool(client, "builds", { name: "burner-smelter" })) as { params: Record<string, unknown> };
    assert.deepEqual(Object.keys(smelter.params), ["ore", "fuel", "count"]);
  });

  it("finds where a build fits, with its drills wholly on the ore, and what it costs", async () => {
    const fit = await tool(client, "fit_build", { build: "burner-smelter", params: { ore: "iron-ore", count: 2 } });
    assert.equal(fit.found, true, JSON.stringify(fit));
    assert.equal(fit.entities.length, 4);
    assert.deepEqual(fit.cost, { "burner-mining-drill": 2, "stone-furnace": 2, coal: 20 });
    for (const drill of fit.entities.filter((e: { name: string }) => e.name === "burner-mining-drill")) {
      const p = drill.position as Point;
      const ore = await lua(`return game.surfaces.nauvis.count_entities_filtered{area={{${p.x - 0.99}, ${p.y - 0.99}}, {${p.x + 0.99}, ${p.y + 0.99}}}, name="iron-ore"}`);
      assert.equal(ore, 4, `drill at ${p.x},${p.y}`);
    }
  });

  it("refuses a parameter the build does not have, or a value outside its choices", async () => {
    await assert.rejects(tool(client, "fit_build", { build: "burner-smelter", params: { colour: "red" } }), /has no parameter colour/);
    await assert.rejects(tool(client, "fit_build", { build: "burner-smelter", params: { ore: "uranium-ore" } }), /ore is one of iron-ore, copper-ore, stone/);
  });

  let smelter: string;
  it("places a build at once, fuelled, and it makes plates", async () => {
    const placed = await tool(client, "place_build", { build: "burner-smelter", params: { ore: "iron-ore", count: 2 }, mode: "instant" });
    smelter = placed.record;
    assert.equal(placed.placed.length, 4);
    await seconds(15);
    const status = await tool(client, "build_status", { id: smelter, record: true });
    assert.equal(status.entities, 4);
    assert.equal(status.working, 4, JSON.stringify(status.each));
    assert.ok(status.products_finished >= 2, JSON.stringify(status));
    assert.ok(status.per_minute > 0);
    const outcome = records().find((r) => r.kind === "outcome" && r.id === smelter);
    assert.ok(outcome, "the outcome is recorded");
  });

  it("places steam power on a shore, and water and steam reach the engines", async () => {
    const placed = await tool(client, "place_build", { build: "steam-power", mode: "instant", radius: 200 });
    await seconds(3);
    const status = await tool(client, "build_status", { id: placed.record });
    const [pump, boiler, engine1, engine2] = status.each as { name: string; fluids?: Record<string, number> }[];
    assert.equal(pump!.name, "offshore-pump");
    assert.ok((boiler!.fluids?.water ?? 0) > 0, JSON.stringify(status.each));
    assert.ok((engine1!.fluids?.steam ?? 0) > 0, JSON.stringify(status.each));
    assert.ok((engine2!.fluids?.steam ?? 0) > 0, JSON.stringify(status.each));
  });

  it("places ghosts at no cost", async () => {
    const placed = await tool(client, "place_build", { build: "burner-coal-pair", mode: "ghost", radius: 200 });
    const status = await tool(client, "build_status", { id: placed.record });
    assert.deepEqual(status.each.map((e: { name: string }) => e.name), ["entity-ghost", "entity-ghost"]);
  });

  describe("as the player", () => {
    // Hosted, the save's player is offline and has no character on the map: the build drives one made here.
    let character: { $handle: number };
    before(async () => {
      character = await lua('local p = game.players[1].position return game.surfaces.nauvis.create_entity{name="character", position={p.x, p.y}, force="player"}');
    });

    it("refuses up front when the inventory is short, naming what is missing", async () => {
      const refused = await tool(client, "place_build", { build: "burner-smelter", params: { ore: "copper-ore" }, mode: "player", character }).catch((e: Error) => e);
      assert.ok(refused instanceof Error);
      const short = /short (\{.*\})/.exec(refused.message);
      assert.ok(short, refused.message);
      assert.deepEqual(JSON.parse(short[1]!), { "burner-mining-drill": 1, "stone-furnace": 1, coal: 10 });
    });

    it("walks into reach and builds from the inventory, using up exactly the cost", async () => {
      await lua(`local c = h(${character.$handle}) c.insert{name="burner-mining-drill", count=1} c.insert{name="stone-furnace", count=1} c.insert{name="coal", count=12}`);
      const here = (await lua(`h(${character.$handle}).position`)) as Point;
      const fit = await tool(client, "fit_build", { build: "burner-smelter", params: { ore: "copper-ore" }, near: here, radius: 120 });
      // The character starts out of reach of the build, so it has to walk.
      const start = (await lua(`local c = h(${character.$handle}) local p = c.surface.find_non_colliding_position("character", {${fit.anchor.x} + 25, ${fit.anchor.y}}, 10, 0.5) c.teleport(p) return c.position`)) as Point;
      const placed = await tool(client, "place_build", { build: "burner-smelter", params: { ore: "copper-ore" }, mode: "player", character, anchor: fit.anchor, rotation: fit.rotation });
      assert.equal(placed.placed.length, 2);
      const left = await lua(`local c = h(${character.$handle}) return {c.get_item_count("burner-mining-drill"), c.get_item_count("stone-furnace"), c.get_item_count("coal")}`);
      assert.deepEqual(left, [0, 0, 2]);
      const drill = placed.placed[0].position as Point;
      // The coal put in: what is in its fuel slot, and the one it is burning.
      const fuel = await lua(`local e = game.surfaces.nauvis.find_entity("burner-mining-drill", {${drill.x}, ${drill.y}}) return e.get_fuel_inventory().get_item_count("coal") + (e.burner.currently_burning and 1 or 0)`);
      assert.equal(fuel, 5);
      const now = (await lua(`h(${character.$handle}).position`)) as Point;
      assert.ok(Math.hypot(start.x - drill.x, start.y - drill.y) > 15, "the build started out of reach");
      assert.ok(Math.hypot(now.x - drill.x, now.y - drill.y) < 10, `the character walked into reach: at ${now.x},${now.y}`);
    });
  });

  it("saves a build read from an area of the map, and the same from a blueprint string", async () => {
    const placed = records().find((r) => r.kind === "build" && r.build === "burner-smelter" && r.mode === "instant");
    const xs = placed.entities.map((e: { position: Point }) => e.position.x);
    const ys = placed.entities.map((e: { position: Point }) => e.position.y);
    const area = { left_top: { x: Math.min(...xs) - 1, y: Math.min(...ys) - 1 }, right_bottom: { x: Math.max(...xs) + 1, y: Math.max(...ys) + 1 } };
    const fromArea = await tool(client, "save_build", { name: "captured-smelter", description: "test", area });
    assert.equal(fromArea.build.entities.length, 4);
    const blueprint = await lua(`local inv = game.create_inventory(1) inv[1].set_stack{name="blueprint"}
      inv[1].create_blueprint{surface="nauvis", force="player", area={{${area.left_top.x}, ${area.left_top.y}}, {${area.right_bottom.x}, ${area.right_bottom.y}}}}
      local s = inv[1].export_stack() inv.destroy() return {s}`);
    const fromBlueprint = await tool(client, "save_build", { name: "captured-smelter-bp", description: "test", blueprint: blueprint[0] });
    const shape = (b: { entities: { name: string; position: Point; direction: number }[] }) => b.entities.map((e) => `${e.name}@${e.position.x},${e.position.y}/${e.direction}`);
    assert.deepEqual(shape(fromBlueprint.build), shape(fromArea.build));
    await assert.rejects(tool(client, "save_build", { name: "captured-smelter", description: "again", area }), /exists; pass replace/);
    const fit = await tool(client, "fit_build", { build: "captured-smelter" });
    assert.equal(fit.found, true);
  });
});

describe("the opening book", () => {
  it("names the first step of the best opening, and moves on once a step is recorded", async () => {
    const first = await tool(client, "book", { action: "next" });
    assert.equal(first.opening, "burner-start");
    assert.equal(first.step, 0);
    assert.equal(first.next.build, "burner-coal-pair");
    await tool(client, "place_build", { build: "burner-coal-pair", mode: "instant", radius: 200, opening: "burner-start", step: 0 });
    const second = await tool(client, "book", { action: "next" });
    assert.equal(second.step, 1);
    assert.equal(second.next.build, "burner-smelter");
  });

  it("records a research step once the game has it done", async () => {
    for (const [step, params] of [[1, { ore: "iron-ore", count: 2 }], [2, { ore: "copper-ore" }], [3, { ore: "stone" }]] as const) {
      await tool(client, "place_build", { build: "burner-smelter", params, mode: "instant", radius: 200, opening: "burner-start", step });
    }
    await tool(client, "place_build", { build: "steam-power", mode: "instant", radius: 200, opening: "burner-start", step: 4 });
    await lua('game.forces.player.technologies["automation"].researched = true');
    const done = await tool(client, "book", { action: "next" });
    assert.equal(done.finished, true, JSON.stringify(done));
    const list = await tool(client, "book", { action: "list" });
    assert.equal(list.openings[0].name, "burner-start");
    assert.equal(list.openings[0].runs[0].done, 6);
    assert.ok(list.openings[0].best > 0);
    assert.equal(list.builds["burner-smelter"].judged, 1);
  });
});
