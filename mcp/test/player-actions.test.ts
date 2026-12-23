import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { connectOwnGame, tool } from "./game.ts";

type Entity = { $handle: number; name: string; unit_number: number; position: { x: number; y: number } };

let client: Client;
const call = (name: string, args: Record<string, unknown> = {}) => tool(client, name, args);
const lua = (code: string) => call("lua", { code });
const build = async (item: string, x: number, y: number, more: Record<string, unknown> = {}): Promise<Entity> => (await call("build", { item, position: { x, y }, ...more })).built;
const give = (items: Record<string, number>) => lua(`for name, count in pairs(helpers.json_to_table('${JSON.stringify(items)}')) do storage.own.insert{name=name, count=count} end`);
const go = (x: number, y: number) => lua(`storage.own.teleport({${x}, ${y}})`);

/** A game on level, empty ground: the character stands in the middle with whatever a test gives it. */
before(async () => {
  ({ client } = await connectOwnGame("player-actions"));
  await call("new_game", { name: "bench", window: false, seed: 5, map_settings: { enemy_expansion: { enabled: false } } });
  await lua(`local s = game.surfaces.nauvis
    s.request_to_generate_chunks({0, 0}, 6) s.force_generate_chunk_requests()
    local tiles = {} for x = -90, 90 do for y = -90, 90 do tiles[#tiles+1] = {name="grass-1", position={x, y}} end end s.set_tiles(tiles)
    for _, e in pairs(s.find_entities_filtered{area={{-90, -90}, {90, 90}}}) do if e.type ~= "character" then e.destroy() end end
    storage.own.clear_items_inside() storage.own.teleport({0, 0})
    game.forces.player.technologies["automation"].research_recursive() game.forces.player.technologies["logistics"].research_recursive()`);
  await call("wait", { seconds: 2, speed: 10 });
});

after(async () => {
  try {
    await call("stop_game", { discard: true });
  } finally {
    await client.close();
  }
});

describe("machines", () => {
  let machine: Entity;
  let chest: Entity;

  it("sets a researched recipe and refuses one that is not", async () => {
    await give({ "assembling-machine-1": 2, "wooden-chest": 3, inserter: 4, "iron-plate": 40, coal: 20 });
    machine = await build("assembling-machine-1", 4.5, 0.5);
    assert.equal((await call("configure", { entity: machine, settings: { recipe: "iron-gear-wheel" } })).recipe, "iron-gear-wheel");
    await assert.rejects(call("configure", { entity: machine, settings: { recipe: "processing-unit" } }), /not researched yet/);
  });

  it("puts in what fits and takes out what was asked for", async () => {
    assert.deepEqual((await call("put", { entity: machine, items: { "iron-plate": 10 } })).put, { "iron-plate": 10 });
    assert.deepEqual((await call("inspect", { entity: machine })).holds, { crafter_input: { "iron-plate": 10 } });
    chest = await build("wooden-chest", 7.5, 0.5);
    await call("put", { entity: chest, items: { coal: 10 } });
    assert.deepEqual((await call("take", { entity: chest, items: { coal: 4 } })).taken, { coal: 4 });
    assert.deepEqual((await call("take", { entity: chest })).taken, { coal: 6 });
    await assert.rejects(call("put", { entity: chest, items: { "steel-plate": 1 } }), /not enough in the inventory/);
  });

  it("lists its buildings in short, and draws the ground they stand on", async () => {
    await call("put", { entity: chest, items: { coal: 3 } });
    const area = { left_top: { x: 0, y: -2 }, right_bottom: { x: 12, y: 3 } };
    const { entities } = await call("survey", { area });
    const seen = entities.map((e: { name: string; x: number; y: number; recipe?: string; holds?: unknown }) => [e.name, e.x, e.y, e.recipe, e.holds]).sort();
    assert.deepEqual(seen, [["assembling-machine-1", 4.5, 0.5, "iron-gear-wheel", { "iron-plate": 10 }], ["wooden-chest", 7.5, 0.5, undefined, { coal: 3 }]]);
    await lua('for x = 2, 10 do game.surfaces.nauvis.create_entity{ name = "iron-ore", amount = 7, position = { x + 0.5, 1.5 } } end');
    const { rows, ore } = await call("terrain", { area });
    assert.deepEqual(rows, ["............", "...BBB......", "...BBB.B....", "..iBBBiiiii.", "............"]);
    assert.deepEqual(ore, { "iron-ore": 63 });
    // A chunk of ore out of sight: made, and not on the map.
    await lua('local s = game.surfaces.nauvis s.request_to_generate_chunks({ 2016, 16 }, 0) s.force_generate_chunk_requests() s.create_entity{ name = "iron-ore", amount = 7, position = { 2016.5, 16.5 } }');
    const unseen = await call("terrain", { area: { left_top: { x: 2016, y: 16 }, right_bottom: { x: 2018, y: 17 } } });
    assert.deepEqual([unseen.rows, unseen.ore], [["??"], undefined]);
    await lua('for _, e in pairs(game.surfaces.nauvis.find_entities_filtered{ type = "resource", area = {{0, -2}, {12, 3}} }) do e.destroy() end');
    await call("take", { entity: chest });
  });

  it("joins two things with an inserter that carries from the first to the second", async () => {
    await call("build_inserter", { from: machine, to: chest });
    const inserter = await call("inspect", { position: { x: 6.5, y: 0.5 } });
    assert.deepEqual([inserter.takes_from.entity, inserter.puts_into.entity], ["assembling-machine-1", "wooden-chest"]);
    await lua('local s = game.surfaces.nauvis s.create_entity{name="electric-energy-interface", position={5, 6}, force="player"} s.create_entity{name="medium-electric-pole", position={6.5, 3.5}, force="player"}');
    await call("wait", { seconds: 60, speed: 20, until: { entity: chest, holds: { "iron-gear-wheel": 5 } } });
    assert.deepEqual((await call("take", { entity: chest })).taken, { "iron-gear-wheel": 5 });
  });

  it("turns an entity", async () => {
    const inserter = await call("inspect", { position: { x: 6.5, y: 0.5 } });
    assert.equal((await call("rotate", { entity: inserter, direction: 0 })).direction, 0);
    assert.equal((await call("rotate", { entity: inserter, direction: 12 })).direction, 12);
  });

  it("copies what stands as a blueprint, places it as ghosts and builds those from the inventory", async () => {
    const { blueprint, entities } = await call("blueprint", { action: "copy", area: { left_top: { x: 3, y: -1 }, right_bottom: { x: 8, y: 2 } } });
    assert.equal(entities, 3);
    const read = await call("blueprint", { action: "read", blueprint });
    assert.deepEqual(read.needs, { "assembling-machine-1": 1, inserter: 1, "wooden-chest": 1 });
    assert.equal((await call("blueprint", { action: "place", blueprint, position: { x: -12, y: 0 } })).placed.length, 3);
    const { built, missing } = await call("build_ghosts", { near: { x: -12, y: 0 }, radius: 10 });
    assert.equal(built.length, 3, JSON.stringify(missing));
    assert.equal(await lua('return game.surfaces.nauvis.find_entities_filtered{name="assembling-machine-1", position={-12, 0}, radius=8}[1].get_recipe().name == "iron-gear-wheel"'), true);
  });
});

describe("routes", () => {
  it("lays a belt that goes under another and carries both lanes across", async () => {
    await go(0, 20);
    await give({ "transport-belt": 80, "underground-belt": 4, pipe: 40, "pipe-to-ground": 4, "small-electric-pole": 10, coal: 2 });
    await call("lay", { item: "transport-belt", from: { x: -8, y: 20 }, to: { x: 8, y: 20 } });
    const { used } = await call("lay", { item: "transport-belt", from: { x: 0, y: 26 }, to: { x: 0, y: 14 } });
    assert.equal(used["underground-belt"], 2);
    await lua('local b = game.surfaces.nauvis.find_entity("transport-belt", {0.5, 26.5}) for l = 1, 2 do b.get_transport_line(l).insert_at_back{name="coal", count=1} end');
    await call("wait", { seconds: 15, speed: 20 });
    assert.deepEqual(await lua('local b = game.surfaces.nauvis.find_entity("transport-belt", {0.5, 14.5}) return { #b.get_transport_line(1), #b.get_transport_line(2) }'), [1, 1]);
  });

  it("lays a pipe that goes under the belts and carries water", async () => {
    const { used } = await call("lay", { item: "pipe", from: { x: -6, y: 23 }, to: { x: 8, y: 23 } });
    assert.equal(used["pipe-to-ground"], 2);
    await lua('game.surfaces.nauvis.find_entity("pipe", {-5.5, 23.5}).insert_fluid{name="water", amount=100}');
    await call("wait", { seconds: 5, speed: 20 });
    assert.ok((await lua('return game.surfaces.nauvis.find_entities_filtered{position={8.5, 23.5}, force="player"}[1].get_fluid_contents().water')) > 0);
  });

  it("goes round a belt's tunnel rather than part it", async () => {
    await lua('local s = game.surfaces.nauvis s.create_entity{name="underground-belt", type="input", direction=4, position={42.5, 20.5}, force="player"} s.create_entity{name="underground-belt", type="output", direction=4, position={45.5, 20.5}, force="player"}');
    await go(44, 24);
    await give({ "transport-belt": 40, "underground-belt": 4 });
    await call("lay", { item: "transport-belt", from: { x: 40, y: 20 }, to: { x: 48, y: 20 } });
    assert.deepEqual(await lua('local s = game.surfaces.nauvis local a, b = s.find_entity("underground-belt", {42.5, 20.5}), s.find_entity("underground-belt", {45.5, 20.5}) return a.underground_belt_neighbour == b'), true);
  });

  it("starts a line of poles within the wire of the one that stands, and lays none where one reaches", async () => {
    await go(-40, -20);
    await give({ "small-electric-pole": 1, "medium-electric-pole": 6 });
    await build("small-electric-pole", -44.5, -19.5);
    await call("lay", { item: "medium-electric-pole", from: { x: -44.5, y: -19.5 }, to: { x: -24, y: -19.5 } });
    assert.equal(await lua('local n = {} for _, p in pairs(game.surfaces.nauvis.find_entities_filtered{type="electric-pole", area={{-46, -24}, {-20, -15}}}) do n[p.electric_network_id] = true end return table_size(n)'), 1);
    assert.equal((await call("lay", { item: "small-electric-pole", from: { x: -44.5, y: -19.5 }, to: { x: -44, y: -19 } })).built, 0);
  });

  it("lays poles far enough apart to stay on one network", async () => {
    await call("lay", { item: "small-electric-pole", from: { x: -10, y: 17 }, to: { x: 10, y: 17 } });
    assert.equal(await lua('local n = {} for _, p in pairs(game.surfaces.nauvis.find_entities_filtered{name="small-electric-pole", area={{-12, 14}, {12, 19}}}) do n[p.electric_network_id] = true end return table_size(n)'), 1);
  });
});

describe("the body", () => {
  it("wears armor and equipment, and carries a gun of its choice", async () => {
    await go(-40, 20);
    await give({ "power-armor": 1, "energy-shield-equipment": 1, "submachine-gun": 1, pistol: 1, "firearm-magazine": 100, "raw-fish": 1, "repair-pack": 2, "stone-wall": 1, grenade: 2 });
    await call("equip", { item: "energy-shield-equipment" });
    const { armor, equipment, guns } = await call("equip", {});
    assert.deepEqual([armor["power-armor"], equipment[0].name, guns["submachine-gun"]], [1, "energy-shield-equipment", 1]);
    assert.equal((await call("equip", { gun: 2 })).selected_gun, 2);
    assert.equal((await call("equip", { gun: 1 })).selected_gun, 1);
    await assert.rejects(call("equip", { gun: 3 }), /no gun in slot 3/);
  });

  it("fights until no enemy is left", async () => {
    await lua('storage.own.get_inventory(defines.inventory.character_ammo)[1].set_stack{name="firearm-magazine", count=20} for i = 0, 2 do game.surfaces.nauvis.create_entity{name="small-biter", position={-60, 18 + 2 * i}, force="enemy"} end');
    await call("speed", { speed: 5 });
    const { status, detail } = await call("fight", { radius: 40, wait: 40 });
    await call("speed", { speed: 1 });
    assert.equal(status, "done", JSON.stringify(detail));
    assert.equal(await lua('return game.surfaces.nauvis.count_entities_filtered{force="enemy", area={{-90, -90}, {90, 90}}}'), 0);
  });

  it("goes to an area further off to fight there", async () => {
    await lua('game.surfaces.nauvis.create_entity{name="small-worm-turret", position={-40, 80}, force="enemy"} storage.own.health = 250');
    await call("speed", { speed: 5 });
    const { status, detail } = await call("fight", { position: { x: -40, y: 80 }, radius: 15, stop_health: 20, wait: 40 });
    await call("speed", { speed: 1 });
    assert.equal(status, "done", JSON.stringify(detail));
    assert.equal(await lua('return game.surfaces.nauvis.count_entities_filtered{name="small-worm-turret", position={-40, 80}, radius=5}'), 0);
  });

  it("blows up a cliff", async () => {
    await go(-70, 20);
    await lua('assert(game.surfaces.nauvis.create_entity{name="cliff", position={-70, 28}, cliff_orientation="west-to-east"})');
    await give({ "cliff-explosives": 1 });
    await call("use_item", { item: "cliff-explosives", position: { x: -70, y: 28 } });
    await call("wait", { seconds: 3 });
    assert.equal(await lua('return game.surfaces.nauvis.count_entities_filtered{type="cliff", position={-70, 28}, radius=3}'), 0);
  });

  it("eats a fish to heal, throws a grenade as often and as far as one can be", async () => {
    await lua("storage.own.health = 100");
    assert.ok((await call("use_item", { item: "raw-fish" })).health > 150);
    const { x, y } = (await call("state")).position;
    await call("use_item", { item: "grenade", position: { x: x + 10, y } });
    await assert.rejects(call("use_item", { item: "grenade", position: { x: x + 10, y } }), /cannot be used again yet/);
    await call("wait", { seconds: 1 });
    await assert.rejects(call("use_item", { item: "grenade", position: { x: x + 40, y } }), /too far to throw/);
  });

  it("repairs as fast as a player: packs give twice their speed to a wall", async () => {
    const { x, y } = (await call("state")).position;
    const wall = await build("stone-wall", Math.floor(x) + 0.5, Math.floor(y) + 3.5);
    await lua(`h(${wall.$handle}).health = 50`);
    const before = await lua("return game.tick");
    const { detail } = await call("repair", { entity: wall });
    assert.equal(detail.health, 350);
    // 300 health at speed 2 times the wall's 2 is 75 ticks; the answer comes some ticks after.
    const ticks = (await lua("return game.tick")) - before;
    assert.ok(ticks >= 75 && ticks < 110, String(ticks));
    await lua(`h(${wall.$handle}).health = 50`);
    const again = await lua("return game.tick");
    await Promise.all([1, 2, 3].map(() => call("repair", { entity: wall })));
    assert.ok((await lua("return game.tick")) - again >= 75, "three repairs asked at once are no faster than one");
  });

  it("drives a car somewhere and gets out", async () => {
    await go(-30, 45);
    await give({ car: 1, coal: 10 });
    const car = await build("car", -33, 45);
    await call("drive", { action: "enter", vehicle: car });
    await call("put", { entity: car, items: { coal: 10 } });
    await assert.rejects(call("walk_to", { position: { x: 0, y: 45 } }), /in a car/);
    await call("speed", { speed: 5 });
    const { status, detail } = await call("drive", { action: "to", position: { x: 30, y: 50 }, wait: 30 });
    await call("speed", { speed: 1 });
    assert.equal(status, "done", JSON.stringify(detail));
    assert.ok(Math.hypot(detail.position.x - 30, detail.position.y - 50) <= 4.5, JSON.stringify(detail));
    await call("drive", { action: "leave" });
  });

  it("ends a walk that slides along an obstacle without getting nearer", async () => {
    await go(-60, 60);
    await lua('for x = -70, -50 do game.surfaces.nauvis.create_entity{name="stone-wall", position={x, 62}, force="player"} end');
    const { task } = await call("walk_to", { position: { x: -40, y: 60 }, wait: 0 });
    // The way is set by hand: a point inside the wall, a little to the side, so the body slides to and fro in front of it.
    await lua(`storage.tasks[${task}].route = {{x=-59.93, y=62.5}} storage.tasks[${task}].next, storage.tasks[${task}].asked = 1, nil`);
    await call("wait", { seconds: 10, speed: 20 });
    const state = await lua(`local t = storage.tasks[${task}] return {status=t.status, reason=type(t.detail) == "table" and t.detail.reason or nil}`);
    assert.deepEqual(state, { status: "failed", reason: "stuck" });
  });

  it("walks straight at a point without the pathfinder, and ends stuck at what blocks the way", async () => {
    await go(-60, 40);
    assert.equal((await call("walk_to", { position: { x: -56, y: 40 }, straight: true })).status, "done");
    await lua('for y = 36, 44 do game.surfaces.nauvis.create_entity{name="stone-wall", position={-52.5, y}, force="player"} end');
    const { status, detail } = await call("walk_to", { position: { x: -48, y: 40 }, straight: true });
    assert.equal(status, "failed");
    assert.equal(detail.reason, "stuck");
    assert.ok(detail.position.x < -52, JSON.stringify(detail));
  });

  it("ends mining when the inventory has no room for what it gives", async () => {
    await go(-60, 30);
    await give({ "stone-wall": 1 });
    const wall = await build("stone-wall", -58, 30);
    await lua('storage.own.remove_item{name="stone-wall", count=100000} storage.own.insert{name="coal", count=100000}');
    const { status, detail } = await call("mine", { entity: wall, wait: 5 });
    await lua('for x = -64, -62 do game.surfaces.nauvis.create_entity{ name = "copper-ore", amount = 50, position = { x + 0.5, 30.5 } } end');
    // A chest that is itself no trouble, with more in it than there is room for.
    await lua('storage.own.remove_item{name="coal", count=50} storage.own.insert{name="iron-chest", count=1} local c = game.surfaces.nauvis.create_entity{ name="iron-chest", position={-58.5, 27.5}, force="player" } c.insert{name="iron-plate", count=500}');
    const full = await call("mine", { position: { x: -58.5, y: 27.5 }, wait: 10 });
    await lua('storage.own.remove_item{name="iron-chest", count=1} storage.own.insert{name="coal", count=100000}');
    assert.equal(full.status, "failed", JSON.stringify(full));
    assert.match(full.detail.reason, /no room in the inventory for what iron-chest holds/);
    const { gained, problems } = await call("gather", { item: "copper-ore", count: 5, radius: 10, wait: 20 });
    await lua('storage.own.remove_item{name="coal", count=100000}');
    assert.deepEqual([gained, problems], [0, ["no room in the inventory for copper-ore"]]);
    assert.equal(status, "failed", JSON.stringify(detail));
    assert.match(detail.reason, /no room in the inventory for stone-wall/);
  });

  it("picks up what lies on the ground", async () => {
    await lua('game.surfaces.nauvis.spill_item_stack{position=storage.own.position, stack={name="copper-plate", count=6}}');
    assert.equal((await call("pick_up")).detail.gained, 6);
  });
});

describe("the rocket", () => {
  it("is built in the silo from what is put in, and launched", async () => {
    await go(0, -45);
    await lua('game.forces.player.technologies["rocket-silo"].research_recursive() local s = game.surfaces.nauvis s.create_entity{name="electric-energy-interface", position={-9, -55}, force="player"} s.create_entity{name="medium-electric-pole", position={-5.5, -55.5}, force="player"}');
    await give({ "rocket-silo": 1, "rocket-fuel": 20, "processing-unit": 20, "low-density-structure": 20, satellite: 1 });
    const silo = await build("rocket-silo", 0.5, -53.5);
    await lua(`h(${silo.$handle}).rocket_parts = 98`);
    await assert.rejects(call("launch_rocket", { entity: silo }), /the rocket cannot launch/);
    await call("put", { entity: silo, items: { "rocket-fuel": 20, "processing-unit": 20, "low-density-structure": 20 } });
    await call("wait", { seconds: 90, speed: 50 });
    await call("put", { entity: silo, items: { satellite: 1 } });
    assert.equal((await call("launch_rocket", { entity: silo })).launched, true);
    await call("wait", { seconds: 60, speed: 50 });
    assert.equal(await lua("return game.forces.player.rockets_launched"), 1);
  });
});
