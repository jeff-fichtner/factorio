import assert from "node:assert/strict";
import { after, before, describe, it, test } from "node:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Factory } from "../play/factory.ts";
import { comeHome, finish, guard, outpost, store, trip } from "../play/outpost.ts";
import { mustNotOverlap } from "../play/pipes.ts";
import { at, far, Player, type Items, type Point } from "../play/player.ts";
import { withoutPower } from "../play/power.ts";
import { safeWay } from "../play/way.ts";
import { connectOwnGame, tool } from "./game.ts";

test("no two parts of the outpost and its guns stand on one tile", () => {
  mustNotOverlap([...outpost, ...guard]);
});

test("every machine of the outpost has power once all of it stands", () => {
  assert.deepEqual(withoutPower(outpost), []);
});

describe("the way round the nests", () => {
  /** A map a function draws, a letter for each tile as the terrain tool does, with these nests on it. */
  const land = (tile: (x: number, y: number) => string, nests: Point[] = []) => ({
    op: async (name: string, params: { area: { left_top: Point; right_bottom: Point } }) => {
      if (name === "find") {
        return { entities: nests.map((position) => ({ position })) };
      }
      const { left_top: from, right_bottom: to } = params.area;
      return { rows: Array.from({ length: to.y - from.y }, (_, y) => Array.from({ length: to.x - from.x }, (_, x) => tile(from.x + x, from.y + y)).join("")) };
    },
  }) as unknown as Player;
  const from = { x: 0, y: 0 }, to = { x: 500, y: 0 };
  /** The least distance to a point along the straight lines between the points of a way. */
  const closest = (way: Point[], p: Point) => Math.min(...[from, ...way].slice(0, -1).flatMap((a, i) => Array.from({ length: 21 }, (_, k) => far(p, { x: a.x + ((way[i]!.x - a.x) * k) / 20, y: a.y + ((way[i]!.y - a.y) * k) / 20 }))));

  it("ends at the goal, a step at a time", async () => {
    const way = await safeWay(land(() => "."), from, to);
    assert.deepEqual(way.at(-1), to);
    [from, ...way].slice(1).forEach((p, i) => assert.ok(far([from, ...way][i]!, p) < 130, JSON.stringify(way)));
  });

  it("goes round a nest on the straight line", async () => {
    const nest = { x: 250, y: 0 };
    assert.ok(closest(await safeWay(land(() => "."), from, to), nest) < 40);
    assert.ok(closest(await safeWay(land(() => ".", [nest]), from, to), nest) >= 60);
  });

  it("crosses neither water nor ground that is not on the map", async () => {
    for (const letter of ["~", "?"]) {
      const lake = (x: number, y: number) => x > 200 && x < 300 && y > -200 && y < 100 ? letter : ".";
      const way = await safeWay(land(lake), from, to);
      assert.ok(way.every((p) => lake(p.x, p.y) === "."), `${letter}: ${JSON.stringify(way)}`);
      assert.ok(way.some((p) => p.y > 90), `${letter}: ${JSON.stringify(way)}`);
    }
  });

  it("says that there is none when water lies across it", async () => {
    await assert.rejects(safeWay(land((x) => x > 200 && x < 300 ? "~" : "."), from, to), /no way over charted land to 500,0/);
  });
});

/** The outpost built and served in a game of its own, on ground laid out as where it stood: ore, and the shore its pump stands on. */
describe("a trip", () => {
  let client: Client;
  let p: Player;
  const call = (name: string, args: Record<string, unknown> = {}) => tool(client, name, args);
  const lua = (code: string) => call("lua", { code });
  const give = (items: Items) => lua(`for name, count in pairs(helpers.json_to_table('${JSON.stringify(items)}')) do storage.own.insert{name=name, count=count} end`);
  /** What of the outpost does not stand in the game, whatever the scripts make of it. */
  const absent = async () => {
    const stands = new Set((await p.survey()).map((e) => `${e.name} ${at(e)}`));
    return outpost.map((e) => `${e.name} ${at(e)}`).filter((e) => !stands.has(e));
  };
  const CHESTS: Point[] = [{ x: 20.5, y: 40.5 }, { x: 22.5, y: 40.5 }];
  const atHome = async () => {
    const chests = (await p.survey()).filter((e) => CHESTS.some((c) => at(c) === at(e)));
    return chests.reduce((sum, e) => sum + (e.holds?.["iron-plate"] ?? 0), 0);
  };

  before(async () => {
    const game = await connectOwnGame("outpost");
    client = game.client;
    await call("new_game", { name: "outpost", window: false, seed: 5, map_settings: { enemy_expansion: { enabled: false }, pollution: { enabled: false } },
      // Dry, level ground with nothing on it.
      map_gen_settings: { autoplace_controls: Object.fromEntries(["water", "trees", "rocks", "nauvis_cliff", "enemy-base", "iron-ore", "copper-ore", "stone", "coal", "uranium-ore", "crude-oil"].map((name) => [name, { size: 0 }])) } });
    await lua(`local s, f = game.surfaces.nauvis, game.forces.player
      s.request_to_generate_chunks({ 260, -200 }, 14) s.force_generate_chunk_requests() f.chart(s, { { -160, -560 }, { 680, 160 } })
      local water = {} for y = -410, -380 do for x = 517 + (y < -394 and -395 - y or -math.ceil((y + 394) / 2)), 540 do water[#water+1] = { name = "water", position = { x, y } } end end s.set_tiles(water)
      for x = 470, 505 do for y = -440, -404 do s.create_entity{ name = "iron-ore", amount = 5000, position = { x + 0.5, y + 0.5 } } end end
      f.research_all_technologies()
      for _, at in pairs({ { 20.5, 40.5 }, { 22.5, 40.5 } }) do s.create_entity{ name = "iron-chest", position = at, force = "player" } end`);
    p = new Player({ FACTORIO_LIVE_PORT: String(game.port), FACTORIO_OWN_DATA: game.data, FACTORIO_INSTALL: process.env.FACTORIO_INSTALL! });
    await p.begin(60, 600);
    await lua("storage.own.clear_items_inside()");
  });

  after(async () => {
    p?.end();
    try {
      await call("stop_game", { discard: true });
    } finally {
      await client.close();
    }
  });

  it("raises the outpost from the stores at home, brings a load of plates to the chests there, and leaves what works at home", async () => {
    // The stores hold makings and few finished parts. One drill at home has ore, the other has dug its own out.
    await lua(`local s = game.surfaces.nauvis
      local function chest(x, items) local c = s.create_entity{ name = "steel-chest", position = { x, 20.5 }, force = "player" } for name, count in pairs(items) do c.insert{ name = name, count = count } end end
      chest(0.5, { ["iron-plate"] = 1500, ["steel-plate"] = 400, ["copper-plate"] = 600, ["electronic-circuit"] = 200 })
      chest(2.5, { ["stone-brick"] = 200, stone = 100, coal = 1600 })
      chest(4.5, { ["firearm-magazine"] = 200, ["electric-mining-drill"] = 9, pipe = 60, ["iron-gear-wheel"] = 200, ["copper-cable"] = 100 })
      for _, x in pairs({ -20.5, -30.5 }) do
        local ore = s.create_entity{ name = "iron-ore", amount = 5000, position = { x, 0.5 } }
        s.create_entity{ name = "electric-mining-drill", position = { x, 0.5 }, force = "player" }
        if x == -30.5 then ore.destroy() end
      end
      s.create_entity{ name = "gun-turret", position = { -10, 10 }, force = "player" } s.create_entity{ name = "medium-electric-pole", position = { -10.5, 5.5 }, force = "player" }
      s.create_entity{ name = "electric-energy-interface", position = { -14, 5 }, force = "player" } s.create_entity{ name = "medium-electric-pole", position = { -17.5, 2.5 }, force = "player" }
      s.create_entity{ name = "medium-electric-pole", position = { -26.5, 2.5 }, force = "player" }`);
    await p.wait(5);
    await p.survey();
    const brought = await trip(p, new Factory(p));
    assert.deepEqual(await absent(), []);
    const home = (await p.survey()).filter((e) => e.x < 0 && e.x > -40 && e.name !== "crash-site-spaceship").map((e) => `${e.name} ${at(e)}`).sort();
    assert.deepEqual(home, ["electric-energy-interface -14,5", "electric-mining-drill -20.5,0.5", "gun-turret -10,10", "medium-electric-pole -10.5,5.5", "medium-electric-pole -17.5,2.5", "medium-electric-pole -26.5,2.5"]);
    assert.ok(brought >= 3000, `${brought} plates brought`);
    assert.ok((await atHome()) >= 3000, `${await atHome()} plates came home`);
    assert.ok(far(p.position, { x: 0, y: 0 }) < 60, at(p.position));
  });

  it("puts back what was razed with what a trip brings, and gets plates again", async () => {
    await lua(`local s = game.surfaces.nauvis
      for _, e in pairs(s.find_entities_filtered{ force = "player", type = { "offshore-pump", "boiler" } }) do e.destroy() end
      for _, e in pairs(s.find_entities_filtered{ force = "player", area = { { 484, -424 }, { 500, -415 } } }) do if e.type ~= "character" then e.destroy() end end
      for _, e in pairs(s.find_entities_filtered{ force = "player", name = "iron-chest", area = { { 0, 0 }, { 60, 60 } } }) do e.clear_items_inside() end
      storage.own.clear_items_inside() storage.own.teleport({ 500, -385 })`);
    p.position = { x: 500, y: -385 };
    await give({ coal: 1000, "gun-turret": 4, "firearm-magazine": 150, "copper-plate": 150, "steel-plate": 60, "stone-brick": 100, stone: 10, pipe: 20, "electronic-circuit": 40, "copper-cable": 40 });
    await p.survey();
    assert.ok(p.missing(outpost).length > 15);
    await finish(p);
    assert.deepEqual(await absent(), []);
    assert.ok((await p.have("iron-plate")) >= 3000, `${await p.have("iron-plate")} plates in the bag`);
  });

  it("brings what is at hand home when a trip was broken off", async () => {
    await lua("storage.own.clear_items_inside() storage.own.teleport({ 500, -385 })");
    p.position = { x: 500, y: -385 };
    await give({ "iron-plate": 1000 });
    await comeHome(p);
    assert.equal(await atHome(), 900);
  });

  it("adds a load to chests that hold some already", async () => {
    await lua('storage.own.clear_items_inside()');
    await give({ "iron-plate": 700 });
    assert.equal(await store(p), 700);
    assert.equal(await atHome(), 1500);
  });

  it("tries a place again later where something stood in the way", async () => {
    await lua('game.surfaces.nauvis.create_entity{ name = "steel-chest", position = { 10.5, 0.5 }, force = "player" }');
    await give({ "medium-electric-pole": 1 });
    const pole = { name: "medium-electric-pole", x: 10.5, y: 0.5 };
    assert.equal(await p.build(pole), undefined);
    await lua('game.surfaces.nauvis.find_entity("steel-chest", { 10.5, 0.5 }).destroy()');
    assert.deepEqual(p.missing([pole]), []);
    await p.wait(601);
    await p.survey();
    assert.deepEqual(p.missing([pole]), [pole]);
    assert.notEqual(await p.build(pole), undefined);
  });

  it("keeps what it could not take down for want of room, and says so", async () => {
    await p.survey();
    const pole = p.standing.get("10.5,0.5")!;
    await lua('storage.own.clear_items_inside() storage.own.insert{ name = "coal", count = 100000 }');
    await assert.rejects(p.mineEntity(pole), /could not take down medium-electric-pole at 10.5,0.5.*no room/);
    assert.equal(p.standing.get("10.5,0.5")?.name, "medium-electric-pole");
    await lua('storage.own.clear_items_inside()');
  });
});
