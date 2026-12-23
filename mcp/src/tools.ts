import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { ApiReference } from "./api.ts";
import { loadConfig } from "./config.ts";
import { DataStage } from "./data-stage.ts";
import { cost, expand, Library, outcomes, rank, stepsDone, type LayoutEntity, type Point } from "./library.ts";
import { Link } from "./link.ts";
import { OwnGame } from "./own-game.ts";
import { registerOwnGameTools } from "./own-game-tools.ts";
import { PartlyBuilt, placeAsPlayer, registerPlayerTools, waitFor } from "./player-tools.ts";
import { text, type RunState, type ToolContext } from "./tool-context.ts";

const config = loadConfig();
const api = new ApiReference(config.install);
const link = new Link(config.port);
const library = new Library(config.library);
const dataStage = new DataStage(config.mods);

const game = config.ownData === undefined ? undefined : new OwnGame({ install: config.install, data: config.ownData, port: config.port, window: config.ownWindow }, link);

const server = new McpServer({ name: "factorio-live", version: "0.2.0" });

const handle = z.object({ $handle: z.number().int() }).describe("A game object from an earlier answer");
const target = z.union([z.string(), handle]).describe('Where to start: a global (game, prototypes, helpers, script, rendering, settings, defines, storage) or { "$handle": n }');
const path = z.array(z.union([z.string(), z.number()])).optional().describe('Keys to follow from the target, e.g. ["forces", "player", "technologies", "automation"]');
const depth = z.number().int().min(0).max(6).optional().describe("How deep tables in the answer are described (default 2)");
const position = z.union([z.object({ x: z.number(), y: z.number() }), handle]).describe("A map position {x, y}, or an object whose position is meant");
const player = z.number().int().min(1).optional().describe("Player index (default the AI's own character, else player 1)");
const character = handle.optional().describe("A character entity to act with in place of the player's own (an offline player's character is detached from them)");

const context: ToolContext = {
  server, link, handle, position, player, character,
  run: async (args) => (await link.request("run", { ...args, new_game_name: Library.newId(), mod_files: dataStage.modFiles() })) as RunState,
  recordRun: (event, { game, name, fair, seed, tick }) => library.record({ kind: "run", event, at: new Date().toISOString(), game, seed, tick, name, fair }),
};

const OBJECTS = 'Game objects in answers come as { "$object": class, "$handle": n, ...summary }; pass { "$handle": n } to use one again. Handles last until the game is loaded again.';

server.registerTool("ping", { description: "Checks the game answers: Live Link's version, the tick and the player count." }, async () => text(await link.request("ping")));

server.registerTool("api", {
  description: "Looks up the game's runtime API (the reference shipped with the installed game): a class, Class.member (inherited members too), event, concept or defines.* name, or any word to list matches.",
  inputSchema: { query: z.string(), limit: z.number().int().min(1).max(200).optional() },
}, async ({ query, limit }) => text(api.search(query, limit)));

server.registerTool("lua", {
  description: `Runs Lua in the running game, with everything a mod's control stage has (game, prototypes, helpers, defines, storage, script, rendering, settings) and h(n) for a handle. A single expression is returned; otherwise use return. Changes are real and saved with the game. ${OBJECTS}`,
  inputSchema: { code: z.string(), depth },
}, async ({ code, depth }) => text(await link.request("lua", { code, depth })));

server.registerTool("get", {
  description: `Reads a value by path from a global or a handle. ${OBJECTS}`,
  inputSchema: { target, path, depth },
}, async (args) => text(await link.request("get", args)));

server.registerTool("set", {
  description: "Sets a value by path: the last key of the path is the one written. value may hold handles.",
  inputSchema: { target, path: z.array(z.union([z.string(), z.number()])).min(1), value: z.unknown(), depth },
}, async (args) => text(await link.request("set", args)));

server.registerTool("call", {
  description: `Calls a method on the object at target + path, with args in order (tables as JSON objects, handles as { "$handle": n }). Use the api tool for a method's parameters. ${OBJECTS}`,
  inputSchema: { target, path, method: z.string(), args: z.array(z.unknown()).optional(), depth },
}, async (args) => text(await link.request("call", { ...args, arg_count: args.args?.length ?? 0 })));

server.registerTool("release", {
  description: "Forgets handles the game is keeping (all of them when none are named).",
  inputSchema: { handles: z.array(z.number().int()).optional() },
}, async (args) => text(await link.request("release", args)));

server.registerTool("watch", {
  description: "Starts recording game events by name (e.g. on_built_entity, on_research_finished); read them with events. Kept with the save.",
  inputSchema: { events: z.array(z.string()).min(1) },
}, async (args) => text(await link.request("watch", args)));

server.registerTool("unwatch", {
  description: "Stops recording the named events.",
  inputSchema: { events: z.array(z.string()).min(1) },
}, async (args) => text(await link.request("unwatch", args)));

server.registerTool("events", {
  description: "Takes the recorded events, oldest first, and removes them from the game's list.",
  inputSchema: { max: z.number().int().min(1).max(2000).optional() },
}, async (args) => text(await link.request("events", args)));

server.registerTool("screenshot", {
  description: "A picture of the game, rendered by the game (needs a game with a window; a headless server cannot render). Centred on the player unless position is given; zoom 1 is the normal view, smaller sees more.",
  inputSchema: {
    player,
    position: position.optional(),
    zoom: z.number().positive().optional(),
    width: z.number().int().min(16).max(4096).optional(),
    height: z.number().int().min(16).max(4096).optional(),
    show_gui: z.boolean().optional(),
  },
}, async ({ player, position, zoom, width, height, show_gui }) => {
  const name = `shot-${Date.now()}`;
  const answer = (await link.request("screenshot", {
    player, position, zoom, show_gui, name,
    resolution: { x: width ?? 1280, y: height ?? 720 },
  })) as { path: string };
  const file = join(config.scriptOutput, answer.path);
  const data = await settledFile(file, 15_000);
  return { content: [{ type: "image" as const, data: data.toString("base64"), mimeType: "image/png" }] };
});

/** The file once it exists and its size has stopped changing: the game writes screenshots after the tick. */
async function settledFile(file: string, timeoutMs: number): Promise<Buffer> {
  const until = Date.now() + timeoutMs;
  let last = -1;
  while (Date.now() < until) {
    if (existsSync(file)) {
      const size = statSync(file).size;
      if (size > 0 && size === last) {
        return readFileSync(file);
      }
      last = size;
    }
    await sleep(200);
  }
  throw new Error(`the game did not write ${file} within ${timeoutMs} ms (is FACTORIO_SCRIPT_OUTPUT the game's script-output folder?)`);
}

const wait = z.number().int().min(0).max(600).optional().describe("Seconds to wait for it to finish (default 60; 0 returns at once with the task id)");

server.registerTool("walk_to", {
  description: "Walks the player's character to a position along a path the game's pathfinder finds, as the player would.",
  inputSchema: { player, character, position, radius: z.number().positive().optional().describe("How close counts as arrived (default 1)"), straight: z.boolean().optional().describe("Straight at the position without the pathfinder, as with the arrow keys: gets a character off a spot from which no path is found, such as against a cliff. It ends at the position itself, or stuck at what blocks the way"), wait },
}, async ({ player, character, position, radius, straight, wait }) => {
  const { task } = (await link.request("walk_to", { player, character, position, radius, straight })) as { task: number };
  return text(wait === 0 ? { task } : await waitFor(context, task, (wait ?? 60) * 1000));
});

server.registerTool("mine", {
  description: "Mines with the player's character as the player would (in reach, at the player's speed): an entity by handle, or what is at a position. With count, stops once that many of its product are gained; otherwise until the entity is gone.",
  inputSchema: { player, character, entity: handle.optional(), position: position.optional(), count: z.number().int().min(1).optional(), wait },
}, async ({ player, character, entity, position, count, wait }) => {
  const started = (await link.request("mine", { player, character, entity, position, count })) as { task: number };
  return text(wait === 0 ? started : await waitFor(context, started.task, (wait ?? 60) * 1000));
});

server.registerTool("craft", {
  description: "Starts hand-crafting a recipe, as the player would; answers how many crafts started.",
  inputSchema: { player, character, recipe: z.string(), count: z.number().int().min(1).optional() },
}, async (args) => text(await link.request("craft", args)));

server.registerTool("build", {
  description: "Builds an item from the player's inventory at a position, as the player would: in reach, where the player could place it, and the item is used up. ghost: true places a ghost instead, at no cost.",
  inputSchema: {
    player, character,
    item: z.string(),
    position,
    direction: z.number().int().min(0).max(15).optional().describe("defines.direction: 0 north, 4 east, 8 south, 12 west"),
    ghost: z.boolean().optional(),
  },
}, async (args) => text(await link.request("build", args)));

server.registerTool("task", {
  description: "The state of a task (a walk, mining, a fight, a drive, a wait, ...), or of all of them when no id is given.",
  inputSchema: { id: z.number().int().optional() },
}, async ({ id }) => text(await link.request("task", { task: id })));

server.registerTool("cancel", {
  description: "Stops a task.",
  inputSchema: { id: z.number().int() },
}, async ({ id }) => text(await link.request("cancel", { task: id })));

// Standard builds, the opening book and the data stage ---------------------------------------------

const params = z.record(z.string(), z.union([z.string(), z.number()])).optional().describe("The build's parameters (see builds); the rest take their defaults");
const where = {
  near: position.optional().describe("Where to search from (default the player)"),
  radius: z.number().positive().max(512).optional().describe("How far to search, in tiles (default 64)"),
  anchor: z.object({ x: z.number().int(), y: z.number().int() }).optional().describe("Check this anchor only, instead of searching"),
  rotation: z.number().int().min(0).max(3).optional().describe("Quarter turns clockwise; searched over all four unless given"),
};

interface Fit { found: boolean; anchor?: Point; rotation?: number; entities?: (LayoutEntity & { item?: string })[]; problems?: unknown[]; nearest?: unknown; tried?: number }

async function fitBuild(args: { build: string; params?: Record<string, string | number>; player?: number; near?: unknown; radius?: number; anchor?: Point; rotation?: number }) {
  const expanded = expand(library.build(args.build), args.params);
  const fit = (await link.request("fit", {
    player: args.player, entities: expanded.entities, site: expanded.site,
    near: args.near, radius: args.radius, anchor: args.anchor, rotation: args.rotation,
  }, 30_000)) as Fit;
  return { fit, params: expanded.params };
}

server.registerTool("builds", {
  description: "The standard builds in the library: what each makes, its parameters, where it may stand and its entities. With name, that build only.",
  inputSchema: { name: z.string().optional() },
}, async ({ name }) => text(name === undefined ? library.builds().map((b) => ({ name: b.name, description: b.description, params: b.params })) : library.build(name)));

server.registerTool("save_build", {
  description: "Adds a standard build to the library, read from the game: the entities in an area of the map, or a blueprint string. site and params are written as given (see builds for their form).",
  inputSchema: {
    name: z.string(),
    description: z.string(),
    area: z.object({ left_top: z.object({ x: z.number(), y: z.number() }), right_bottom: z.object({ x: z.number(), y: z.number() }) }).optional(),
    blueprint: z.string().optional(),
    site: z.object({ entity: z.number().int().optional(), at: z.object({ x: z.number(), y: z.number() }).optional(), resource: z.string().optional(), tile_layer: z.string().optional() }).optional(),
    params: z.record(z.string(), z.object({ default: z.union([z.string(), z.number()]), choices: z.array(z.union([z.string(), z.number()])).optional(), description: z.string().optional() })).optional(),
    replace: z.boolean().optional(),
    player,
  },
}, async ({ name, description, area, blueprint, site, params, replace, player }) => {
  if ((area === undefined) === (blueprint === undefined)) {
    throw new Error("give either area or blueprint");
  }
  const { entities } = (await link.request("capture", { player, area, blueprint })) as { entities: LayoutEntity[] };
  const def = { name, description, ...(params ? { params } : {}), ...(site ? { site } : {}), entities };
  return text({ file: library.saveBuild(def, replace ?? false), build: def });
});

server.registerTool("fit_build", {
  description: "Finds where a standard build fits: the nearest anchor and turn where every entity can be placed (drills wholly on their resource, a pump on water). Answers the entities as they would stand and what they cost a player. Changes nothing.",
  inputSchema: { build: z.string(), params, player, ...where },
}, async (args) => {
  const { fit, params } = await fitBuild(args);
  return text({ ...fit, params, cost: fit.found ? cost(fit.entities!) : undefined });
});

server.registerTool("place_build", {
  description: "Places a standard build where it fits (or at anchor) and records it in the book. mode: player builds it as the player would (walks into reach, uses items from the inventory, refuses up front if any are short); instant places it at once at no cost, fuel included; ghost places ghosts. opening and step tag it as a step of an opening.",
  inputSchema: {
    build: z.string(), params, player, character, ...where,
    mode: z.enum(["player", "instant", "ghost"]),
    opening: z.string().optional(), step: z.number().int().min(0).optional(),
    wait: z.number().int().min(1).max(1800).optional().describe("Seconds a player-mode build may take (default 300)"),
  },
}, async (args) => {
  if ((args.opening === undefined) !== (args.step === undefined)) {
    throw new Error("opening and step are given together");
  }
  const { fit, params } = await fitBuild(args);
  if (!fit.found) {
    throw new Error(`${args.build} does not fit: ${JSON.stringify(fit.problems ?? fit.nearest ?? { tried: fit.tried })}`);
  }
  const situation = (await link.request("situation", { player: args.player, new_game_name: Library.newId() })) as { game: string; seed: number; surface: string; tick: number };
  const id = Library.newId();
  const record = (entities: { name: string; position: Point }[], stopped?: string) => library.record({
    kind: "build", id, at: new Date().toISOString(), game: situation.game, seed: situation.seed, surface: situation.surface, tick: situation.tick,
    build: args.build, params, mode: args.mode, anchor: fit.anchor!, rotation: fit.rotation!, entities, situation,
    ...(args.opening !== undefined ? { opening: args.opening, step: args.step } : {}),
    ...(stopped !== undefined ? { stopped } : {}),
  });
  if (args.mode !== "player") {
    await link.request("place", { player: args.player, mode: args.mode, entities: fit.entities });
    const placed = fit.entities!.map((e) => ({ name: e.name, position: e.position }));
    record(placed);
    return text({ record: id, anchor: fit.anchor, rotation: fit.rotation, placed });
  }
  try {
    const built = await placeAsPlayer(context, fit.entities!, { player: args.player, character: args.character }, Date.now() + (args.wait ?? 300) * 1000);
    record(built);
    return text({ record: id, anchor: fit.anchor, rotation: fit.rotation, placed: built });
  } catch (error) {
    if (error instanceof PartlyBuilt && error.built.length > 0) {
      record(error.built, error.message);
      throw new Error(`stopped after ${error.built.length} of ${fit.entities!.length} (recorded as ${id}): ${error.message}`);
    }
    throw error;
  }
});

server.registerTool("build_status", {
  description: "How a placed build is doing: each entity's status, what it has made and the rate since it was placed. record: true adds this to the book as the build's outcome.",
  inputSchema: { id: z.string().describe("The record id place_build answered"), record: z.boolean().optional() },
}, async ({ id, record }) => {
  const placed = library.records().find((r) => r.kind === "build" && r.id === id);
  if (placed === undefined || placed.kind !== "build") {
    throw new Error(`no build recorded as ${id}`);
  }
  const answer = (await link.request("status", { surface: placed.surface, entities: placed.entities })) as { tick: number; entities: { name: string; status?: string; gone?: boolean; products_finished?: number }[] };
  const statuses: Record<string, number> = {};
  let products = 0;
  for (const e of answer.entities) {
    const status = e.gone ? "gone" : (e.status ?? "none");
    statuses[status] = (statuses[status] ?? 0) + 1;
    products += e.products_finished ?? 0;
  }
  const minutes = (answer.tick - placed.tick) / 3600;
  const outcome = {
    kind: "outcome" as const, id, at: new Date().toISOString(), tick: answer.tick, minutes,
    entities: answer.entities.length, working: (statuses["working"] ?? 0) + (statuses["normal"] ?? 0), statuses,
    products_finished: products, per_minute: minutes > 0 ? products / minutes : 0,
  };
  if (record) {
    library.record(outcome);
  }
  return text({ ...outcome, build: placed.build, params: placed.params, each: answer.entities });
});

server.registerTool("book", {
  description: "The opening book. list: every opening, best first (finished in the fewest ticks on some map), with how each standard build has turned out. next: in this game, the opening under way (else the best one, or the one named) and its first step not yet done; a research step seen done is recorded.",
  inputSchema: { action: z.enum(["list", "next"]), opening: z.string().optional(), player },
}, async ({ action, opening, player }) => {
  const records = library.records();
  const ranked = rank(library.openings(), records);
  if (action === "list") {
    return text({ openings: ranked, builds: outcomes(records) });
  }
  const research = ranked.flatMap((o) => o.steps.flatMap((s) => (s.research ? [s.research] : [])));
  const situation = (await link.request("situation", { player, technologies: [...new Set(research)], new_game_name: Library.newId() })) as { game: string; seed: number; tick: number; technologies: Record<string, boolean> };
  let chosen = opening === undefined ? undefined : ranked.find((o) => o.name === opening);
  if (opening !== undefined && chosen === undefined) {
    throw new Error(`no opening named ${opening}`);
  }
  chosen ??= ranked.find((o) => {
    const done = stepsDone(records, o.name, situation.game).size;
    return done > 0 && done < o.steps.length;
  }) ?? ranked[0];
  if (chosen === undefined) {
    throw new Error("the book has no openings");
  }
  const done = stepsDone(records, chosen.name, situation.game);
  for (const [i, step] of chosen.steps.entries()) {
    if (done.has(i)) {
      continue;
    }
    if (step.research !== undefined && situation.technologies[step.research]) {
      library.record({ kind: "step", at: new Date().toISOString(), game: situation.game, seed: situation.seed, tick: situation.tick, opening: chosen.name, step: i, research: step.research });
      continue;
    }
    return text({ opening: chosen.name, goal: chosen.goal, step: i, of: chosen.steps.length, next: step });
  }
  return text({ opening: chosen.name, goal: chosen.goal, finished: true, of: chosen.steps.length });
});

server.registerTool("data_stage", {
  description: "Changes to the game's prototypes (the data stage): Lua run with data.raw when the game starts, after every mod. They take effect only when the game is started again; a change that fails stops the start with its name. list shows those written and those in force in the running game.",
  inputSchema: {
    action: z.enum(["list", "set", "remove"]),
    name: z.string().optional().describe("The change's name (set adds it or replaces it in place)"),
    code: z.string().optional().describe('Lua, e.g. data.raw["recipe"]["iron-gear-wheel"].energy_required = 0.25'),
  },
}, async ({ action, name, code }) => {
  if (action !== "list") {
    // The AI's own game says so itself while it is up; whether a person's is up is known only by its answer.
    const asked = link.request("ping") as Promise<{ fair_run?: string }>;
    const { fair_run: fairRun } = game?.isUp() ? await asked : await asked.catch((): { fair_run?: string } => ({}));
    if (fairRun !== undefined) {
      throw new Error(`refused: the run ${fairRun} is played fairly, and data-stage changes are not a player's`);
    }
  }
  if (action === "set") {
    if (name === undefined || code === undefined) {
      throw new Error("set needs name and code");
    }
    game?.prepareNew();
    return text({ written: dataStage.set({ name, code }), takes_effect: "when the game is started again" });
  }
  if (action === "remove") {
    if (name === undefined) {
      throw new Error("remove needs name");
    }
    return text({ written: dataStage.remove(name), takes_effect: "when the game is started again" });
  }
  let inForce: unknown;
  try {
    // The game writes an empty Lua table as {}: an empty list reads as an object.
    inForce = Object.values(((await link.request("ping")) as { data_changes: string[] | Record<string, string> }).data_changes);
  } catch (error) {
    inForce = `unknown: ${(error as Error).message}`;
  }
  return text({ written: dataStage.list(), in_force: inForce });
});

server.registerTool("reload", {
  description: "Starts these tools again from their files as they stand now, so new and changed tools reach this session without restarting it or the game. The part inside the game (Live Link) reloads too when the game has a window; without one, restart_game brings it in within seconds.",
}, async () => {
  const mod = game === undefined ? undefined : await game.reloadMod();
  const answer = await new Promise<{ reloaded: boolean; why?: string }>((done, failed) => {
    if (process.send === undefined) {
      failed(new Error("these tools were started without server.ts, which reloads them"));
      return;
    }
    process.once("message", (message) => done(message as { reloaded: boolean; why?: string }));
    process.send("reload");
  });
  if (!answer.reloaded) {
    throw new Error(`the tools as they stand in their files do not start; the ones running stay: ${answer.why}`);
  }
  return text({ tools: "reloaded", ...(mod === undefined ? {} : { live_link: mod }) });
});

registerPlayerTools(context);
registerOwnGameTools(context, game);

// server.ts closes the input when the session ends or these tools have been replaced.
process.stdin.on("end", () => process.exit(0));
await server.connect(new StdioServerTransport());
