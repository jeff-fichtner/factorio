import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { connectOwnGame, tool } from "./game.ts";

let client: Client;
let data: string;
let port: number;
const call = (name: string, args: Record<string, unknown> = {}) => tool(client, name, args);
const lua = (code: string) => call("lua", { code });

before(async () => {
  // With an accent, as a user's name in a path may have.
  ({ client, data, port } = await connectOwnGame("own-gamé"));
});

after(async () => {
  try {
    await call("stop_game", { discard: true });
  } finally {
    await client.close();
  }
});

describe("starting and stopping", () => {
  it("says plainly that no game runs, and which saves there are", async () => {
    assert.equal((await call("game_status")).state, "not running");
    assert.deepEqual(await call("saves"), []);
    await assert.rejects(call("start_game", { save: "nope", window: false }), /no save named nope; there are: none/);
    await assert.rejects(call("state"), /the AI's own game is not running/);
  });

  it("takes data-stage changes before the first game", async () => {
    await call("data_stage", { action: "set", name: "early", code: "local a = 1" });
    assert.deepEqual((await call("data_stage", { action: "list" })).written.map((c: { name: string }) => c.name), ["early"]);
  });

  it("makes a new game from a seed, a preset and settings, with a character that has freeplay's start", async () => {
    const made = await call("new_game", {
      name: "first", window: false, seed: 777, preset: "rail-world",
      map_gen_settings: { peaceful_mode: true }, map_settings: { difficulty_settings: { technology_price_multiplier: 2 }, pollution: { enabled: false } },
    });
    assert.equal(made.state, "running");
    assert.equal(made.seed, 777);
    assert.deepEqual(await lua("return { game.difficulty_settings.technology_price_multiplier, game.map_settings.pollution.enabled, game.surfaces.nauvis.peaceful_mode, game.map_settings.enemy_expansion.enabled }"), [2, false, true, false]);
    const state = await call("state");
    assert.equal(state.inventory["burner-mining-drill"], 1);
    assert.equal(state.wearing.guns.pistol, 1);
    assert.deepEqual((await call("saves")).map((s: { name: string }) => s.name), ["first"]);
  });

  it("says a preset does not exist in the game's own words", async () => {
    await call("stop_game", { discard: true });
    await assert.rejects(call("new_game", { name: "other", window: false, preset: "nonsense" }), /Preset "nonsense" doesn't exist/);
    await call("start_game", { save: "first", window: false });
  });

  it("does not start where something else listens on its port, and asks it nothing", async () => {
    await call("stop_game", { discard: true });
    // Until the stopped game's port is let go.
    await new Promise((r) => setTimeout(r, 1_000));
    let asked = 0;
    const other = createSocket("udp4").on("message", () => { asked += 1; });
    await new Promise<void>((done) => other.bind(port, "127.0.0.1", done));
    try {
      await assert.rejects(call("start_game", { save: "first", window: false }), /something else listens on port/);
      await assert.rejects(call("lua", { code: "return 1" }), /not running/);
      assert.equal(asked, 0);
    } finally {
      await new Promise<void>((done) => other.close(() => done()));
    }
    await call("start_game", { save: "first", window: false });
  });

  it("keeps the running game when the save to load does not exist", async () => {
    await assert.rejects(call("load_game", { save: "nope", window: false, discard: true }), /no save named nope/);
    assert.equal((await call("game_status")).state, "running");
  });

  it("answers a save written over itself only once the new one is there", async () => {
    await call("save_game", { name: "twice" });
    await call("wait", { seconds: 5, speed: 100 });
    const { tick } = await call("save_game", { name: "twice" });
    const loaded = await call("load_game", { save: "twice", window: false, discard: true });
    assert.ok(loaded.game.tick >= tick, `${loaded.game.tick} is before ${tick}`);
  });

  it("does not start a second game over the running one", async () => {
    await assert.rejects(call("start_game", { save: "first", window: false }), /already running/);
  });

  it("stops only when told what becomes of the unsaved game", async () => {
    await assert.rejects(call("stop_game"), /say what becomes of the running game/);
    assert.equal((await call("game_status")).state, "running");
  });

  it("says that a game which is up does not answer", async () => {
    await lua("game.tick_paused = true");
    const status = await call("game_status");
    assert.equal(status.state, "not answering");
    await call("load_game", { save: "first", window: false, discard: true });
  });

  it("says a game that ended by itself crashed, and starts it again", async () => {
    process.kill((await call("game_status")).pid);
    await new Promise((r) => setTimeout(r, 500));
    const status = await call("game_status");
    assert.equal(status.state, "crashed");
    assert.ok(status.last_log_lines.length > 0);
    assert.equal((await call("start_game", { save: "first", window: false })).state, "running");
  });

  it("leaves alone a game in its folder that it did not start", async () => {
    const file = join(data, "started.json");
    const started = readFileSync(file, "utf8");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(started), started_at: "2000-01-01T00:00:00Z" }));
    try {
      assert.equal((await call("game_status")).state, "taken");
      await assert.rejects(call("stop_game", { discard: true }), /not started by these tools/);
    } finally {
      writeFileSync(file, started);
    }
    assert.equal((await call("game_status")).state, "running");
  });
});

describe("the character", () => {
  it("has its hand crafts counted as produced, which unlocks what waits for them", async () => {
    await lua(`local c = storage.own
      c.force.technologies["steam-power"].researched = true
      c.force.technologies["electronics"].researched = true
      c.insert{name="electronic-circuit", count=10} c.insert{name="iron-gear-wheel", count=10} c.insert{name="transport-belt", count=4}`);
    assert.deepEqual(await call("craft", { recipe: "lab" }), { started: 1 });
    await call("wait", { seconds: 60, speed: 20, until: { research: "automation-science-pack" } });
    assert.equal(await lua('return storage.own.force.technologies["automation-science-pack"].researched'), true);
    assert.equal(await lua('return storage.own.force.get_item_production_statistics("nauvis").get_input_count("lab")'), 1);
  });

  it("gathers from nature at any speed, one thing after another", async () => {
    await call("speed", { speed: 30 });
    for (const item of ["wood", "stone", "coal"]) {
      const { done, gained } = await call("gather", { item, count: 5, radius: 400, wait: 30 });
      assert.equal(done, true, `${item}: ${gained}`);
    }
    await call("speed", { speed: 1 });
  });

  it("comes back at spawn after dying, its things left in a corpse", async () => {
    await lua('storage.own.die("enemy")');
    await assert.rejects(call("state"), /the character is dead and comes back/);
    await call("save_game", { name: "dead" });
    assert.match((await call("load_game", { save: "dead", window: false, discard: true })).character.how, /dead, and comes back at tick/);
    assert.equal((await call("run", { action: "start", name: "from the dead", fair: false })).on, true);
    await call("run", { action: "end" });
    await call("wait", { seconds: 11, speed: 20, stop_when_attacked: false });
    const state = await call("state");
    assert.equal(state.deaths, 1);
    assert.equal(state.inventory.wood, undefined);
    assert.equal(state.wearing.guns.pistol, 1);
    assert.equal((await call("find", { type: "character-corpse", radius: 500 })).count, 1);
  });
});

describe("speed", () => {
  it("comes back after a wait that is cancelled", async () => {
    const { id } = await call("wait", { seconds: 80_000, speed: 100, wait: 1 });
    assert.equal(await lua("return game.speed"), 100);
    await call("cancel", { id });
    assert.equal(await lua("return game.speed"), 1);
  });

  it("refuses to wait for what cannot come about, and the game goes on", async () => {
    await assert.rejects(call("wait", { seconds: 5, until: { have: { "iron-plates": 1 } } }), /no item named iron-plates/);
    await assert.rejects(call("wait", { seconds: 5, until: { holds: { "iron-plate": 1 } } }), /holds needs the entity/);
    assert.equal((await call("game_status")).state, "running");
  });

  it("slows down when nobody asks anything, and comes back with the next request", async () => {
    await call("speed", { speed: 10, idle_after: 1, idle_speed: 0.05 });
    const slow = async () => {
      const before = await lua("return game.tick");
      await new Promise((r) => setTimeout(r, 3_000));
      return (await lua("return game.tick")) - before;
    };
    // At speed 10 three seconds are 1800 ticks; held after one of them, about 600.
    assert.ok((await slow()) < 1_000);
    await call("speed", { speed: 1, idle_after: 0 });
  });
});

describe("a fair run", () => {
  it("refuses what a player could not do, says so, and keeps reading open", async () => {
    await call("run", { action: "start", name: "honest", fair: true });
    for (const [name, args] of [
      ["lua", { code: "return 1" }],
      ["set", { target: "game", path: ["speed"], value: 2 }],
      ["call", { target: "game", path: ["surfaces", "nauvis"], method: "create_entity", args: [{ name: "steel-chest", position: [0, 0] }] }],
      ["place_build", { build: "steam-power", mode: "instant", radius: 400 }],
      ["craft", { recipe: "iron-gear-wheel", player: 1 }],
      ["data_stage", { action: "set", name: "x", code: "local a = 1" }],
    ] as const) {
      await assert.rejects(call(name, args), /refused: the run honest is played fairly/, name);
    }
    assert.equal(await call("get", { target: "game", path: ["speed"] }), 1);
    assert.ok((await call("call", { target: "game", path: ["surfaces", "nauvis"], method: "count_entities_filtered", args: [{ type: "tree" }] })) > 0);
  });

  it("goes on after saving, stopping and loading, and has on its record a change made to the prototypes in between", async () => {
    await call("save_game", { name: "honest" });
    await call("stop_game", { discard: true });
    await call("data_stage", { action: "set", name: "early", code: "local a = 2" });
    const started = await call("start_game", { save: "honest", window: false });
    assert.equal(started.game.fair_run, "honest");
    const run = await call("run", { action: "status" });
    assert.deepEqual([run.fair, run.refused.lua, run.refused.set, run.refused.call, run.refused.place], [true, 1, 1, 1, 1]);
    assert.equal(run.changed[0].now.data_change_codes.early, "local a = 2");
    // The same version of the mod with another file in it.
    writeFileSync(join(data, "mods", "live-link", "extra.lua"), "-- another\n");
    const again = await call("run", { action: "status" });
    assert.equal(again.changed.at(-1).mod_files, again.mod_files);
    assert.notEqual(again.mod_files, run.mod_files);
    assert.ok(run.before.beyond_a_player.lua > 0, "what was done before the run is on its record");
    await assert.rejects(call("lua", { code: "return 1" }), /played fairly/);
  });

  it("has its save refused for editing", async () => {
    await assert.rejects(call("edit_save", { save: "honest", as: "edited", code: "return 1" }), /has the fair run honest on/);
    assert.equal(existsSync(join(data, "saves", "edited.zip")), false);
  });

  it("opens everything again once it ends, and leaves its lines in the library's records", async () => {
    const ended = await call("run", { action: "end" });
    assert.equal(ended.refused.lua, 2);
    assert.equal(await lua("return 1"), 1);
    const events = readFileSync(join(data, "library", "records.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.kind === "run").map((r) => r.event);
    assert.deepEqual(events, ["started", "ended", "started", "loaded", "ended"]);
  });
});

describe("a save's file", () => {
  it("is read without the game: its parts, and the text of a plain one", async () => {
    const { parts } = await call("read_save", { save: "first" });
    assert.equal(parts.find((p: { part: string }) => p.part === "control.lua").plain, true);
    assert.equal(parts.find((p: { part: string }) => p.part === "level.dat0").plain, false);
    assert.match((await call("read_save", { save: "first", part: "control.lua" })).text, /freeplay/);
    await assert.rejects(call("read_save", { save: "first", part: "level.dat0" }), /binary/);
  });

  it("is changed in a copy: the script in the file itself, the map by the game", async () => {
    const { text } = await call("read_save", { save: "first", part: "control.lua" });
    await call("edit_save", {
      save: "first", as: "changed",
      parts: { "control.lua": `${text}\nscript.on_nth_tick(7, function() storage.ran = true end)\n` },
      code: 'local s = game.surfaces.nauvis return s.create_entity{name="steel-chest", position=s.find_non_colliding_position("steel-chest", {5, 5}, 50, 1), force="player"}.insert{name="coal", count=77}',
    });
    await call("load_game", { save: "changed", window: false, discard: true });
    const chest = await call("find", { name: "steel-chest", near: { x: 5, y: 5 }, radius: 60 });
    assert.equal(chest.count, 1);
    assert.match((await call("read_save", { save: "changed", part: "control.lua" })).text, /storage\.ran = true/);
    assert.doesNotMatch((await call("read_save", { save: "first", part: "control.lua" })).text, /storage\.ran/);
  });

  it("is changed twice at once without the two meeting", async () => {
    const answers = await Promise.all(["one", "two"].map((as) => call("edit_save", { save: "first", as, code: `storage.which = "${as}" return storage.which` }).catch((e: Error) => e)));
    assert.deepEqual(answers.map((a) => a.save ?? a), ["one", "two"]);
    await call("load_game", { save: "two", window: false, discard: true });
    assert.equal(await lua('return storage.which == "two"'), true);
  });

  it("is refused where its new script does not load, and nothing is written", async () => {
    await assert.rejects(call("edit_save", { save: "first", as: "broken", parts: { "control.lua": "this is not Lua" } }), /does not load/);
    assert.equal(existsSync(join(data, "saves", "broken.zip")), false);
  });
});

describe("the opening book, over several games", () => {
  it("keeps the steps of two new games on one map apart, and knows each again when it is loaded", async () => {
    const state = (await call("game_status")).state;
    if (state === "running") {
      await call("stop_game", { discard: true });
    }
    const next = async () => (await call("book", { action: "next" })).step;
    await call("new_game", { name: "map-one", window: false, seed: 4242 });
    await call("place_build", { build: "burner-coal-pair", mode: "instant", radius: 400, opening: "burner-start", step: 0 });
    assert.equal(await next(), 1);
    await call("stop_game", { save_as: "map-one" });
    await call("new_game", { name: "map-two", window: false, seed: 4242 });
    assert.equal(await next(), 0);
    await call("load_game", { save: "map-one", window: false, discard: true });
    assert.equal(await next(), 1);
    const runs = (await call("book", { action: "list" })).openings[0].runs;
    assert.deepEqual(runs.map((r: { seed: number; done: number }) => [r.seed, r.done]), [[4242, 1]]);
  });
});
