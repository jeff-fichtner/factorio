import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { ApiReference } from "./api.ts";
import { loadConfig } from "./config.ts";
import { Link } from "./link.ts";

const config = loadConfig();
const api = new ApiReference(config.install);
const link = new Link(config.port);

const server = new McpServer({ name: "factorio-live", version: "0.1.0" });

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 1) }] });

const handle = z.object({ $handle: z.number().int() }).describe("A game object from an earlier answer");
const target = z.union([z.string(), handle]).describe('Where to start: a global (game, prototypes, helpers, script, rendering, settings, defines, storage) or { "$handle": n }');
const path = z.array(z.union([z.string(), z.number()])).optional().describe('Keys to follow from the target, e.g. ["forces", "player", "technologies", "automation"]');
const depth = z.number().int().min(0).max(6).optional().describe("How deep tables in the answer are described (default 2)");
const position = z.union([z.object({ x: z.number(), y: z.number() }), handle]).describe("A map position {x, y}, or an object whose position is meant");
const player = z.number().int().min(1).optional().describe("Player index (default 1, the single-player player)");
const character = handle.optional().describe("A character entity to act with in place of the player's own (an offline player's character is detached from them)");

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

interface TaskState { id: number; status: string; detail?: unknown }

/** Polls a task until it leaves "running", or returns it as it stands at the timeout. */
async function waitFor(id: number, timeoutMs: number): Promise<TaskState> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const state = (await link.request("task", { task: id })) as TaskState;
    if (state.status !== "running" || Date.now() > until) {
      return state;
    }
    await sleep(250);
  }
}

const wait = z.number().int().min(0).max(600).optional().describe("Seconds to wait for it to finish (default 60; 0 returns at once with the task id)");

server.registerTool("walk_to", {
  description: "Walks the player's character to a position along a path the game's pathfinder finds, as the player would.",
  inputSchema: { player, character, position, radius: z.number().positive().optional().describe("How close counts as arrived (default 1)"), wait },
}, async ({ player, character, position, radius, wait }) => {
  const { task } = (await link.request("walk_to", { player, character, position, radius })) as { task: number };
  return text(wait === 0 ? { task } : await waitFor(task, (wait ?? 60) * 1000));
});

server.registerTool("mine", {
  description: "Mines with the player's character as the player would (in reach, at the player's speed): an entity by handle, or what is at a position. With count, stops once that many of its product are gained; otherwise until the entity is gone.",
  inputSchema: { player, character, entity: handle.optional(), position: position.optional(), count: z.number().int().min(1).optional(), wait },
}, async ({ player, character, entity, position, count, wait }) => {
  const started = (await link.request("mine", { player, character, entity, position, count })) as { task: number };
  return text(wait === 0 ? started : await waitFor(started.task, (wait ?? 60) * 1000));
});

server.registerTool("craft", {
  description: "Starts hand-crafting a recipe, as the player would; answers how many crafts started.",
  inputSchema: { player, recipe: z.string(), count: z.number().int().min(1).optional() },
}, async (args) => text(await link.request("craft", args)));

server.registerTool("build", {
  description: "Builds an item from the player's inventory at a position, as the player would: in reach, where the player could place it, and the item is used up. ghost: true places a ghost instead, at no cost.",
  inputSchema: {
    player,
    item: z.string(),
    position,
    direction: z.number().int().min(0).max(15).optional().describe("defines.direction: 0 north, 4 east, 8 south, 12 west"),
    ghost: z.boolean().optional(),
  },
}, async (args) => text(await link.request("build", args)));

server.registerTool("task", {
  description: "The state of a walk or mine task, or of all of them when no id is given.",
  inputSchema: { id: z.number().int().optional() },
}, async ({ id }) => text(await link.request("task", { task: id })));

server.registerTool("cancel", {
  description: "Stops a walk or mine task.",
  inputSchema: { id: z.number().int() },
}, async ({ id }) => text(await link.request("cancel", { task: id })));

await server.connect(new StdioServerTransport());
