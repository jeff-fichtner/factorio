import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { cost, type LayoutEntity, type Point } from "./library.ts";
import { text, type ToolContext } from "./tool-context.ts";

/** What a player does with their hands, as tools: each acts through the character, in reach, from its inventory. */

export interface TaskState { id: number; status: string; detail?: unknown }
export interface Actor { player?: number; character?: { $handle: number } }
export type Placeable = LayoutEntity & { item?: string; type?: string };
interface Placed { name: string; position: Point }

/** A build that stopped partway, with what it had built. */
export class PartlyBuilt extends Error {
  readonly built: Placed[];

  constructor(built: Placed[], message: string) {
    super(message);
    this.built = built;
  }
}

/** Polls a task until it leaves "running", or returns it as it stands at the timeout. */
export async function waitFor({ link }: ToolContext, id: number, timeoutMs: number): Promise<TaskState> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const state = (await link.request("task", { task: id })) as TaskState;
    if (state.status !== "running" || Date.now() > until) {
      return state;
    }
    await sleep(100);
  }
}

async function goNear(context: ToolContext, who: Actor, position: Point, within: number, until: number): Promise<TaskState | undefined> {
  const here = ((await context.link.request("actor", { ...who })) as { position: Point }).position;
  if (Math.hypot(here.x - position.x, here.y - position.y) <= within) {
    return undefined;
  }
  const { task } = (await context.link.request("walk_to", { ...who, position, radius: within - 0.3 })) as { task: number };
  const state = await waitFor(context, task, Math.max(0, until - Date.now()));
  if (state.status === "running") {
    await context.link.request("cancel", { task });
  }
  return state;
}

/** Builds a layout as the player would: refuses up front if the inventory is short, then walks into reach of each entity and builds it. */
export async function placeAsPlayer(context: ToolContext, entities: Placeable[], who: Actor, until: number): Promise<Placed[]> {
  const { link } = context;
  const actor = (await link.request("actor", { ...who, items: cost(entities) })) as { build_distance: number; short: Record<string, number> };
  if (Object.keys(actor.short).length > 0) {
    throw new Error(`not enough in the inventory: short ${JSON.stringify(actor.short)}`);
  }
  const built: Placed[] = [];
  for (const e of entities) {
    const walk = await goNear(context, who, e.position, actor.build_distance - 1, until);
    if (walk !== undefined && walk.status !== "done") {
      throw new PartlyBuilt(built, `the walk to ${e.name} at ${e.position.x},${e.position.y} ended ${walk.status}: ${JSON.stringify(walk.detail)}`);
    }
    try {
      await link.request("build", { ...who, entity: e.name, position: e.position, direction: e.direction, items: e.items, recipe: e.recipe, type: e.type });
    } catch (error) {
      throw new PartlyBuilt(built, (error as Error).message);
    }
    built.push({ name: e.name, position: e.position });
  }
  return built;
}

export function registerPlayerTools(context: ToolContext): void {
  const { server, link, handle, position } = context;
  const { player, character } = context;
  const wait = z.number().int().min(0).max(3600).optional().describe("Seconds to wait for it to finish (default 60; 0 returns at once with the task id)");
  const items = z.record(z.string(), z.number().int().min(1)).describe('Counts by item name, e.g. {"coal": 5}');
  const direction = z.number().int().min(0).max(15).describe("defines.direction: 0 north, 4 east, 8 south, 12 west");
  const slot = z.string().optional().describe("One of the entity's inventories by the name inspect shows, or its last word: fuel, input, output, modules, ammo, trunk, ...");

  /** Starts a task and waits for it. */
  const perform = async (op: string, args: Record<string, unknown>, seconds: number | undefined) => {
    const started = (await link.request(op, args)) as { task?: number };
    return text(started.task === undefined || seconds === 0 ? started : await waitFor(context, started.task, (seconds ?? 60) * 1000));
  };

  // Seeing ----------------------------------------------------------------------------------

  server.registerTool("state", {
    description: "Where the character stands at a glance: position, health, inventory, what it wears, crafting queue, research, vehicle, the nearest enemy, time and speed.",
    inputSchema: { player, character },
  }, async (args) => text(await link.request("state", args)));

  server.registerTool("find", {
    description: "What is near a place, nearest first, with handles: by name, type (tree, assembling-machine, unit-spawner, item-entity, ...), force (player, enemy, neutral). Ore is summed up by kind with its area and nearest tile.",
    inputSchema: {
      player, character, near: position.optional().describe("Where to look around (default the character)"),
      name: z.union([z.string(), z.array(z.string())]).optional(), type: z.union([z.string(), z.array(z.string())]).optional(),
      force: z.string().optional(), radius: z.number().positive().max(1000).optional().describe("Default 32"), limit: z.number().int().min(1).max(500).optional().describe("Default 20"),
    },
  }, async (args) => text(await link.request("find", args, 30_000)));

  server.registerTool("inspect", {
    description: "One entity up close, by handle or by what is at a position: status, recipe, what it holds by inventory, fluids, power, what an inserter or drill feeds, a silo's rocket, whether it is in reach.",
    inputSchema: { player, character, entity: handle.optional(), position: position.optional() },
  }, async (args) => {
    if ((args.entity === undefined) === (args.position === undefined)) {
      throw new Error("give either entity or position");
    }
    return text(await link.request("inspect", args));
  });

  const area = z.object({ left_top: z.object({ x: z.number(), y: z.number() }), right_bottom: z.object({ x: z.number(), y: z.number() }) });

  server.registerTool("survey", {
    description: "Every building of the player's force in short, everywhere or in an area, by name or type: position, status, recipe, how much it has made, what it holds, fluids, and health when damaged.",
    inputSchema: { player, character, area: area.optional(), name: z.union([z.string(), z.array(z.string())]).optional(), type: z.union([z.string(), z.array(z.string())]).optional() },
  }, async (args) => text(await link.request("survey", args, 30_000)));

  server.registerTool("terrain", {
    description: "An area of the map as rows of characters, one a tile: i iron, c copper, k coal, s stone, u uranium, O oil, ~ water, # cliff, r any other resource, t tree, o rock, B own building, X another force's, . free, ? not on the map yet. The ore added up is that on the map.",
    inputSchema: { player, character, area },
  }, async (args) => text(await link.request("terrain", args, 30_000)));

  // Moving items ----------------------------------------------------------------------------

  server.registerTool("gather", {
    description: "Gathers an item from nature by hand: finds the nearest trees, rocks, ore or fish that give it, walks there and mines until the count is reached. E.g. wood, stone, coal, iron-ore.",
    inputSchema: {
      player, character, item: z.string(), count: z.number().int().min(1),
      radius: z.number().positive().max(500).optional().describe("How far from the character to look (default 100)"),
      wait: z.number().int().min(1).max(3600).optional().describe("Seconds it may take (default 300)"),
    },
  }, async ({ item, count, radius, wait, ...who }) => {
    const until = Date.now() + (wait ?? 300) * 1000;
    const held = async () => ((await link.request("actor", { ...who, count: item })) as { count: number }).count;
    const before = await held();
    const skip: string[] = [];
    const problems: string[] = [];
    let gained = 0;
    while (gained < count && Date.now() < until) {
      const { sources } = (await link.request("sources", { ...who, item, radius: radius ?? 100, skip }, 30_000)) as { sources: { $handle: number; key: string; name: string; position: Point; resource: boolean; within: number }[] };
      const source = Object.values(sources)[0];
      if (source === undefined) {
        problems.push(`nothing${skip.length > 0 ? " else" : ""} that gives ${item} within ${radius ?? 100} tiles`);
        break;
      }
      const walk = await goNear(context, who, source.position, source.within, until);
      if (walk !== undefined && walk.status !== "done") {
        skip.push(source.key);
        problems.push(`no way to ${source.name} at ${source.position.x},${source.position.y}`);
        continue;
      }
      try {
        const { task } = (await link.request("mine", { ...who, entity: { $handle: source.$handle }, ...(source.resource ? { count: count - gained } : {}) })) as { task: number };
        const state = await waitFor(context, task, Math.max(0, until - Date.now()));
        if (state.status === "running") {
          await link.request("cancel", { task });
        } else if (/^no room/.test((state.detail as { reason?: string } | undefined)?.reason ?? "")) {
          // No other source changes that.
          problems.push((state.detail as { reason: string }).reason);
          break;
        } else if (state.status !== "done") {
          skip.push(source.key);
          problems.push(`${source.name} at ${source.position.x},${source.position.y}: ${JSON.stringify(state.detail)}`);
        }
      } catch (error) {
        skip.push(source.key);
        problems.push((error as Error).message);
      }
      gained = (await held()) - before;
    }
    return text({ item, gained, asked: count, done: gained >= count, ...(problems.length > 0 ? { problems: problems.slice(-5) } : {}) });
  });

  server.registerTool("put", {
    description: "Puts items from the character's inventory into an entity in reach: fuel, ingredients, modules, ammunition, science packs. Each goes where it belongs unless slot names an inventory. Answers what was put and what did not fit.",
    inputSchema: { player, character, entity: handle, items, slot },
  }, async (args) => text(await link.request("put", args)));

  server.registerTool("take", {
    description: "Takes items out of an entity in reach into the character's inventory: with no items named, what a machine has made, or everything in a chest, wreck or corpse.",
    inputSchema: { player, character, entity: handle, items: items.optional(), slot },
  }, async (args) => text(await link.request("take", args)));

  server.registerTool("pick_up", {
    description: "Picks up the items lying on the ground and on belts within a step of the character, until there is no more.",
    inputSchema: { player, character, wait },
  }, async ({ wait, ...who }) => perform("pick_up", who, wait));

  // Buildings -------------------------------------------------------------------------------

  server.registerTool("configure", {
    description: "Changes a building's settings, as in its window, for one in reach: the recipe of a machine (researched ones only), an inserter's or splitter's filters, splitter priorities, how many chest slots are open, a requester chest's requests. copy_from copies all settings from another building.",
    inputSchema: {
      player, character, entity: handle, copy_from: handle.optional(),
      settings: z.object({
        recipe: z.string().optional(),
        filters: z.array(z.string()).optional().describe("Item names; an empty list clears them"),
        filter_mode: z.enum(["whitelist", "blacklist"]).optional(),
        stack_size: z.number().int().min(1).optional().describe("An inserter's hand size limit"),
        input_priority: z.enum(["left", "none", "right"]).optional(), output_priority: z.enum(["left", "none", "right"]).optional(),
        open_slots: z.number().int().min(0).optional().describe("Chest slots that take items; 0 opens all"),
        requests: z.record(z.string(), z.number().int().min(1)).optional().describe("A requester or buffer chest's requests, by item"),
      }).strict().optional(),
    },
  }, async (args) => text(await link.request("configure", args)));

  server.registerTool("rotate", {
    description: "Turns a building in reach: a quarter turn clockwise, or until it faces direction.",
    inputSchema: { player, character, entity: handle, direction: direction.optional(), reverse: z.boolean().optional() },
  }, async (args) => text(await link.request("rotate", args)));

  const place = async (entities: Placeable[], who: Actor, seconds: number | undefined) => {
    try {
      const built = await placeAsPlayer(context, entities, who, Date.now() + (seconds ?? 300) * 1000);
      return text({ built: built.length, used: cost(entities), entities: built });
    } catch (error) {
      if (error instanceof PartlyBuilt && error.built.length > 0) {
        throw new Error(`stopped after ${error.built.length} of ${entities.length}, the last at ${JSON.stringify(error.built.at(-1)!.position)}: ${error.message}`);
      }
      throw error;
    }
  };
  const buildWait = z.number().int().min(1).max(3600).optional().describe("Seconds it may take (default 300)");

  server.registerTool("lay", {
    description: "Lays a belt, pipe or line of poles from one tile to another, built by hand from the inventory. A belt or pipe finds the cheapest way round what is in the way, going underground where that is shorter; a pipe keeps clear of other pipes and machines except at its two ends. A belt runs from from to to. Poles start from one standing at from, if any, and end when to is within the last one's supply area. dry_run answers the entities and their cost only.",
    inputSchema: {
      player, character, item: z.string().describe("e.g. transport-belt, pipe, small-electric-pole"), from: position.describe("The first tile"), to: position.describe("The last tile"),
      end_direction: direction.optional().describe("Which way the last belt tile points (default straight on)"),
      underground: z.boolean().optional().describe("false keeps it on the surface"), dry_run: z.boolean().optional(), wait: buildWait,
    },
  }, async ({ dry_run, wait, ...args }) => {
    // The game writes an empty list as {}: poles that already reach need no more.
    const entities = Object.values(((await link.request("route", args, 60_000)) as { entities: Placeable[] | Record<string, Placeable> }).entities);
    if (dry_run) {
      return text({ cost: cost(entities), entities });
    }
    return place(entities, { player: args.player, character: args.character }, wait);
  });

  server.registerTool("build_inserter", {
    description: "Builds an inserter that takes from one thing and puts into another (handles, or positions of tiles such as a belt), on the free tile between them, facing the right way.",
    inputSchema: { player, character, from: position, to: position, item: z.string().optional().describe("Default inserter; long-handed-inserter reaches two tiles"), wait: buildWait },
  }, async ({ wait, ...args }) => {
    const { entities } = (await link.request("plan_inserter", args)) as { entities: Placeable[] };
    return place(entities, { player: args.player, character: args.character }, wait);
  });

  server.registerTool("blueprint", {
    description: "Blueprints as strings. read: what one holds and needs. place: puts it on the map as ghosts, at no cost, for build_ghosts or robots to build. copy: makes one from an area of the map.",
    inputSchema: {
      player, character, action: z.enum(["read", "place", "copy"]), blueprint: z.string().optional(), position: position.optional().describe("place: where its centre goes"),
      direction: direction.optional(), over_trees: z.boolean().optional().describe("place: also where trees and rocks stand, marking them for removal"),
      area: z.object({ left_top: z.object({ x: z.number(), y: z.number() }), right_bottom: z.object({ x: z.number(), y: z.number() }) }).optional().describe("copy: the area"),
    },
  }, async (args) => {
    const needs = { read: ["blueprint"], place: ["blueprint", "position"], copy: ["area"] } as const;
    for (const name of needs[args.action]) {
      if (args[name] === undefined) {
        throw new Error(`${args.action} needs ${name}`);
      }
    }
    return text(await link.request("blueprint", args, 30_000));
  });

  server.registerTool("build_ghosts", {
    description: "Builds the ghosts near a place by hand: walks to each and builds it from the inventory, with the modules and fuel it asks for. Skips those the inventory has no item for and says what is missing.",
    inputSchema: { player, character, near: position.optional(), radius: z.number().positive().max(500).optional().describe("Default 50"), wait: buildWait },
  }, async ({ near, radius, wait, ...who }) => {
    const until = Date.now() + (wait ?? 300) * 1000;
    const { ghosts } = (await link.request("ghosts", { ...who, near, radius })) as { ghosts: { $handle: number; name: string; position: Point; item: string; count: number }[] };
    const { build_distance } = (await link.request("actor", who)) as { build_distance: number };
    const built: Placed[] = [];
    const missing: Record<string, number> = {};
    const problems: string[] = [];
    for (const ghost of Object.values(ghosts)) {
      if (Date.now() > until) {
        problems.push("out of time");
        break;
      }
      const { short } = (await link.request("actor", { ...who, items: { [ghost.item]: ghost.count } })) as { short: Record<string, number> };
      if (short[ghost.item] !== undefined) {
        missing[ghost.item] = (missing[ghost.item] ?? 0) + ghost.count;
        continue;
      }
      const walk = await goNear(context, who, ghost.position, build_distance - 1, until);
      if (walk !== undefined && walk.status !== "done") {
        problems.push(`no way to ${ghost.name} at ${ghost.position.x},${ghost.position.y}`);
        continue;
      }
      try {
        const done = (await link.request("revive", { ...who, entity: { $handle: ghost.$handle } })) as { missing: Record<string, number> };
        built.push({ name: ghost.name, position: ghost.position });
        for (const [name, n] of Object.entries(done.missing)) {
          missing[name] = (missing[name] ?? 0) + n;
        }
      } catch (error) {
        problems.push((error as Error).message);
      }
    }
    return text({ built, missing, ...(problems.length > 0 ? { problems } : {}) });
  });

  // Fighting, repairing, driving ------------------------------------------------------------

  server.registerTool("equip", {
    description: "Puts on armour, takes up a gun, loads ammunition or puts equipment into the armour's grid, from the inventory; what was there goes back to it. Answers what is worn. With no item, only shows it. gun selects which gun slot fires; vehicle puts equipment into a vehicle's grid.",
    inputSchema: { player, character, item: z.string().optional(), slot: z.number().int().min(1).max(3).optional().describe("Gun or ammunition slot (default the first empty one)"), gun: z.number().int().min(1).max(3).optional(), vehicle: handle.optional() },
  }, async (args) => text(await link.request("equip", args)));

  server.registerTool("fight", {
    description: "Fights the enemies around a place with the selected gun: walks into range of the nearest, shoots until none is left, and stops when hurt or out of ammunition. hold stays where it is and shoots what comes.",
    inputSchema: {
      player, character, position: position.optional().describe("The middle of the area to clear (default where it stands)"), radius: z.number().positive().max(200).optional().describe("Default 30"),
      stop_health: z.number().min(0).optional().describe("Stops when health falls below this (default 80 of 250)"), hold: z.boolean().optional(), wait,
    },
  }, async ({ wait, ...args }) => perform("fight", args, wait));

  server.registerTool("use_item", {
    description: "Uses a capsule from the inventory: throws a grenade, cluster grenade, poison or slowdown capsule, cliff explosives or a combat robot capsule at a position within its range, or eats a fish to heal.",
    inputSchema: { player, character, item: z.string(), position: position.optional() },
  }, async (args) => text(await link.request("use_item", args)));

  server.registerTool("repair", {
    description: "Repairs a damaged entity in reach with repair packs from the inventory, at the game's rate.",
    inputSchema: { player, character, entity: handle, wait },
  }, async ({ wait, ...args }) => perform("repair", args, wait));

  server.registerTool("drive", {
    description: "Cars and tanks: enter gets into one within a few tiles, to drives there along a path round what is in the way and stops, leave gets out. Fuel goes in with put.",
    inputSchema: { player, character, action: z.enum(["enter", "to", "leave"]), vehicle: handle.optional(), position: position.optional(), radius: z.number().min(2).optional().describe("How close counts as arrived (default 4)"), wait },
  }, async ({ action, wait, ...args }) => {
    if (action === "enter" && args.vehicle === undefined) {
      throw new Error("enter needs vehicle");
    }
    if (action === "to" && args.position === undefined) {
      throw new Error("to needs position");
    }
    return action === "to" ? perform("drive", args, wait) : text(await link.request(action, args));
  });

  // Research and the rocket -----------------------------------------------------------------

  server.registerTool("research", {
    description: "Research: list shows the queue and what can be researched now with its cost, show one technology, add puts one at the end of the queue, cancel takes one off it (or all when none is named).",
    inputSchema: { player, character, action: z.enum(["list", "show", "add", "cancel"]), technology: z.string().optional() },
  }, async (args) => {
    if ((args.action === "add" || args.action === "show") && args.technology === undefined) {
      throw new Error(`${args.action} needs technology`);
    }
    return text(await link.request("research", args));
  });

  server.registerTool("launch_rocket", {
    description: "Launches the finished rocket of a silo in reach. inspect shows its parts and state; put puts the cargo in.",
    inputSchema: { player, character, entity: handle },
  }, async (args) => text(await link.request("launch_rocket", args)));

  // Time ------------------------------------------------------------------------------------

  server.registerTool("speed", {
    description: "The game's speed: 1 is normal. A speed above what this computer can run gives what it can; the answer has the speed reached. idle_after and idle_speed slow the game down once that many seconds pass with no request and no task under way, and the next request brings it back: time to think without the world moving on. Pausing the game outright would cut the link, so the slowest is 0.01.",
    inputSchema: {
      speed: z.number().min(0.01).max(1000).optional(),
      idle_after: z.number().min(0).optional().describe("Seconds without a request; 0 turns it off"), idle_speed: z.number().min(0.01).max(1).optional(),
    },
  }, async (args) => {
    if ((args.idle_after ?? 0) > 0 && args.idle_speed === undefined) {
      throw new Error("idle_after needs idle_speed");
    }
    const set = (await link.request("speed", args)) as { tick: number; speed: number };
    const start = Date.now();
    await sleep(1000);
    const { tick } = (await link.request("ping")) as { tick: number };
    const perSecond = (tick - set.tick) / ((Date.now() - start) / 1000);
    return text({ ...set, tick, ticks_per_second: Math.round(perSecond), speed_reached: Math.round(perSecond / 6) / 10 });
  });

  server.registerTool("wait", {
    description: "Lets game time pass, at a speed of its own if given, and answers when it is over: after seconds of game time, or sooner when what until names has come about, or when the character is hurt or a building is lost to enemies.",
    inputSchema: {
      seconds: z.number().positive().max(86_400).describe("Game seconds, at most"),
      speed: z.number().min(0.01).max(1000).optional().describe("Game speed while waiting; the speed before comes back after"),
      until: z.object({
        crafted: z.boolean().optional().describe("The crafting queue is empty"), research: z.string().optional().describe("This technology is researched"),
        have: items.optional().describe("The character holds at least these"), entity: handle.optional(), holds: items.optional().describe("entity holds at least these"),
      }).strict().optional(),
      stop_when_attacked: z.boolean().optional().describe("Default true"), wait,
    },
  }, async ({ wait, ...args }) => perform("wait", args, wait));

  server.registerTool("run", {
    description: "A run: a stretch of play with a name, kept in the save and in the library's records. With fair, everything a player could not do is refused until it ends: lua, set, calls that change something, instant builds, data-stage changes, acting through another character. Reading stays open. status shows what was refused, deaths, and what was done before the run or changed under it. end closes it.",
    inputSchema: { action: z.enum(["start", "status", "end"]), name: z.string().optional(), fair: z.boolean().optional() },
  }, async ({ action, name, fair }) => {
    if (action === "start" && (name === undefined || fair === undefined)) {
      throw new Error("start needs name and fair");
    }
    const state = await context.run({ action, name, fair });
    if (action !== "status") {
      context.recordRun(action === "start" ? "started" : "ended", state);
    }
    return text(state);
  });
}
