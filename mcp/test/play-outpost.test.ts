import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Factory } from "../play/factory.ts";
import { Ground } from "../play/ground.ts";
import { comeHome, store, trip } from "../play/outpost.ts";
import { at, far, Player, type Items, type Point } from "../play/player.ts";
import { isHome, planOutpost, type Site } from "../play/site.ts";
import { safeWay } from "../play/way.ts";
import { connectOwnGame, tool } from "./game.ts";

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

/** An outpost planned, built and served in a game of its own: a field of ore on level ground, and a home with stores and power. */
describe("a trip", () => {
  let client: Client;
  let p: Player;
  const call = (name: string, args: Record<string, unknown> = {}) => tool(client, name, args);
  const lua = (code: string) => call("lua", { code });
  const give = (items: Items) => lua(`for name, count in pairs(helpers.json_to_table('${JSON.stringify(items)}')) do storage.own.insert{name=name, count=count} end`);
  /** What of the outpost does not stand in the game, whatever the scripts make of it. */
  const absent = async () => {
    const stands = new Set((await p.survey()).map((e) => `${e.name} ${at(e)}`));
    const { line, rows, steel, guard } = site.outpost!;
    return [...line, ...rows.flat(), ...steel, ...guard].map((e) => `${e.name} ${at(e)}`).filter((e) => !stands.has(e));
  };
  const CHESTS: Point[] = [{ x: 20.5, y: 40.5 }, { x: 22.5, y: 40.5 }];
  /** Home: a steam engine and a pole are what the plan knows of its power, the smelters' chests where plates go. */
  const site: Site = {
    home: { left: -40, top: -10, right: 40, bottom: 50 }, middle: { x: 0, y: 10 }, iron: { x: 0, y: 0 }, coal: { x: 0, y: 0 }, opening: [], rows: [], posts: [], lacks: [],
    stages: [{ name: "power", plan: [{ name: "steam-engine", x: 38.5, y: -2.5 }, { name: "small-electric-pole", x: 40.5, y: -0.5 }] }, { name: "iron 0", plan: CHESTS.map((c) => ({ name: "iron-chest", ...c })) }],
  };
  const FIELD: Point = { x: 300, y: -200 };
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
      s.request_to_generate_chunks({ 150, -100 }, 12) s.force_generate_chunk_requests() f.chart(s, { { -200, -400 }, { 500, 200 } })
      for x = 285, 315 do for y = -215, -185 do s.create_entity{ name = "iron-ore", amount = 5000, position = { x + 0.5, y + 0.5 } } end end
      f.research_all_technologies()
      for _, at in pairs({ { 20.5, 40.5 }, { 22.5, 40.5 } }) do s.create_entity{ name = "iron-chest", position = at, force = "player" } end
      s.create_entity{ name = "electric-energy-interface", position = { 38, 0 }, force = "player" } s.create_entity{ name = "small-electric-pole", position = { 40.5, -0.5 }, force = "player" }`);
    p = new Player({ FACTORIO_LIVE_PORT: String(game.port), FACTORIO_OWN_DATA: game.data, FACTORIO_INSTALL: process.env.FACTORIO_INSTALL! });
    p.home = (e) => isHome(site, e);
    await p.begin(60, 600);
    const ground = await Ground.read(p, { left: -100, top: -300, right: 400, bottom: 100 });
    site.outpost = planOutpost(site, ground, ground.patches("i")[0]!, "iron", []);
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

  it("raises the outpost from the stores at home, and brings a load of plates to the chests there", async () => {
    // The stores hold makings and few finished parts.
    await lua(`local s = game.surfaces.nauvis
      local function chest(x, items) local c = s.create_entity{ name = "steel-chest", position = { x, 20.5 }, force = "player" } for name, count in pairs(items) do c.insert{ name = name, count = count } end end
      chest(0.5, { ["iron-plate"] = 3500, ["steel-plate"] = 800 }) chest(1.5, { ["copper-plate"] = 1500, ["electronic-circuit"] = 200 })
      chest(2.5, { ["stone-brick"] = 400, stone = 100, coal = 1600 })
      chest(4.5, { ["firearm-magazine"] = 400, ["electric-mining-drill"] = 9, ["iron-gear-wheel"] = 400, ["copper-cable"] = 100 })`);
    await p.survey();
    const brought = await trip(p, new Factory(p, site), site);
    assert.deepEqual(await absent(), []);
    assert.ok(brought >= 1000, `${brought} plates brought`);
    assert.ok((await atHome()) >= 1000, `${await atHome()} plates came home`);
    assert.ok(far(p.position, site.middle) < 60, at(p.position));
  });

  it("puts back what was razed, and gets plates again", async () => {
    await lua(`local s = game.surfaces.nauvis
      for _, e in pairs(s.find_entities_filtered{ force = "player", area = { { 285, -220 }, { 307, -200 } } }) do if e.type ~= "character" then e.destroy() end end
      for _, e in pairs(s.find_entities_filtered{ force = "player", name = "iron-chest", area = { { 0, 0 }, { 60, 60 } } }) do e.clear_items_inside() end
      local c = s.find_entity("steel-chest", { 0.5, 20.5 }) c.insert{ name = "iron-plate", count = 2000 } c.insert{ name = "steel-plate", count = 200 }
      storage.own.clear_items_inside()`);
    await p.survey();
    assert.ok(p.missing([...site.outpost!.rows.flat(), ...site.outpost!.guard]).length > 10);
    const brought = await trip(p, new Factory(p, site), site);
    assert.deepEqual(await absent(), []);
    assert.ok(brought >= 1000, `${brought} plates brought`);
  });

  it("makes steel of the plates that are more than a load, and brings it home the next time", async () => {
    const steelAtHome = async () => (await p.survey()).filter((e) => CHESTS.some((c) => at(c) === at(e))).reduce((sum, e) => sum + (e.holds?.["steel-plate"] ?? 0), 0);
    const chests = site.outpost!.rows.flat().filter((e) => e.name === "iron-chest").slice(0, 5);
    // Home has two chests, and a load fills them.
    const emptyHome = 'for _, e in pairs(game.surfaces.nauvis.find_entities_filtered{ force = "player", name = "iron-chest", area = { { 0, 0 }, { 60, 60 } } }) do e.clear_items_inside() end';
    await lua(`local s = game.surfaces.nauvis
      ${emptyHome}
      for _, at in pairs(helpers.json_to_table('${JSON.stringify(chests.map((e) => [e.x, e.y]))}')) do s.find_entity("iron-chest", at).insert{ name = "iron-plate", count = 3200 } end
      storage.own.clear_items_inside()`);
    await p.survey();
    await trip(p, new Factory(p, site), site);
    await p.wait(300);
    await lua(emptyHome);
    await p.survey();
    await trip(p, new Factory(p, site), site);
    assert.ok((await steelAtHome()) >= 100, `${await steelAtHome()} steel came home`);
  });

  it("brings what is at hand home when a trip was broken off", async () => {
    await lua(`storage.own.clear_items_inside() storage.own.teleport({ ${FIELD.x}, ${FIELD.y + 40} })
      for _, e in pairs(game.surfaces.nauvis.find_entities_filtered{ force = "player", name = "iron-chest", area = { { 0, 0 }, { 60, 60 } } }) do e.clear_items_inside() end`);
    p.position = { x: FIELD.x, y: FIELD.y + 40 };
    await give({ "iron-plate": 1000 });
    await comeHome(p, site);
    assert.equal(await atHome(), 900);
  });

  it("adds a load to chests that hold some already", async () => {
    await lua('storage.own.clear_items_inside()');
    await give({ "iron-plate": 700 });
    assert.equal(await store(p, site), 700);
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
