import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { connectOwnGame, tool } from "./game.ts";

/** What a fair run may know of the map: ground that is on it, and of others' structures what was last seen. */
let client: Client;
const call = (name: string, args: Record<string, unknown> = {}) => tool(client, name, args);
const lua = (code: string) => call("lua", { code });
const nest = (x: number, y: number) => lua(`return game.surfaces.nauvis.create_entity{ name = "biter-spawner", position = { ${x}, ${y} }, force = "enemy" }`);
const nests = async (near: { x: number; y: number }, radius: number) => Object.values((await call("find", { near, radius, type: ["unit-spawner", "turret"], limit: 500 })).entities) as { position: { x: number; y: number }; seen_tick?: number; $handle?: number }[];
const surface = (method: string, ...args: unknown[]) => call("call", { target: "game", path: ["surfaces", "nauvis"], method, args });

const KNOWN = { x: 160.5, y: 160.5 }, SETTLED = { x: 160.5, y: 185.5 }, BEYOND = { x: 500.5, y: 0.5 };
/** Coal on ground that is generated and not on the map. */
const COAL = { x: 420, y: 0 };
let settled: number, group: number;

before(async () => {
  ({ client } = await connectOwnGame("sight"));
  await call("new_game", { name: "sight", window: false, seed: 5, map_settings: { enemy_expansion: { enabled: false }, pollution: { enabled: false } },
    map_gen_settings: { autoplace_controls: Object.fromEntries(["water", "trees", "rocks", "nauvis_cliff", "enemy-base", "uranium-ore", "crude-oil"].map((name) => [name, { size: 0 }])) } });
  await lua("local s = game.surfaces.nauvis s.request_to_generate_chunks({ 0, 0 }, 17) s.force_generate_chunk_requests()");
  await nest(KNOWN.x, KNOWN.y);
  await nest(BEYOND.x, BEYOND.y);
  await lua(`for x = -6, 6 do for y = -6, 6 do game.surfaces.nauvis.create_entity{ name = "coal", amount = 1000, position = { ${COAL.x} + x + 0.5, ${COAL.y} + y + 0.5 } } end end storage.own.insert{ name = "iron-plate", count = 10 }`);
  group = (await lua(`return game.surfaces.nauvis.create_unit_group{ position = { ${BEYOND.x}, ${BEYOND.y} }, force = "enemy" }`)).$handle;
  // Seen from near by, and left again. Then it goes, and another settles beside it with nobody there to see.
  await lua("storage.own.teleport({ 120, 120 })");
  await call("wait", { seconds: 3, speed: 10, stop_when_attacked: false });
  // From here the nest reaches over the edge of what is seen.
  await lua("storage.own.teleport({ 40, 150 })");
  await call("wait", { seconds: 3, speed: 10, stop_when_attacked: false });
  await lua("storage.own.teleport({ 0, 0 })");
  await call("wait", { seconds: 3, speed: 10, stop_when_attacked: false });
  await lua("for _, e in pairs(game.surfaces.nauvis.find_entities_filtered{ type = { 'unit-spawner', 'unit' }, area = { { 100, 100 }, { 220, 220 } } }) do e.destroy() end");
  settled = (await nest(SETTLED.x, SETTLED.y)).$handle;
});

after(async () => {
  try {
    await call("stop_game", { discard: true });
  } finally {
    await client.close();
  }
});

it("shows everything there is while no fair run is on", async () => {
  assert.deepEqual((await nests({ x: 0, y: 0 }, 600)).map((e) => e.position), [SETTLED, BEYOND]);
});

it("shows a fair run the nest last seen, not the one that settled since, and none off the map", async () => {
  await call("run", { action: "start", name: "by the map", fair: true });
  const known = await nests({ x: 0, y: 0 }, 600);
  assert.deepEqual(known.map((e) => e.position), [KNOWN]);
  assert.ok(known[0]!.seen_tick! > 0);
  assert.equal(known[0]!.$handle, undefined);
  assert.equal((await call("find", { near: { x: 0, y: 0 }, radius: 600, name: "small-worm-turret" })).count, 0);
});

it("draws the terrain by the same knowledge", async () => {
  const row = async (y: number, left: number) => (await call("terrain", { area: { left_top: { x: Math.floor(left), y: Math.floor(y) }, right_bottom: { x: Math.floor(left) + 20, y: Math.floor(y) + 1 } } })).rows[0] as string;
  assert.match(await row(KNOWN.y, KNOWN.x - 10), /X/);
  assert.doesNotMatch(await row(SETTLED.y, SETTLED.x - 10), /X/);
  assert.equal(await row(BEYOND.y, BEYOND.x - 10), "?".repeat(20));
});

it("answers get and call no further than the map", async () => {
  assert.equal(await surface("count_entities_filtered", { type: "unit-spawner" }), 0);
  assert.deepEqual(Object.values(await surface("find_entities_filtered", { type: "unit-spawner" })), []);
  assert.equal(await surface("find_nearest_enemy", { position: [0, 0], max_distance: 600 }), null);
  const ore = await surface("count_entities_filtered", { type: "resource" });
  assert.ok(ore > 0);
  assert.equal(await surface("count_entities_filtered", { type: "resource", area: [[300, -500], [540, 500]] }), 0);
  for (const [method, args] of [["get_resource_counts", []], ["get_chunks", []], ["is_chunk_generated", [[15, 0]]], ["get_tile", [500, 0]], ["get_connected_tiles", [[5, 5], ["grass-1"]]], ["can_place_entity", [{ name: "iron-chest", position: [160, 185] }]], ["find_non_colliding_position", ["iron-chest", [500, 0], 10, 1]]] as const) {
    await assert.rejects(surface(method, ...args), /refused: the run by the map is played fairly/, method);
  }
  await assert.rejects(call("call", { target: "game", path: ["forces", "enemy"], method: "get_entity_count", args: ["biter-spawner"] }), /refused/);
  await assert.rejects(call("get", { target: { $handle: settled }, path: ["position"] }), /refused/);
  await assert.rejects(call("inspect", { entity: { $handle: settled } }), /refused/);
  await assert.rejects(call("find", { near: { $handle: settled }, radius: 5 }), /refused/);
  await assert.rejects(call("get", { target: { $handle: group }, path: ["position"] }), /refused/);
  await assert.rejects(call("mine", { position: COAL }), /not on the map yet/);
  await assert.rejects(call("inspect", { position: BEYOND }), /not on the map yet/);
  assert.equal((await surface("get_tile", 5, 5)).valid, true);
});

it("answers every value a method gives", async () => {
  const bag = await call("call", { target: "storage", path: ["own"], method: "get_main_inventory" });
  const [stack, slot] = Object.values(await call("call", { target: { $handle: bag.$handle }, method: "find_item_stack", args: ["iron-plate"] })) as [{ name: string }, number];
  assert.equal(stack.name, "iron-plate");
  assert.equal(typeof slot, "number");
});

it("fits no build on ground that is not on the map, and does not tell what lies there", async () => {
  const fit = await call("fit_build", { build: "burner-coal-pair", near: COAL, radius: 40 });
  assert.equal(fit.found, false);
  assert.equal(fit.candidates, 0);
  assert.equal(fit.nearest, undefined);
});

it("has a build stand in the way of the nest last seen, not of the one that settled since", async () => {
  const blocked = async (anchor: { x: number; y: number }) => {
    const { problems } = await call("fit_build", { build: "burner-coal-pair", anchor: { x: Math.floor(anchor.x), y: Math.floor(anchor.y) }, rotation: 0 });
    return (Object.values(problems) as { problem: string }[]).some((e) => e.problem === "blocked");
  };
  assert.equal(await blocked(KNOWN), true);
  assert.equal(await blocked(SETTLED), false);
});

it("sees what stands there once somebody looks", async () => {
  const { task } = await call("walk_to", { position: { x: 100, y: 100 }, radius: 5 });
  assert.notEqual(task, null);
  await call("wait", { seconds: 25, speed: 200, stop_when_attacked: false });
  const now = await nests({ x: 0, y: 0 }, 600);
  assert.deepEqual(now.map((e) => e.position), [SETTLED]);
  assert.ok(now[0]!.$handle! > 0);
});

it("remembers the sectors a radar has scanned", async () => {
  await call("run", { action: "end" });
  await lua(`local s = game.surfaces.nauvis storage.own.teleport({ 0, 0 })
    for x = -14, 14 do for y = -14, 14 do if math.max(math.abs(x), math.abs(y)) > 4 then s.create_entity{ name = "biter-spawner", position = { x * 32 + 16, y * 32 + 16 }, force = "enemy" } end end end
    for i = 0, 5 do s.create_entity{ name = "radar", position = { 4 * i, 20 }, force = "player" } end
    s.create_entity{ name = "electric-energy-interface", position = { 10, 26 }, force = "player" } s.create_entity{ name = "substation", position = { 10, 23 }, force = "player" }`);
  await call("run", { action: "start", name: "with radars", fair: true });
  const before = (await nests({ x: 0, y: 0 }, 700)).length;
  await call("wait", { seconds: 150, speed: 100, stop_when_attacked: false });
  const scanned = (await nests({ x: 0, y: 0 }, 700)).length;
  assert.ok(scanned > before && scanned < 700, `${before} nests known, then ${scanned}`);
});
