import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { GameError, Link } from "../src/link.ts";
import { OwnGame } from "../src/own-game.ts";
import { size } from "./pipes.ts";

/** The character as code: walks, builds, crafts and hauls through the same requests as the tools, one after another. */

export interface Point { x: number; y: number }
export type Items = Record<string, number>;
export interface Entity { $handle: number; name: string; type: string; x: number; y: number; direction: number; status?: string; recipe?: string; made?: number; holds?: Items; fluids?: Record<string, number>; health?: number }
/** Something that is to stand somewhere. */
export interface Plan { name: string; x: number; y: number; direction?: number; recipe?: string; type?: string; role?: string; filters?: string[]; /** What it is given as it is built, of what is at hand. */ items?: Items; /** The recipe is set on what stands there already, too. */ change?: boolean; /** The row of drills it stands in: wanted until the ore of that row is spent. */ row?: string; /** The row it takes over from, once that is spent. */ after?: string }
/** A row of drills by the ore they dig, the drill that digs what they leave between them, and the chest that takes over what the row's own holds. */
export interface Row { drills: Plan[]; next: Plan; store: Plan }
interface Task { status: string; /** Of the game's time, since it began. */ seconds?: number; detail?: unknown }

function settings(): Record<string, string> {
  const lines = readFileSync(join(import.meta.dirname, "..", settingsFile()), "utf8").split(/\r?\n/);
  return Object.fromEntries(lines.filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}

/** The settings file of the game a script plays, so that a practice game and a counted one are never mixed up. */
export function settingsFile(): string {
  const file = process.env.PLAY_SETTINGS;
  if (file === undefined || file === "") {
    throw new Error("PLAY_SETTINGS is not set: the settings file in mcp/ of the game to play, e.g. .env.own");
  }
  return file;
}

export class Died extends Error {}
/** The game time a script was given is used up. */
export class TimeUp extends Error {}

/** For a catch that tries something else: a death and the end of the time given are never what it is for. */
export function mustGoOn(error: unknown): void {
  if (error instanceof Died || error instanceof TimeUp) {
    throw error;
  }
}

export const at = (e: Point) => `${e.x},${e.y}`;
export const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export class Player {
  readonly link: Link;
  readonly game: OwnGame;
  /** Each row of drills by its name. */
  rows = new Map<string, Row>();

  /** Whether something stands where the factory is, wells included, and not at an outpost or left at a far nest. */
  home: (e: Point) => boolean = () => { throw new Error("no site is planned yet: nothing is home"); };

  /** The data folder of the game played. */
  readonly data: string;
  position: Point = { x: 0, y: 0 };
  /** The game's time as of the last check. */
  tick = 0;
  /** What stands, by place, as of the last survey and what was built since. */
  standing = new Map<string, Entity>();

  /** env has the settings of the game to play; without it they are read from the file PLAY_SETTINGS names. */
  constructor(env: Record<string, string> = settings()) {
    const need = (name: string): string => {
      const value = env[name];
      if (value === undefined || value === "") {
        throw new Error(`${name} is not set in the settings of the game to play`);
      }
      return value;
    };
    const port = Number(need("FACTORIO_LIVE_PORT"));
    this.link = new Link(port);
    this.data = need("FACTORIO_OWN_DATA");
    this.game = new OwnGame({ install: need("FACTORIO_INSTALL"), data: this.data, port, window: false }, this.link);
  }

  async op<T = Record<string, unknown>>(name: string, params: Record<string, unknown> = {}, timeout = 30_000): Promise<T> {
    try {
      return (await this.link.request(name, params, timeout)) as T;
    } catch (error) {
      if ((error as Error).message.includes("the character is dead")) {
        throw new Died("the character died");
      }
      throw error;
    }
  }

  /** Throws when the character died since the script began, or the script has used up the game time it was given. */
  async check(): Promise<{ tick: number; health: number; inventory: Items; nearest_enemy?: { name: string; position: Point; distance: number } }> {
    const state = await this.op<{ tick: number; deaths: number; health: number; inventory: Items; nearest_enemy?: { name: string; position: Point; distance: number } }>("state");
    this.tick = state.tick;
    if (state.deaths > this.#deaths) {
      throw new Died(`the character died (${state.deaths} deaths so far)`);
    }
    if (state.tick > this.#until) {
      throw new TimeUp(`the game time given is up at ${clock(state.tick)}`);
    }
    return state;
  }

  #deaths = 0;
  #until = 0;

  /** minutes is the game time the script may take before it is stopped. */
  async begin(speed = 40, minutes = 30): Promise<void> {
    await this.dropTasks();
    const state = await this.alive();
    this.#deaths = state.deaths;
    this.#until = state.tick + minutes * 3600;
    this.usualSpeed = speed;
    await this.speed(speed);
    await this.lookOn();
  }

  /** Where the character is and what stands, for a script that only reads: what another one is doing goes on. */
  async lookOn(): Promise<void> {
    const { tick, position } = await this.op<{ tick: number; position: Point }>("state");
    this.tick = tick;
    this.position = position;
    await this.survey();
  }

  /** The speed a script plays at between its fights and waits. */
  usualSpeed = 40;

  async speed(speed: number): Promise<void> {
    await this.op("speed", { speed, idle_after: 1, idle_speed: 0.01 });
  }

  /** A character that is dead comes back ten seconds later: waits for that, and fails when it does not come. */
  async alive(): Promise<{ tick: number; deaths: number }> {
    await this.speed(60);
    for (let tries = 0; tries < 100; tries++) {
      try {
        return await this.op<{ tick: number; deaths: number }>("state");
      } catch (error) {
        if (!(error instanceof Died)) {
          throw error;
        }
        await sleep(100);
      }
    }
    throw new Error("the character has not come back from the dead");
  }

  /** What a script that was stopped left running goes on in the game and would pull the character its own way. */
  async dropTasks(): Promise<void> {
    const tasks = await this.op<Record<string, { id: number; status: string }>>("task");
    for (const task of Object.values(tasks).filter((t) => t.status === "running")) {
      await this.op("cancel", { task: task.id });
    }
  }

  end(): void {
    this.link.close();
  }

  async survey(): Promise<Entity[]> {
    const { tick, entities } = await this.op<{ tick: number; entities: Entity[] }>("survey");
    this.tick = tick;
    // A finished rocket and its shadow are things of their own, on the very spot of the silo.
    const list = Object.values(entities).filter((e) => !e.type.startsWith("rocket-silo-rocket"));
    this.standing = new Map(list.map((e) => [at(e), e]));
    return list;
  }

  async task(id: number, seconds = 240): Promise<Task> {
    const until = Date.now() + 600_000;
    for (;;) {
      const state = await this.op<Task>("task", { task: id });
      if (state.status !== "running") {
        return state;
      }
      // The game's time is what a thing may take, whatever speed it runs at; the clock on the wall is for a game that stands still.
      if (state.seconds! > seconds || Date.now() > until) {
        await this.op("cancel", { task: id });
        return { status: "timed out", detail: state };
      }
      await sleep(4);
    }
  }

  async go(to: Point, within = 8, mayTakeDown = true): Promise<void> {
    await this.watchOut();
    if (far(this.position, to) <= within) {
      return;
    }
    let result: Task = { status: "none" };
    for (const radius of [within - 0.5, within - 0.5, Math.max(1, within - 3)]) {
      const { task } = await this.op<{ task: number }>("walk_to", { position: to, radius });
      result = await this.task(task);
      this.position = (await this.op<{ position: Point }>("actor")).position;
      if (far(this.position, to) <= within) {
        return;
      }
      if (result.detail === "no path" && (await this.stepBeside(to, within))) {
        return;
      }
      // Held up by something the pathfinder thought passable: a rock or a wreck is mined, and from a few tiles aside there is another way.
      if (await this.clearGround({ name: "iron-chest", x: this.position.x, y: this.position.y })) {
        continue;
      }
      const angle = Math.random() * 2 * Math.PI;
      const aside = { x: this.position.x + 5 * Math.cos(angle), y: this.position.y + 5 * Math.sin(angle) };
      const step = await this.op<{ task: number }>("walk_to", { position: aside, straight: true });
      await this.task(step.task, 30);
      this.position = (await this.op<{ position: Point }>("actor")).position;
      if (far(this.position, to) <= within) {
        return;
      }
    }
    if (mayTakeDown && (await this.escape(to, within))) {
      return;
    }
    throw new Error(`could not walk to ${at(to)}: ${JSON.stringify(result)}, at ${at(this.position)}`);
  }

  /**
   * Walks to an open tile within reach of a place that is itself shut in by buildings: the pathfinder looks for a way to the
   * place, and finds none though it can be reached from outside.
   */
  async stepBeside(to: Point, within: number): Promise<boolean> {
    const R = Math.ceil(within) + 24, left = Math.floor(to.x) - R, top = Math.floor(to.y) - R, side = 2 * R + 1;
    const { rows } = await this.op<{ rows: Record<string, string> }>("terrain", { area: { left_top: { x: left, y: top }, right_bottom: { x: left + side, y: top + side } } });
    const open = Object.values(rows).map((row) => [...row].map((letter) => !"~#?BXOt".includes(letter)));
    // Every open tile that can be walked to from the edge of the area.
    const reached = new Set<number>();
    const next: number[] = [];
    const visit = (x: number, y: number) => {
      const i = y * side + x;
      if (open[y]?.[x] === true && !reached.has(i)) {
        reached.add(i);
        next.push(i);
      }
    };
    for (let i = 0; i < side; i++) {
      visit(i, 0);
      visit(i, side - 1);
      visit(0, i);
      visit(side - 1, i);
    }
    while (next.length > 0) {
      const i = next.pop()!, x = i % side, y = Math.floor(i / side);
      visit(x + 1, y);
      visit(x - 1, y);
      visit(x, y + 1);
      visit(x, y - 1);
    }
    const spots = [...reached].map((i) => ({ x: left + (i % side) + 0.5, y: top + Math.floor(i / side) + 0.5 }))
      .filter((spot) => far(spot, to) <= within - 0.8).sort((a, b) => far(a, this.position) - far(b, this.position));
    for (const spot of spots.filter((_, i) => i % 8 === 0).slice(0, 4)) {
      const { task } = await this.op<{ task: number }>("walk_to", { position: spot, radius: 0.5 });
      await this.task(task);
      this.position = (await this.op<{ position: Point }>("actor")).position;
      if (far(this.position, to) <= within) {
        return true;
      }
    }
    return false;
  }

  /** Shoots what has come close, before it does anything else. */
  async watchOut(within = 22): Promise<void> {
    const { nearest_enemy } = await this.check();
    if (this.hunting) {
      return;
    }
    if (nearest_enemy === undefined || nearest_enemy.distance > within || /spawner|worm/.test(nearest_enemy.name)) {
      return;
    }
    try {
      const { task } = await this.op<{ task: number }>("fight", { position: nearest_enemy.position, radius: 18, stop_health: 60 });
      const end = await this.task(task, 300);
      console.log(`  fought ${nearest_enemy.name} at ${Math.round(nearest_enemy.position.x)},${Math.round(nearest_enemy.position.y)}: ${end.status} ${JSON.stringify(end.detail)}`);
    } catch (error) {
      console.log("  no fight:", (error as Error).message);
    }
    this.position = (await this.op<{ position: Point }>("actor")).position;
  }

  /** Off when a script does its own fighting. */
  hunting = false;

  /** Taken down to get out from between buildings, and to be put back. */
  owed: Plan[] = [];

  /** Walled in by its own buildings, the character picks up the small ones nearest to it until there is a way. */
  async escape(to: Point, within: number): Promise<boolean> {
    // How far off its edge is: only what stands round the character walls it in.
    const gap = (e: Entity) => Math.max(Math.abs(e.x - this.position.x) - size(e)[0] / 2, Math.abs(e.y - this.position.y) - size(e)[1] / 2);
    const large = (e: Entity) => Number(/furnace|drill/.test(e.name));
    const near = [...this.standing.values()].filter((e) => /inserter|electric-pole|^pipe$|furnace|electric-mining-drill/.test(e.name) && gap(e) < 2.5)
      .sort((a, b) => large(a) - large(b) || gap(a) - gap(b)).slice(0, 12);
    for (const e of near) {
      if ((await this.mine(e.$handle)).status !== "done") {
        continue;
      }
      this.standing.delete(at(e));
      this.owed.push({ name: e.name, x: e.x, y: e.y, direction: e.direction });
      try {
        await this.go(to, within, false);
        return true;
      } catch (error) {
        // The next one, then.
        mustGoOn(error);
      }
    }
    return false;
  }

  /** Puts back what was taken down on the way. What has been used elsewhere since and cannot be made is left out: a layout that wants it finds it missing. */
  async settle(): Promise<void> {
    while (this.owed.length > 0) {
      const plan = this.owed.shift()!;
      if (this.standing.get(at(plan))?.name === plan.name) {
        continue;
      }
      if ((await this.have(plan.name)) === 0) {
        await this.craft({ [plan.name]: 1 }).catch((error: Error) => {
          mustGoOn(error);
          console.log(`  not put back: ${plan.name} ${at(plan)}: ${error.message}`);
        });
      }
      if ((await this.have(plan.name)) > 0) {
        await this.build(plan);
      }
    }
  }

  async inventory(): Promise<Items> {
    return (await this.op<{ inventory: Items }>("state")).inventory;
  }

  async have(item: string): Promise<number> {
    return (await this.op<{ count: number }>("actor", { count: item })).count;
  }

  /** Mines by hand from nature until the count is reached. */
  async gather(item: string, count: number, radius = 150): Promise<void> {
    const want = (await this.have(item)) + count;
    const skip: string[] = [];
    const problems: string[] = [];
    for (;;) {
      const held = await this.have(item);
      if (held >= want) {
        return;
      }
      const { sources } = await this.op<{ sources: Record<string, { $handle: number; key: string; position: Point; resource: boolean; within: number }> }>("sources", { item, radius, skip });
      const source = Object.values(sources)[0];
      if (source === undefined) {
        throw new Error(`nothing else gives ${item} within ${radius}: ${problems.slice(-4).join("; ")}`);
      }
      try {
        await this.go(source.position, source.within);
        const { task } = await this.op<{ task: number }>("mine", { entity: { $handle: source.$handle }, ...(source.resource ? { count: want - held } : {}) });
        const state = await this.task(task, source.resource ? 1800 : 60);
        if (/no room in the inventory/.test(JSON.stringify(state.detail))) {
          throw new Full(`the bag has no room for ${item}`);
        }
        if (state.status !== "done") {
          problems.push(JSON.stringify(state));
          skip.push(source.key);
        }
      } catch (error) {
        mustGoOn(error);
        if (error instanceof Full) {
          throw error;
        }
        problems.push((error as Error).message);
        skip.push(source.key);
      }
    }
  }

  /** Crafts by hand until the character holds these, making what goes into them on the way. */
  async craft(items: Items): Promise<void> {
    // What is made later may use up what was made before it: once more for those.
    for (const [name, count] of [...Object.entries(items), ...Object.entries(items), ...Object.entries(items)]) {
      const short = count - (await this.have(name));
      if (short <= 0) {
        continue;
      }
      const per = YIELD[name] ?? 1;
      const { started } = await this.op<{ started: number }>("craft", { recipe: name, count: Math.ceil(short / per) });
      await this.wait(1800, { crafted: true });
      if (started < Math.ceil(short / per)) {
        throw new Error(`crafted ${started * per} of ${short} ${name}: not enough to make more`);
      }
    }
  }

  /** Starts crafting these by hand and does not wait for them, as long as nothing else is being crafted. */
  async craftOnTheWay(item: string, count: number): Promise<void> {
    const { crafting } = await this.op<{ crafting: object }>("state");
    if (Object.keys(crafting).length === 0) {
      await this.op("craft", { recipe: item, count: Math.ceil(count / (YIELD[item] ?? 1)) });
    }
  }

  /** Places where no drill is built any more: no ore is left there. */
  readonly barren = new Set<string>();

  /** Places where something stood in the way that could not be moved, by the game's time from which they are tried again. */
  readonly blocked = new Map<string, number>();

  /** Lets game time pass, fast. Answers what ended it. */
  async wait(seconds: number, until?: Record<string, unknown>, speed = 1000): Promise<Task> {
    const { tick } = await this.check();
    for (;;) {
      const now = (await this.check()).tick;
      const left = seconds - (now - tick) / 60;
      if (left <= 0) {
        return { status: "done", detail: "the time passed" };
      }
      const { task } = await this.op<{ task: number }>("wait", { seconds: left, speed, until, stop_when_attacked: !this.hunting });
      const end = await this.task(task, left + 60);
      if (end.status !== "stopped") {
        return end;
      }
      // Hurt, or something was lost: whatever did it is dealt with before the wait goes on.
      await this.watchOut(30);
      await this.op("wait", { seconds: 1, speed: 60, stop_when_attacked: false }).then((t) => this.task((t as { task: number }).task));
    }
  }

  async build(plan: Plan, items?: Items): Promise<Entity | undefined> {
    if (items === undefined && plan.items !== undefined) {
      const held = await this.inventory();
      items = Object.fromEntries(Object.entries(plan.items).filter(([name, n]) => (held[name] ?? 0) >= n));
    }
    if (plan.name.endsWith("mining-drill")) {
      const { resources } = await this.op<{ resources?: Items }>("find", { near: { x: plan.x, y: plan.y }, radius: 1.5, type: "resource", limit: 1 });
      if (Object.keys(resources ?? {}).length === 0) {
        this.barren.add(at(plan));
        return undefined;
      }
    }
    for (const e of this.inTheWay(plan)) {
      if (e.name === "iron-chest" && plan.after !== undefined) {
        const { store } = this.rows.get(plan.after)!;
        if (this.standing.get(at(store)) === undefined && !this.barren.has(at(store))) {
          if ((await this.have(store.name)) === 0) {
            // The next round brings one.
            return undefined;
          }
          await this.build(store);
        }
        if (this.standing.get(at(store)) !== undefined) {
          await this.empty(e, store);
        }
      }
      await this.mineEntity(e);
    }
    await this.go(plan, 8.5);
    const place = async () => (await this.op<{ built: Entity & { position: Point } }>("build", { item: plan.name, position: { x: plan.x, y: plan.y }, direction: plan.direction ?? 0, recipe: plan.recipe, type: plan.type, items })).built;
    let built: Entity & { position: Point };
    try {
      built = await place();
    } catch (error) {
      // The character itself may stand in the way.
      if (!/blocked or out of reach/.test((error as Error).message)) {
        throw error;
      }
      if (!(await this.clearGround(plan)) && far(this.position, plan) <= 5) {
        await this.stepAway(plan);
      }
      try {
        built = await place();
      } catch (still) {
        if (!/blocked or out of reach/.test((still as Error).message)) {
          throw still;
        }
        // Left out for a while, rather than tried on every round: a biter goes, a building in the way is taken down.
        console.log(`  ${(still as Error).message}: left out`);
        this.blocked.set(at(plan), this.tick + 10 * 3600);
        return undefined;
      }
    }
    this.blocked.delete(at(plan));
    const entity: Entity = { ...built, x: built.position.x, y: built.position.y };
    // An assembler stands north until its recipe gives it a pipe to turn.
    for (let turns = 0; plan.recipe !== undefined && plan.direction !== undefined && entity.direction !== plan.direction && turns < 4; turns++) {
      entity.direction = (await this.op<{ direction: number }>("rotate", { entity: { $handle: entity.$handle } })).direction;
    }
    this.standing.set(at(entity), entity);
    if (plan.filters !== undefined) {
      await this.op("configure", { entity: { $handle: entity.$handle }, settings: { filters: plan.filters } });
    }
    return entity;
  }

  /** What the opening set down by hand where this is to stand: burner drills, their furnaces and chests. */
  inTheWay(plan: Plan): Entity[] {
    const [w, h] = size(plan);
    return [...this.standing.values()].filter((e) => {
      if ((plan.after === undefined && !["burner-mining-drill", "stone-furnace", "iron-chest"].includes(e.name)) || (e.name === plan.name && at(e) === at(plan))) {
        return false;
      }
      const [ew, eh] = size(e);
      return Math.abs(e.x - plan.x) < (w + ew) / 2 - 0.1 && Math.abs(e.y - plan.y) < (h + eh) / 2 - 0.1;
    });
  }

  /** Mines the wreckage, rocks and dead trees that lie where this is to stand. */
  async clearGround(plan: Plan): Promise<boolean> {
    const [w, h] = size(plan);
    const { entities } = await this.op<{ entities: Record<string, { $handle: number; name: string; type: string; position: Point }> }>("find", { near: { x: plan.x, y: plan.y }, radius: Math.max(w, h) / 2 + 2, force: "neutral", limit: 30 });
    // A tree is as thin as its trunk, a rock and a wreck are not.
    const lying = Object.values(entities).filter((e) => /wreck|rock/.test(e.name) || (e.type === "tree" && Math.abs(e.position.x - plan.x) < w / 2 + 1 && Math.abs(e.position.y - plan.y) < h / 2 + 1));
    let gone = false;
    for (const e of lying) {
      if ((await this.mine(e.$handle)).status === "done") {
        gone = true;
      }
    }
    return gone;
  }

  /** Mines a thing in reach, or the tree, rock or wreck that is out of reach or stands before it from close by. */
  async mine(handle: number): Promise<Task> {
    let end: Task = { status: "none" };
    for (let tries = 0; tries < 4; tries++) {
      end = await this.task((await this.op<{ task: number }>("mine", { entity: { $handle: handle } })).task);
      const { reason, position } = (end.detail ?? {}) as { reason?: string; position?: Point };
      if (position === undefined || (reason !== "out of reach" && reason !== "something is in front of it")) {
        return end;
      }
      // Trees and rocks are worked from close by.
      const { task } = await this.op<{ task: number }>("walk_to", { position, radius: 2 });
      await this.task(task, 30);
      this.position = (await this.op<{ position: Point }>("actor")).position;
    }
    return end;
  }

  /** Walks a few tiles off a place, whichever side is open. */
  async stepAway(from: Point): Promise<void> {
    for (const [dx, dy] of [[-5, 0], [5, 0], [0, -5], [0, 5], [-7, -7], [7, 7]] as const) {
      try {
        await this.go({ x: from.x + dx, y: from.y + dy }, 1.5);
        return;
      } catch (error) {
        // Another side may be open.
        mustGoOn(error);
      }
    }
    throw new Error(`no way off ${at(from)}`);
  }

  /** The entities of a belt, a pipe or a line of poles between two tiles, as the game's own rules lay it. */
  async route(item: string, from: Point, to: Point, more: Record<string, unknown> = {}): Promise<Plan[]> {
    const { entities } = await this.op<{ entities: Record<string, { name: string; position: Point; direction?: number; type?: string }> }>("route", { item, from, to, ...more }, 60_000);
    return Object.values(entities).map((e) => ({ name: e.name, x: e.position.x, y: e.position.y, direction: e.direction, type: e.type }));
  }

  /** Crafts what is short for a layout and builds what of it does not stand, nearest first in the order given. */
  async ensure(layout: Plan[]): Promise<number> {
    const todo = this.missing(layout);
    const cost: Items = {};
    for (const e of todo.filter((e) => this.standing.get(at(e))?.name === e.name)) {
      const there = this.standing.get(at(e))!;
      await this.go(e, 8.5);
      await this.op("configure", { entity: { $handle: there.$handle }, settings: { recipe: e.recipe } });
      there.recipe = e.recipe;
    }
    const absent = this.missing(todo);
    for (const e of absent) {
      cost[e.name] = (cost[e.name] ?? 0) + 1;
    }
    await this.craft(cost).catch((error: Error) => {
      mustGoOn(error);
      console.log(" ", error.message);
    });
    const held = await this.inventory();
    for (const e of absent) {
      if ((held[e.name] ?? 0) > 0) {
        held[e.name]!--;
        await this.build(e);
      }
    }
    return todo.length;
  }

  /** Whether the drills of a row have dug all they reach. */
  spent(name: string): boolean {
    const row = this.rows.get(name);
    if (row === undefined) {
      throw new Error(`no row ${name}`);
    }
    if (this.standing.get(at(row.next))?.name === row.next.name) {
      return true;
    }
    return row.drills.every((d) => this.barren.has(at(d)) || this.standing.get(at(d))?.status === "no_minable_resources");
  }

  /** What of a layout does not stand yet, each place once: two parts of a layout may share a pole. */
  missing(layout: Plan[]): Plan[] {
    const now = layout.filter((p) => (p.row === undefined || !this.spent(p.row)) && (p.after === undefined || this.spent(p.after)));
    const places = new Map(now.map((p) => [at(p), p]));
    return [...places.values()].filter((p) => {
      const there = this.standing.get(at(p));
      return !this.barren.has(at(p)) && (this.blocked.get(at(p)) ?? 0) <= this.tick && (there === undefined || (there.name !== p.name && BETTER[p.name] !== there.name) || p.change === true && there.recipe !== p.recipe);
    });
  }

  async put(entity: Entity, items: Items, slot?: string): Promise<Items> {
    await this.go(entity, 8.5);
    const { put } = await this.op<{ put: Items }>("put", { entity: { $handle: entity.$handle }, items, slot });
    return put;
  }

  async take(entity: Entity, items?: Items): Promise<Items> {
    await this.go(entity, 8.5);
    const { taken } = await this.op<{ taken: Items }>("take", { entity: { $handle: entity.$handle }, items });
    return taken;
  }

  async empty(chest: Entity, into: Point): Promise<void> {
    const store = this.standing.get(at(into));
    if (store === undefined) {
      throw new GameError(`no chest at ${at(into)} for what ${at(chest)} holds`);
    }
    // A bag nearly full takes it in a few loads.
    for (let load = 0; load < 8; load++) {
      const taken = await this.take(chest);
      if (Object.keys(taken).length === 0) {
        return;
      }
      await this.put(store, taken);
    }
  }

  async mineEntity(entity: Entity): Promise<void> {
    await this.go(entity, 8.5);
    const end = await this.mine(entity.$handle);
    if (end.status !== "done") {
      throw new GameError(`could not take down ${entity.name} at ${at(entity)}: ${JSON.stringify(end.detail)}`);
    }
    this.standing.delete(at(entity));
  }
}

/** The character can carry no more of what it gathers. */
export class Full extends Error {}

/** What does the work of a thing as well: it is not taken down for it. */
const BETTER: Record<string, string> = { "stone-furnace": "steel-furnace", "assembling-machine-1": "assembling-machine-2", "small-electric-pole": "medium-electric-pole" };

/** Recipes that make more than one. */
const YIELD: Record<string, number> = { "copper-cable": 2, "transport-belt": 2, "small-electric-pole": 2, "underground-belt": 2, "pipe-to-ground": 2, "iron-stick": 2, rail: 2, concrete: 10 };

export function add(total: Items, more: Items, times = 1): Items {
  for (const [name, n] of Object.entries(more)) {
    total[name] = (total[name] ?? 0) + n * times;
  }
  return total;
}

/** Game time as hours and minutes. */
export function clock(tick: number): string {
  const minutes = Math.floor(tick / 3600);
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}`;
}
