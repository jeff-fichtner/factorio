import assert from "node:assert/strict";
import { appendFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { host, plain, prepare, run, type GuideGame } from "./guide-game.ts";

type At = { x: number; y: number };
type Task = { key: string; kind: string; title: unknown; detail?: unknown; why?: unknown; purpose?: unknown; needs?: [string, number][]; at?: At };

const SAVE = resolve(process.env.FACTORIO_TEST_SAVE!);
const PACKS = ["automation-science-pack", "logistic-science-pack", "chemical-science-pack", "production-science-pack", "utility-science-pack"];

let game: GuideGame;
before(async () => {
  game = await host("guide", SAVE);
});
after(async () => {
  await game?.stop();
});

const now = async (): Promise<{ tasks: Task[]; facts: any }> => {
  const { tasks, facts } = await game.lua('return remote.call("guide", "now")');
  return { tasks: Object.values(tasks), facts };
};

/** A group of machines, all working unless told otherwise. */
const group = (machine: string, n: number, capacity: number, more: Record<string, unknown> = {}) => ({
  machine, n, capacity, at: { working: { x: 10, y: 0 } }, missing: {}, working: n, slow: 0, nopower: 0, nofuel: 0, starved: 0, full: 0, dry: 0, other: 0, ...more,
});
const idle = (state: string, n: number, more: Record<string, unknown> = {}) => ({ working: 0, [state]: n, at: { [state]: { x: 40, y: 0 } }, ...more });

/** A factory in green science where nothing is wrong: every part of red and green is made, 8 labs work, power to spare. */
function sound(more: Record<string, unknown> = {}): Record<string, any> {
  const done: Record<string, boolean> = {};
  for (const tech of ["steam-power", "electronics", "automation-science-pack", "automation", "gun-turret", "electric-mining-drill", "logistics", "logistic-science-pack", "steel-processing", "radar", "military", "physical-projectile-damage-1"]) {
    done[tech] = true;
  }
  return {
    recipes: {
      "iron-plate": group("stone-furnace", 48, 900), "copper-plate": group("stone-furnace", 24, 450), "iron-gear-wheel": group("assembling-machine-1", 4, 240),
      "copper-cable": group("assembling-machine-1", 3, 360), "electronic-circuit": group("assembling-machine-1", 2, 120), inserter: group("assembling-machine-1", 1, 60),
      "transport-belt": group("assembling-machine-1", 1, 120), "automation-science-pack": group("assembling-machine-1", 8, 48), "logistic-science-pack": group("assembling-machine-1", 8, 40),
    },
    drills: { "iron-ore": group("electric-mining-drill", 30, 900, { chunks: { "0,0": true } }), "copper-ore": group("electric-mining-drill", 15, 450, { chunks: { "1,0": true } }), coal: group("electric-mining-drill", 5, 150, { chunks: { "2,0": true } }) },
    idle: {}, labs: { n: 8, working: 8, with: Object.fromEntries(PACKS.map((p) => [p, 8])), packs: {}, at: { x: 0, y: 20 } }, dry: 0, pumps: 1, pump_at: { x: 0, y: 40 }, radars: 0,
    power: { engines: 8, capacity: 7_200_000, output: 4_000_000, boilers: 4, cold: 0, solar: 0, nopower: 0, starved: 0, at: { x: 0, y: 30 } },
    turrets: [], stock: {}, bag: {}, cells: { "0,0": [0, 0], "1,0": [1, 0] }, middle: { x: 32, y: 16 },
    research: { name: "automation-2", count: 40, seconds: 15, progress: 0.25, packs: [{ name: PACKS[0], amount: 1 }, { name: PACKS[1], amount: 1 }] }, queue: ["automation-2"],
    done, made: { "iron-ore": 400, "copper-ore": 200, coal: 60 }, total: {}, evolution: 0.05, enemies: true, rockets: 0, tick: 500_000, losses: [], surveyed: true, dark: [0, 50], nests: [],
    patches: [
      { name: "iron-ore", amount: 900_000, x: 10, y: 10, chunks: { "0,0": true } }, { name: "copper-ore", amount: 900_000, x: 40, y: 10, chunks: { "1,0": true } },
      { name: "coal", amount: 900_000, x: 70, y: 10, chunks: { "2,0": true } }, { name: "stone", amount: 900_000, x: -70, y: 10, chunks: { "-3,0": true } }, { name: "crude-oil", amount: 5, x: 400, y: 0, chunks: { "12,0": true } },
    ],
    ...more,
  };
}

const judge = async (facts: unknown): Promise<Task[]> =>
  Object.values(await game.lua(`return remote.call("guide", "judge", helpers.json_to_table([==[${JSON.stringify(facts)}]==]))`));
const titles = (tasks: Task[]) => tasks.map((t) => plain(t.title));

describe("what it says in a situation", () => {
  it("looks to the next pack when science flows and nothing threatens", async () => {
    const tasks = await judge(sound());
    assert.deepEqual([...new Set(tasks.map((t) => t.kind))], ["rocket"]);
    assert.equal(plain(tasks[0]!.purpose), "Blue science, the way to rocket parts");
  });

  it("says what to research when nothing is, on the way to the silo", async () => {
    const tasks = await judge(sound({ research: undefined, queue: [] }));
    assert.equal(tasks[0]!.key, "research:automation-2");
  });

  it("sends packs that lie in chests to the labs", async () => {
    const facts = sound({ stock: { [PACKS[1]!]: { n: 170, most: 170, at: { x: 5, y: 5 } } } });
    facts.labs.with = { [PACKS[0]!]: 8 };
    facts.labs.working = 0;
    assert.deepEqual(titles(await judge(facts)).slice(0, 1), ["Get logistic science pack to lab"]);
  });

  it("follows a pack that is short down to what is really missing", async () => {
    const facts = sound();
    facts.labs.with = { [PACKS[0]!]: 8 };
    Object.assign(facts.recipes["logistic-science-pack"], idle("starved", 8, { missing: { inserter: 8 } }));
    Object.assign(facts.recipes.inserter, idle("starved", 1, { missing: { "electronic-circuit": 1 } }));
    delete facts.recipes["electronic-circuit"];
    const [first] = await judge(facts);
    assert.equal(first!.key, "setup:electronic-circuit");
    assert.equal(plain(first!.why), "For inserter, for logistic science pack.");
  });

  it("asks for more of what runs flat out, and for power before anything that needs it", async () => {
    const facts = sound();
    facts.labs.with = { [PACKS[0]!]: 8 };
    facts.recipes["logistic-science-pack"] = group("assembling-machine-1", 2, 10);
    assert.equal((await judge(facts))[0]!.key, "add:logistic-science-pack");
    Object.assign(facts.drills["iron-ore"], { working: 0, slow: 30 });
    assert.equal((await judge(facts))[0]!.key, "add:steam-engine");
    facts.power.nopower = 4;
    facts.power.nopower_at = { x: 3, y: 3 };
    assert.equal(titles(await judge(facts))[0], "Wire up 4 × steam engine");
  });

  it("names the product that stops a refinery", async () => {
    const facts = sound();
    for (const tech of ["oil-gathering", "oil-processing", "fluid-handling", "sulfur-processing", "advanced-oil-processing", "plastics", "advanced-circuit", "chemical-science-pack", "engine", "automation-2"]) {
      facts.done[tech] = true;
    }
    facts.research = { name: "low-density-structure", count: 300, seconds: 45, progress: 0, packs: [{ name: PACKS[2], amount: 1 }] };
    facts.queue = ["low-density-structure"];
    facts.labs.with = {};
    facts.drills["crude-oil"] = group("pumpjack", 5, 300);
    facts.recipes["chemical-science-pack"] = group("assembling-machine-2", 6, 20, idle("starved", 6, { missing: { sulfur: 6 } }));
    facts.recipes.sulfur = group("chemical-plant", 1, 60, idle("starved", 1, { missing: { "petroleum-gas": 1 } }));
    facts.recipes["advanced-oil-processing"] = group("oil-refinery", 3, 36, idle("full", 3, { blocked: "heavy-oil" }));
    assert.equal(titles(await judge(facts))[0], "Use up heavy oil");
  });

  it("puts an attack before science, and no safety at all where there are no enemies", async () => {
    const losses = [{ tick: 499_000, name: "stone-furnace", turret: false, x: 60, y: 0 }];
    const nests = [{ x: 120, y: 16, spawners: 3, worms: 1, smoke: true, edge: { x: 48, y: 16 }, far: 72 }];
    const attacked = await judge(sound({ losses, nests }));
    assert.equal(attacked[0]!.kind, "now");
    assert.deepEqual(attacked[0]!.at, { ...losses[0] });
    const calm = await judge(sound({ nests }));
    assert.equal(titles(calm)[0], "Put 2 × gun turret on the east side");
    assert.ok((await judge(sound({ losses, nests, enemies: false }))).every((t) => t.kind !== "now" && t.kind !== "safety"));
  });

  it("takes a turret lost at a nest far off for no attack", async () => {
    const lost = { tick: 499_000, name: "gun-turret", turret: true, x: 900, y: 0 };
    assert.ok((await judge(sound({ losses: [lost] }))).every((t) => t.kind !== "now"));
    assert.equal((await judge(sound({ losses: [{ ...lost, x: 60 }] })))[0]!.kind, "now");
  });

  it("asks for pumpjacks by what a well gives, on wells that are free, and else for a new field", async () => {
    const facts = sound();
    for (const tech of ["oil-gathering", "oil-processing", "fluid-handling", "sulfur-processing", "plastics", "advanced-circuit", "chemical-science-pack", "engine", "automation-2"]) {
      facts.done[tech] = true;
    }
    facts.research = { name: "low-density-structure", count: 300, seconds: 45, progress: 0, packs: [{ name: PACKS[2], amount: 1 }] };
    facts.queue = ["low-density-structure"];
    facts.labs.with = {};
    facts.recipes["chemical-science-pack"] = group("assembling-machine-2", 6, 20, idle("starved", 6, { missing: { sulfur: 6 } }));
    facts.recipes.sulfur = group("chemical-plant", 1, 60, idle("starved", 1, { missing: { "petroleum-gas": 1 } }));
    facts.recipes["basic-oil-processing"] = group("oil-refinery", 3, 36, idle("starved", 3, { missing: { "crude-oil": 3 } }));
    facts.drills["crude-oil"] = group("pumpjack", 1, 60, { chunks: { "12,0": true } });
    const [more] = await judge(facts);
    assert.equal(more!.key, "add:crude-oil");
    assert.deepEqual(more!.needs, [["pumpjack", 4]], "the field has five wells");
    facts.drills["crude-oil"] = group("pumpjack", 5, 60, { chunks: { "12,0": true } });
    assert.equal((await judge(facts))[0]!.key, "scout:crude-oil");
    facts.patches.push({ name: "crude-oil", amount: 8, x: -300, y: 0, chunks: { "-10,0": true } });
    assert.equal((await judge(facts))[0]!.key, "setup:crude-oil");
    assert.equal(await game.lua('return prototypes.entity["crude-oil"].mineable_properties.products[1].amount * prototypes.entity.pumpjack.mining_speed * 60'), 600);
    facts.drills["crude-oil"] = group("pumpjack", 5, 12_000, { chunks: { "12,0": true } });
    assert.deepEqual((await judge(facts)).map((t) => t.key).filter((key) => /^(add|setup|scout):crude-oil/.test(key)), []);
  });

  it("takes a recipe for open when any of its technologies is done, and opens it by one on the way", async () => {
    const facts = sound();
    facts.labs.with = {};
    facts.research = { name: "production-science-pack", count: 100, seconds: 30, progress: 0, packs: [{ name: "production-science-pack", amount: 1 }] };
    facts.queue = ["production-science-pack"];
    const every: string[] = await game.lua("local out = {} for name in pairs(prototypes.technology) do out[#out + 1] = name end return out");
    facts.done = Object.fromEntries(every.filter((t) => !["rocket-silo", "circuit-network", "concrete", "electric-energy-distribution-1"].includes(t)).map((t) => [t, true]));
    const { science } = await game.lua(`return remote.call("guide", "lists", helpers.json_to_table([==[${JSON.stringify(facts)}]==]))`);
    assert.ok((Object.values(science) as Task[]).every((t) => !t.key.startsWith("research:")), "railway has opened iron sticks");
  });

  it("knows what the player carries: packs go to the lab, a silo is put down", async () => {
    const early = sound();
    early.done = { "steam-power": true, electronics: true, "automation-science-pack": true };
    early.recipes = { "iron-plate": early.recipes["iron-plate"], "copper-plate": early.recipes["copper-plate"] };
    early.research = { name: "automation", count: 10, seconds: 10, progress: 0, packs: [{ name: PACKS[0], amount: 1 }] };
    early.queue = ["automation"];
    early.labs.with = {};
    const keys = async (bag: Record<string, number>) => (await judge({ ...early, bag })).filter((t) => t.kind === "science").map((t) => t.key);
    assert.ok((await keys({})).includes("craft:automation-science-pack"));
    const carrying = await keys({ "automation-science-pack": 10 });
    assert.ok(carrying.includes("put:automation-science-pack") && !carrying.includes("craft:automation-science-pack"), carrying.join(" "));
    const every: string[] = await game.lua("local out = {} for name in pairs(prototypes.technology) do out[#out + 1] = name end return out");
    const late = sound({ research: undefined, queue: [], done: Object.fromEntries(every.map((name) => [name, true])), bag: { "rocket-silo": 1 } });
    assert.equal((await judge(late)).find((t) => t.kind === "rocket")!.key, "place:rocket-silo");
  });

  it("asks for magazines where turrets of the factory are empty, not for one left far away nor for one that shoots no magazines", async () => {
    const tasks = await judge(sound({ turrets: [{ name: "gun-turret", x: 60, y: 0, loaded: false }, { name: "gun-turret", x: 900, y: 0, loaded: false }, { name: "flamethrower-turret", x: 60, y: 8, loaded: false }] }));
    assert.equal(titles(tasks.filter((t) => t.kind === "safety"))[0], "Put magazines in 1 × gun turret");
  });

  it("warns of a patch that will not last to the rocket, once blue science is there, and sends him looking when none is known", async () => {
    const facts = sound();
    facts.patches[0].amount = 100_000;
    assert.ok((await judge(facts)).every((t) => t.kind !== "supply"));
    facts.done["chemical-science-pack"] = true;
    const known = { name: "iron-ore", amount: 8_000_000, x: 500, y: -300, chunks: { "15,-10": true } };
    const [open] = (await judge({ ...facts, patches: [...facts.patches, known] })).filter((t) => t.kind === "supply");
    assert.equal(open!.key, "next:iron-ore");
    assert.deepEqual([open!.at!.x, open!.at!.y], [500, -300]);
    const [look] = (await judge(facts)).filter((t) => t.kind === "supply");
    assert.equal(plain(look!.title), "Go and find iron ore");
    assert.match(plain(look!.detail), /first to the east, where the map is emptiest/);
  });

  it("goes from the silo to its parts to the launch, and then has nothing more to say of it", async () => {
    const facts = sound({ research: undefined, queue: [] });
    const silo = { parts: 40, ready: false, state: "starved", missing: { "rocket-fuel": 1 }, at: { x: 0, y: -40 } };
    const every: string[] = await game.lua("local out = {} for name in pairs(prototypes.technology) do out[#out + 1] = name end return out");
    facts.done = Object.fromEntries(every.map((name) => [name, true]));
    assert.ok((await judge(facts)).some((t) => t.key === "craft:rocket-silo" || t.kind === "rocket"));
    const stock = { "rocket-fuel": { n: 113, most: 113, at: { x: 1, y: 1 } } };
    assert.equal(titles((await judge({ ...facts, silo, stock })).filter((t) => t.kind === "rocket"))[0], "Get rocket fuel to rocket silo");
    assert.ok(titles(await judge({ ...facts, silo: { ...silo, ready: true } })).includes("Launch the rocket"));
    assert.ok((await judge({ ...facts, silo, rockets: 1 })).every((t) => t.kind !== "rocket" && t.kind !== "supply"));
  });
});

describe("what it knows", () => {
  it("counts a real factory, and begins with the research nobody has picked", async () => {
    const { tasks, facts } = await now();
    assert.deepEqual(titles(tasks), ["Research automation", "Build 2 × lab", "Craft 10 × automation science pack by hand"]);
    assert.equal(facts.drills["iron-ore"].n, await game.lua('local n = 0 for _, one in pairs(game.surfaces.nauvis.find_entities_filtered{ type = "mining-drill", force = "player" }) do if one.mining_target and one.mining_target.name == "iron-ore" then n = n + 1 end end return n'));
  });

  it("reaches the same by its own looks, a little each tick", async () => {
    await game.lua("game.speed = 50");
    for (let i = 0; i < 100 && Object.values(await game.lua('return remote.call("guide", "tasks")')).length === 0; i++) {
      await new Promise((done) => setTimeout(done, 100));
    }
    assert.equal(titles(Object.values(await game.lua('return remote.call("guide", "tasks")')))[0], "Research automation");
  });

  it("finds the factory from wherever the player stands when the guide is turned on", async () => {
    const { facts } = await now();
    const cells = Object.keys(facts.cells).length;
    await game.lua("game.players[1].teleport({ 3000, 0 })");
    const far = await now();
    await game.lua("game.players[1].teleport({ 16, -55 })");
    assert.equal(Object.keys(far.facts.cells).length, cells);
    assert.ok(cells > 0);
  });

  it("takes a radar that stands alone for no part of the factory", async () => {
    const { facts } = await now();
    await game.lua(`local s = game.surfaces.nauvis
      local at = s.find_non_colliding_position("radar", { 200, 200 }, 100, 1)
      s.create_entity{ name = "radar", position = at, force = "player", raise_built = true }`);
    const after = (await now()).facts;
    assert.equal(after.radars, facts.radars + 1);
    assert.deepEqual(after.cells, facts.cells);
  });

  it("knows nests the map shows, not one that settled where nobody looks nor one off the map", async () => {
    const places = await game.lua(`local s, f, out = game.surfaces.nauvis, game.forces.player, {}
      for _, wanted in ipairs({ true, false }) do
        for c in s.get_chunks() do
          if f.is_chunk_charted(s, c) == wanted and not f.is_chunk_visible(s, c) and not f.is_chunk_requested_for_charting(s, c) and math.max(math.abs(c.x), math.abs(c.y)) < 15 then
            local one = s.create_entity{ name = "biter-spawner", position = { c.x * 32 + 16, c.y * 32 + 16 }, force = "enemy" }
            if one then out[#out + 1] = { x = one.position.x, y = one.position.y } break end
          end
        end
      end return out`);
    assert.equal(places.length, 2, "a charted and an uncharted place");
    const { facts } = await now();
    const nests = Object.values(facts.nests) as At[];
    assert.equal(nests.length, 1, "the one nest the save's map shows");
    for (const place of places) {
      assert.ok(nests.every((n) => Math.hypot(n.x - place.x, n.y - place.y) > 32));
    }
  });
});

describe("the panel", () => {
  it("stands on the screen of the player, with counts from the bag, answers a click and gives way to the key", async () => {
    // Without a window the game connects a save's player only in a benchmark. A small mod writes down what is on the screen then.
    const { data, config } = prepare("guide-panel", ["guide"]);
    // The game lets no script raise a click or a key, so the copy of the guide under test hands out its own answers to them.
    appendFileSync(join(data, "mods", "guide", "control.lua"), `
      remote.add_interface("guide-hands", {
        click = function(event) script.get_event_handler(defines.events.on_gui_click)(event) end,
        bag = function() local n = 0 for _, count in pairs(remote.call("guide", "now").facts.bag) do n = n + count end return n end,
        left_behind = function(player)
          local all = storage.tasks
          storage.tasks = { all[1] }
          show(player, true)
          storage.tasks = all
        end,
        key = function(event) script.get_event_handler("guide-toggle")(event) end,
      })`);
    const mod = join(data, "mods", "guide-eye");
    mkdirSync(mod, { recursive: true });
    writeFileSync(join(mod, "info.json"), JSON.stringify({ name: "guide-eye", version: "0.0.1", title: "eye", author: "test", factorio_version: "2.1", dependencies: ["guide"] }));
    writeFileSync(join(mod, "control.lua"), `
      local first, where, seen = nil, nil, {}
      local function read(element, out)
        if element.type == "label" then out[#out + 1] = element.caption end
        if element.name == "where" then where = element end
        for _, child in pairs(element.children) do read(child, out) end
        return out
      end
      script.on_event(defines.events.on_tick, function(event)
        for _, player in pairs(game.connected_players) do
          local panel = player.gui.left["guide-panel"]
          if first == nil and panel then
            first = event.tick
          end
          local after = first and event.tick - first
          if after == 60 then
            seen.full = read(panel, {})
            seen.bag = remote.call("guide-hands", "bag")
          elseif after == 61 then
            remote.call("guide-hands", "click", { player_index = player.index, element = where, button = defines.mouse_button_type.left, alt = false, control = false, shift = false })
          elseif after == 62 then
            seen.on_map = player.controller_type == defines.controllers.remote
            seen.bag_on_map = remote.call("guide-hands", "bag")
            remote.call("guide-hands", "key", { player_index = player.index, input_name = "guide-toggle", cursor_position = { 0, 0 } })
          elseif after == 63 then
            seen.titles = read(panel, {})
            remote.call("guide-hands", "key", { player_index = player.index, input_name = "guide-toggle", cursor_position = { 0, 0 } })
          elseif after == 64 then
            seen.hidden = panel == nil
            remote.call("guide-hands", "key", { player_index = player.index, input_name = "guide-toggle", cursor_position = { 0, 0 } })
          elseif after == 65 then
            seen.back = panel ~= nil
            remote.call("guide-hands", "left_behind", player)
            seen.behind = #player.gui.left["guide-panel"].children
          elseif after == 130 then
            seen.caught_up = #panel.children
            helpers.write_file("panel.json", helpers.table_to_json(seen))
          end
        end
      end)`);
    const list = join(data, "mods", "mod-list.json");
    writeFileSync(list, JSON.stringify({ mods: [...JSON.parse(readFileSync(list, "utf8")).mods, { name: "guide-eye", enabled: true }] }));
    cpSync(SAVE, join(data, "panel.zip"));
    await run(["--config", config, "--benchmark", join(data, "panel.zip"), "--benchmark-ticks", "1500", "--benchmark-runs", "1"]);
    const seen = JSON.parse(readFileSync(join(data, "script-output", "panel.json"), "utf8"));
    const labels = seen.full.map(plain) as string[];
    assert.ok(labels.includes("Research automation"), labels.join("\n"));
    assert.ok(labels.some((l) => /1\/2/.test(l)), `one of two labs is in the bag:\n${labels.join("\n")}`);
    assert.ok(labels.some((l) => /tiles .* of you\.|right here\./.test(l)), labels.join("\n"));
    assert.match(JSON.stringify(seen.full), /color=1,0\.85,0\.35\]1/, "the second lab can be crafted from the bag");
    assert.ok(seen.bag > 0);
    assert.equal(seen.bag_on_map, seen.bag);
    assert.deepEqual([seen.behind, seen.caught_up], [1, 5], "a panel drawn for another list is drawn anew: three tasks and two lines");
    assert.equal(seen.on_map, true, "a click on where it is shows the place on the map");
    assert.deepEqual(seen.titles.map(plain), ["Research automation", "Build 2 × lab", "Craft 10 × automation science pack by hand"]);
    assert.deepEqual([seen.hidden, seen.back], [true, true]);
  });
});

describe("the game itself", () => {
  /** What the world holds after 3,000 ticks of the save, played with the given mods. */
  async function world(name: string, mods: string[]): Promise<unknown> {
    const { data, config } = prepare(name, mods);
    const mod = join(data, "mods", "sum-eye");
    mkdirSync(mod, { recursive: true });
    writeFileSync(join(mod, "info.json"), JSON.stringify({ name: "sum-eye", version: "0.0.1", title: "eye", author: "test", factorio_version: "2.1", dependencies: ["base"] }));
    writeFileSync(join(mod, "control.lua"), `
      local left = 3000
      script.on_event(defines.events.on_tick, function()
        left = left - 1
        if left ~= 0 then return end
        local s, f, things = game.surfaces.nauvis, game.forces.player, {}
        for _, one in pairs(s.find_entities_filtered{ force = { "player", "enemy" } }) do
          local at = one.name .. " " .. one.position.x .. " " .. one.position.y
          things[#things + 1] = at .. " " .. tostring(one.health) .. " " .. tostring(one.status) .. " " .. tostring(one.energy)
        end
        table.sort(things)
        helpers.write_file("world.json", helpers.table_to_json({ things = things, made = f.get_item_production_statistics(s).input_counts, used = f.get_item_production_statistics(s).output_counts,
          charted = (function() local n = 0 for c in s.get_chunks() do if f.is_chunk_charted(s, c) then n = n + 1 end end return n end)(), evolution = game.forces.enemy.get_evolution_factor(s) }))
      end)`);
    const list = join(data, "mods", "mod-list.json");
    writeFileSync(list, JSON.stringify({ mods: [...JSON.parse(readFileSync(list, "utf8")).mods, { name: "sum-eye", enabled: true }] }));
    cpSync(SAVE, join(data, "world.zip"));
    await run(["--config", config, "--benchmark", join(data, "world.zip"), "--benchmark-ticks", "3100", "--benchmark-runs", "1"]);
    return JSON.parse(readFileSync(join(data, "script-output", "world.json"), "utf8"));
  }

  it("goes on exactly as it does without the guide", async () => {
    const [without, beside] = await Promise.all([world("guide-without", []), world("guide-beside", ["guide"])]);
    assert.ok((without as { things: string[] }).things.length > 50);
    assert.deepEqual(beside, without);
  });
});
