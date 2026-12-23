import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { resolve } from "node:path";
import { GameError, Link } from "../src/link.ts";
import { connectServer, startGame, type TestGame } from "./game.ts";

type Obj = { $object: string; $handle: number; [key: string]: unknown };

let game: TestGame;
let link: Link;

before(async () => {
  game = await startGame("live");
  link = new Link(game.port);
});

after(async () => {
  link?.close();
  await game?.stop();
});

const lua = (code: string, depth?: number) => link.request("lua", { code, depth });

describe("reading and changing anything", () => {
  it("answers a ping with the protocol and the tick", async () => {
    const answer = (await link.request("ping")) as { protocol: string; tick: number; version: string };
    assert.equal(answer.protocol, "LL1");
    assert.equal(answer.version, "0.3.0");
    assert.ok(answer.tick > 0);
  });

  it("runs an expression and a block with return", async () => {
    assert.equal(await lua('game.forces.player.technologies["electronics"].researched'), true);
    assert.equal(await lua("local n = 0 for _ in pairs(prototypes.recipe) do n = n + 1 end return n"), 217);
  });

  it("describes game objects as handles that later requests can use", async () => {
    const player = (await link.request("get", { target: "game", path: ["players", 1] })) as Obj;
    assert.equal(player.$object, "LuaPlayer");
    const viaHandle = await link.request("call", { target: { $handle: player.$handle }, method: "get_item_count", args: ["iron-plate"], arg_count: 1 });
    assert.equal(viaHandle, await lua('game.players[1].get_item_count("iron-plate")'));
    assert.equal(await lua(`h(${player.$handle}).index`), 1);
  });

  it("sets a value by path", async () => {
    await link.request("set", { target: "game", path: ["forces", "player", "manual_mining_speed_modifier"], value: 0.5 });
    assert.equal(await link.request("get", { target: "game", path: ["forces", "player", "manual_mining_speed_modifier"] }), 0.5);
  });

  it("sends answers larger than one packet whole, multibyte text included", async () => {
    assert.equal(((await lua('string.rep("x", 50000)')) as string).length, 50000);
    assert.equal(await lua('string.rep("é", 9000)'), "é".repeat(9000));
  });

  it("reports the game's errors with the message", async () => {
    await assert.rejects(link.request("get", { target: "game", path: ["no_such_thing"] }), (e: Error) => e instanceof GameError && /no_such_thing/.test(e.message));
    await assert.rejects(lua("error('boom')"), (e: Error) => e instanceof GameError && /boom/.test(e.message));
    await assert.rejects(link.request("dance"), (e: Error) => e instanceof GameError && /no op named dance/.test(e.message));
  });

  it("records watched events until they are taken", async () => {
    await link.request("watch", { events: ["on_research_started"] });
    await link.request("call", { target: "game", path: ["forces", "player"], method: "add_research", args: ["automation"], arg_count: 1 });
    const { events } = (await link.request("events")) as { events: { event: string; data: { research: Obj } }[] };
    const started = events.find((e) => e.event === "on_research_started");
    assert.ok(started, JSON.stringify(events));
    assert.equal(started.data.research.name, "automation");
    await link.request("unwatch", { events: ["on_research_started"] });
  });
});

describe("acting as the player", () => {
  // Hosted, the save's player is offline and has no character on the map: the tasks drive one made here.
  let character: { $handle: number };
  before(async () => {
    character = (await lua('local p = game.players[1].position return game.surfaces.nauvis.create_entity{name="character", position={p.x, p.y}, force="player"}')) as Obj;
  });

  it("builds from the inventory, using the item up", async () => {
    const before = (await lua('game.players[1].get_item_count("small-electric-pole")')) as number;
    const at = (await lua("game.players[1].position")) as { x: number; y: number };
    const answer = (await link.request("build", { item: "small-electric-pole", position: { x: at.x + 3, y: at.y + 3 } })) as { built: Obj };
    assert.equal(answer.built.name, "small-electric-pole");
    assert.equal(await lua('game.players[1].get_item_count("small-electric-pole")'), before - 1);
  });

  it("says that what it was to walk to is gone", async () => {
    const chest = (await lua('local p = game.players[1].position return game.surfaces.nauvis.create_entity{name="iron-chest", position={p.x + 6, p.y + 6}, force="player"}')) as Obj;
    await lua(`h(${chest.$handle}).destroy()`);
    await assert.rejects(link.request("walk_to", { character, position: { $handle: chest.$handle } }), (e: Error) => e instanceof GameError && /the entity is gone/.test(e.message));
  });

  it("places a ghost at no cost", async () => {
    const at = (await lua("game.players[1].position")) as { x: number; y: number };
    const answer = (await link.request("build", { item: "stone-furnace", position: { x: at.x - 4, y: at.y - 4 }, ghost: true })) as { ghost: Obj };
    assert.equal(answer.ghost.name, "entity-ghost");
  });

  it("starts hand-crafting", async () => {
    assert.deepEqual(await link.request("craft", { recipe: "iron-gear-wheel", count: 2 }), { started: 2 });
  });

  it("walks to a position", async () => {
    const at = (await lua(`h(${character.$handle}).position`)) as { x: number; y: number };
    const goal = { x: at.x + 6, y: at.y };
    const { task } = (await link.request("walk_to", { character, position: goal })) as { task: number };
    const state = await until(task, 20_000);
    assert.equal(state.status, "done", JSON.stringify(state));
    assert.ok(state.seconds >= 0 && state.seconds < 20, JSON.stringify(state));
    const now = (await lua(`h(${character.$handle}).position`)) as { x: number; y: number };
    assert.ok(Math.hypot(now.x - goal.x, now.y - goal.y) <= 1.5, JSON.stringify(now));
  });

  it("mines what is under the player until it has the count", async () => {
    const ore = (await lua(`local c = h(${character.$handle}) return c.surface.find_entities_filtered{type="resource", position=c.position, radius=2, limit=1}[1]`)) as Obj;
    const { task } = (await link.request("mine", { character, entity: { $handle: ore.$handle }, count: 2 })) as { task: number };
    const state = await until(task, 20_000);
    assert.equal(state.status, "done", JSON.stringify(state));
    assert.ok((state.detail as { gained: number }).gained >= 2);
  });
  it("mines by position the ore it stands on, not itself", async () => {
    const ore = (await lua(`local c = h(${character.$handle}) local best, d for _, e in pairs(c.surface.find_entities_filtered{type="resource", position=c.position, radius=2}) do local x = (e.position.x - c.position.x)^2 + (e.position.y - c.position.y)^2 if d == nil or x < d then best, d = e, x end end return best`)) as Obj & { position: { x: number; y: number } };
    await lua(`h(${character.$handle}).teleport({${ore.position.x} + 0.1, ${ore.position.y} - 0.1})`);
    const { task } = (await link.request("mine", { character, position: ore.position, count: 1 })) as { task: number };
    const state = await until(task, 10_000);
    assert.equal(state.status, "done", JSON.stringify(state));
  });

  it("will not mine ore that a building stands on, and leaves the building", async () => {
    const drill = (await lua(`local c = h(${character.$handle}) local ore = c.surface.find_entities_filtered{name="iron-ore", position=c.position, radius=20}
      for _, o in pairs(ore) do if c.surface.can_place_entity{name="burner-mining-drill", position=o.position, force="player"} then return c.surface.create_entity{name="burner-mining-drill", position=o.position, force="player"} end end
      error("no free iron ore near the character")`)) as Obj;
    const ore = (await lua(`h(${drill.$handle}).surface.find_entities_filtered{name="iron-ore", position=h(${drill.$handle}).position, radius=0.75, limit=1}[1]`)) as Obj;
    await lua(`local p = h(${drill.$handle}).position return h(${character.$handle}).teleport({p.x, p.y + 1.6})`);
    const { task } = (await link.request("mine", { character, entity: { $handle: ore.$handle } })) as { task: number };
    const state = await until(task, 10_000);
    assert.equal(state.status, "failed", JSON.stringify(state));
    assert.deepEqual(state.detail, { reason: "something else is on top of it", on_top: "burner-mining-drill" });
    assert.equal(await lua(`h(${drill.$handle}).valid`), true);
  });
});

describe("the MCP server", () => {
  it("lists its tools and reaches the game through them", async () => {
    const { client } = await connectServer(game);
    try {
      const names = (await client.listTools()).tools.map((t) => t.name).sort();
      assert.deepEqual(names, [
        "api", "blueprint", "book", "build", "build_ghosts", "build_inserter", "build_status", "builds", "call", "cancel", "configure", "copy_save", "craft",
        "data_stage", "drive", "edit_save", "equip", "events", "fight", "find", "fit_build", "game_status", "gather", "get", "inspect", "launch_rocket",
        "lay", "load_game", "lua", "mine", "new_game", "pick_up", "ping", "place_build", "put", "read_save", "release", "reload", "repair", "research",
        "restart_game", "rotate", "run", "save_build", "save_game", "saves", "screenshot", "set", "speed", "start_game", "state", "stop_game", "survey", "take",
        "task", "terrain", "unwatch", "use_item", "wait", "walk_to", "watch",
      ]);
      const ping = (await client.callTool({ name: "ping", arguments: {} })) as { content: { text: string }[] };
      assert.match(ping.content[0]!.text, /"protocol": "LL1"/);
      const doc = (await client.callTool({ name: "api", arguments: { query: "LuaPlayer.begin_crafting" } })) as { content: { text: string }[] };
      assert.match(doc.content[0]!.text, /LuaControl\.begin_crafting/);
    } finally {
      await client.close();
    }
  });

  it("refuses to start without its settings, naming the one missing", () => {
    const run = spawnSync(process.execPath, [resolve(import.meta.dirname, "..", "src", "server.ts")], {
      env: { ...process.env, FACTORIO_LIVE_PORT: "", FACTORIO_SCRIPT_OUTPUT: "x", FACTORIO_INSTALL: "x" },
      encoding: "utf8",
    });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /FACTORIO_LIVE_PORT is not set/);
  });
});

async function until(task: number, timeoutMs: number): Promise<{ status: string; seconds: number; detail?: unknown }> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const state = (await link.request("task", { task })) as { status: string; seconds: number; detail?: unknown };
    if (state.status !== "running" || Date.now() > end) {
      return state;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
}
