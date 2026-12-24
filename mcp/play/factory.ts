import { readFileSync } from "node:fs";
import { join } from "node:path";
import { add, clock, far, Player, type Entity, type Items, type Plan, type Point, at } from "./player.ts";

/** The factory as a whole: what is still needed for the rocket, and the hauling that keeps every machine fed for it. */

interface Recipe { time: number; in: Items; out: Items; fluids?: string[] }
interface Tech { pre: string[]; count?: number; time?: number; packs?: Items; trigger?: unknown }
const DATA = JSON.parse(readFileSync(join(import.meta.dirname, "prototypes.json"), "utf8")) as { recipes: Record<string, Recipe>; technologies: Record<string, Tech>; stack: Items; unlocks: Record<string, string> };
export const recipes = DATA.recipes;
export const technologies = DATA.technologies;
/** The technologies a layout waits for: those that bring what is built and what is made in it. */
export function neededFor(plan: Plan[]): Set<string> {
  const names = plan.flatMap((e) => [e.name, ...(e.recipe === undefined ? [] : [recipeFor(e.recipe)])]);
  return new Set(names.map((n) => DATA.unlocks[n]).filter((t) => t !== undefined));
}
const FROM_THE_START = new Set(["steam-power", "electronics", "automation-science-pack"]);
/** What each stage waits for. One whose parts need no technology waits for what the one before it does, so that none is built out of its turn. */
export function waitsFor<S extends { plan?: Plan[]; after?: string }>(stages: S[]): Map<S, Set<string>> {
  const needs = new Map<S, Set<string>>();
  let before = new Set<string>();
  for (const s of stages) {
    const own = new Set([...neededFor(s.plan ?? []), ...(s.after === undefined ? [] : [s.after])].filter((t) => !FROM_THE_START.has(t)));
    before = own.size === 0 ? before : own;
    needs.set(s, before);
  }
  return needs;
}
export const stackOf = (item: string) => DATA.stack[item] ?? 50;

/** What no hand can make: its recipe takes a fluid, it comes out of a furnace, or it is for assemblers only. */
const byMachine = (item: string) => item === "engine-unit" || (recipes[recipeFor(item)]?.fluids?.length ?? 0) > 0 || item.endsWith("-plate") || item === "stone-brick" || item === "rocket-part";

const RAW = new Set(["iron-ore", "copper-ore", "coal", "stone", "water", "crude-oil", "wood", "petroleum-gas", "light-oil", "heavy-oil"]);
const RECIPE_FOR: Record<string, string> = { "solid-fuel": "solid-fuel-from-light-oil" };
export const recipeFor = (item: string) => RECIPE_FOR[item] ?? item;
const SPEED: Record<string, number> = { "assembling-machine-1": 0.5, "assembling-machine-2": 0.75, "stone-furnace": 1, "steel-furnace": 2, "electric-furnace": 2, "chemical-plant": 1 };

/** A machine fed from chests: which chest gives it which ingredients. */
export interface Station { recipe: string; machine: Entity; inputs: { chest: Entity; items: string[] }[]; output?: Entity }

/** The technologies still to research for these, in an order that can be followed. */
export function path(wanted: string[], done: Set<string>): string[] {
  const order: string[] = [];
  const visit = (name: string) => {
    if (done.has(name) || order.includes(name)) {
      return;
    }
    const tech = technologies[name];
    if (tech === undefined) {
      throw new Error(`no technology ${name}`);
    }
    tech.pre.forEach(visit);
    order.push(name);
  };
  wanted.forEach(visit);
  return order;
}

/** Those of a path that labs can be set to now: the ones a trigger brings, and what waits on such a one, are left out. */
export function researchable(left: string[], done: Set<string>): string[] {
  const open = new Set(done);
  const out: string[] = [];
  for (const name of left) {
    const tech = technologies[name]!;
    if (tech.count !== undefined && tech.pre.every((pre) => open.has(pre))) {
      open.add(name);
      out.push(name);
    }
  }
  return out;
}

/** What gets productivity modules, in the order of the ore they save, and how many each takes. */
const FITTED = ["lab", "production-science-pack", "utility-science-pack", "chemical-science-pack", "rocket-part", "electronic-circuit", "advanced-circuit", "processing-unit", "low-density-structure", "engine-unit"];
const MODULE = "productivity-module";
const fits = (e: Entity): number => {
  const slots = { lab: 2, "assembling-machine-2": 2, "rocket-silo": 4 }[e.name] ?? 0;
  return FITTED.includes(e.name === "lab" ? "lab" : e.name === "rocket-silo" ? "rocket-part" : e.recipe ?? "") ? slots : 0;
};

/** Shares what there is among those that ask for it, each by how much it asks; what is over after that goes out one by one, so that few packs among many labs still reach some. */
export function shareOut(asked: Items[], there: Items): Items[] {
  const demand: Items = {};
  asked.forEach((items) => add(demand, items));
  const out: Items[] = asked.map(() => ({}));
  for (const [item, n] of Object.entries(demand)) {
    let left = Math.min(n, Math.floor(there[item] ?? 0));
    const share = left / n;
    asked.forEach((items, i) => {
      const part = Math.floor((items[item] ?? 0) * share);
      if (part > 0) {
        out[i]![item] = part;
        left -= part;
      }
    });
    for (let i = 0; i < asked.length && left > 0; i++) {
      if ((asked[i]![item] ?? 0) > (out[i]![item] ?? 0)) {
        out[i]![item] = (out[i]![item] ?? 0) + 1;
        left--;
      }
    }
  }
  return out;
}

export class Factory {
  readonly p: Player;
  /** Seconds of work a machine is given at a visit. */
  horizon = 1200;
  /** Where modules are in already, by place: a machine that is also fed modules does not show it. */
  fitted = new Set<string>();
  /** What the character keeps for building, never handed out. */
  keep: Items = {};
  /** What is to be made besides the science still needed. */
  extra: Items = {};
  wanted: string[] = [];
  /** Technologies whose science is made ahead, so that machines never wait for the last few packs of one. */
  ahead: string[] = [];
  /** All that is wanted later: labs work on that while what is wanted now waits for something to be built. */
  later: string[] = [];
  /** Only fuel is brought round: everything else is wanted for building. */
  fuelOnly = false;
  #all: Entity[] = [];
  /** Machines whose products an inserter carries off. */
  readonly #fed = new Set<Entity>();
  tick = 0;

  /** Where iron and coal lie at home: for digging by hand when no drill does. */
  readonly #iron: Point;
  readonly #coal: Point;

  constructor(p: Player, { iron, coal }: { iron: Point; coal: Point }) {
    this.p = p;
    this.#iron = iron;
    this.#coal = coal;
  }

  async look(): Promise<Entity[]> {
    // An outpost's chests are not the factory's stores: it takes a trip to get to them.
    this.#all = (await this.p.survey()).filter(this.p.home);
    return this.#all;
  }

  /** The machines between chests, read from where the inserters stand. */
  stations(): Station[] {
    const tile = new Map<string, Entity>();
    const half: Record<string, number> = { "iron-chest": 0.5, "steel-chest": 0.5, "assembling-machine-1": 1.5, "assembling-machine-2": 1.5, "stone-furnace": 1, "steel-furnace": 1, "chemical-plant": 1.5, "rocket-silo": 4.5, boiler: 1.5 };
    for (const e of this.#all) {
      const h = half[e.name];
      if (h !== undefined) {
        const [w, d] = e.name === "boiler" ? [1.5, 1] : [h, h];
        for (let x = e.x - w; x < e.x + w; x++) {
          for (let y = e.y - d; y < e.y + d; y++) {
            tile.set(`${Math.floor(x)},${Math.floor(y)}`, e);
          }
        }
      }
    }
    const find = (x: number, y: number) => tile.get(`${Math.floor(x)},${Math.floor(y)}`);
    const machines = new Map<Entity, Station>();
    const station = (e: Entity): Station => {
      let s = machines.get(e);
      if (s === undefined) {
        s = { recipe: e.recipe ?? "", machine: e, inputs: [] };
        machines.set(e, s);
      }
      return s;
    };
    const feeds: [Entity, Entity][] = [];
    for (const i of this.#all.filter((e) => e.type === "inserter")) {
      const [dx, dy] = i.direction === 0 ? [0, -1] : i.direction === 4 ? [1, 0] : i.direction === 8 ? [0, 1] : [-1, 0];
      const from = find(i.x + dx, i.y + dy), to = find(i.x - dx, i.y - dy);
      if (from !== undefined && to !== undefined) {
        feeds.push([from, to]);
      }
    }
    const isChest = (e: Entity) => e.name.endsWith("-chest");
    for (const [from, to] of feeds) {
      if (isChest(from) && !isChest(to) && !station(to).inputs.some((i) => i.chest === from)) {
        station(to).inputs.push({ chest: from, items: [] });
      }
      if (!isChest(from) && isChest(to)) {
        station(from).output = to;
      }
    }
    this.#fed.clear();
    for (const s of machines.values()) {
      if (s.output !== undefined) {
        this.#fed.add(s.machine);
      }
    }
    const out = [...machines.values()].filter((s) => s.inputs.length > 0);
    for (const s of out) {
      if (s.machine.name === "boiler") {
        s.recipe = "steam";
        s.inputs[0]!.items = ["coal"];
        continue;
      }
      if (s.machine.name.endsWith("furnace")) {
        s.recipe = "steel-plate";
        s.inputs[0]!.items = ["iron-plate", "coal"];
        continue;
      }
      const wants = Object.keys(recipes[s.recipe]?.in ?? {}).filter((i) => !(recipes[s.recipe]!.fluids ?? []).includes(i));
      const direct = feeds.filter(([from, to]) => to === s.machine && !isChest(from)).map(([from]) => from.recipe);
      const fed = wants.filter((i) => !direct.includes(i));
      if (s.inputs.length === 1) {
        s.inputs[0]!.items = fed;
      } else {
        fed.forEach((item, k) => s.inputs[k % s.inputs.length]!.items.push(item));
      }
    }
    return out;
  }

  /** Where each item can be taken from: chests that are not a machine's input, and furnaces nothing else empties. */
  #sources(stations: Station[]): Map<string, Entity[]> {
    const inputs = new Set(stations.flatMap((s) => s.inputs.map((i) => i.chest)));
    const sources = new Map<string, Entity[]>();
    for (const e of this.#all) {
      const isStore = e.name.endsWith("-chest") && !inputs.has(e);
      const isFurnace = e.name.endsWith("furnace") && !stations.some((s) => s.machine === e) && !this.#fed.has(e);
      if (isStore || isFurnace || (e.name === "container")) {
        for (const item of Object.keys(e.holds ?? {})) {
          if (isFurnace && !/plate|brick/.test(item)) {
            continue;
          }
          (sources.get(item) ?? sources.set(item, []).get(item)!).push(e);
        }
      }
    }
    return sources;
  }

  /** Everything the force has of each item, wherever it lies. */
  stock(held: Items): Items {
    const total = { ...held };
    for (const e of this.#all) {
      add(total, e.holds ?? {});
    }
    return total;
  }

  /** How often each recipe must still run for the goal, given what there is. */
  crafts(goal: Items, stock: Items): Items {
    const left = { ...stock };
    const runs: Items = {};
    const visit = (item: string, count: number) => {
      const use = Math.min(left[item] ?? 0, count);
      left[item] = (left[item] ?? 0) - use;
      count -= use;
      if (count <= 0 || RAW.has(item)) {
        if (count > 0) {
          runs[item] = (runs[item] ?? 0) + count;
        }
        return;
      }
      const name = recipeFor(item);
      const recipe = recipes[name];
      if (recipe === undefined || name.endsWith("-plate") && name !== "steel-plate") {
        runs[item] = (runs[item] ?? 0) + count;
        return;
      }
      const times = count / (recipe.out[item] ?? 1);
      runs[name] = (runs[name] ?? 0) + times;
      for (const [part, n] of Object.entries(recipe.in)) {
        visit(part, n * times);
      }
    };
    for (const [item, count] of Object.entries(goal)) {
      visit(item, count);
    }
    return runs;
  }

  async researched(): Promise<Set<string>> {
    const done = new Set<string>();
    const answer = await this.p.op<{ technologies: Record<string, boolean> }>("situation", { technologies: Object.keys(technologies) });
    for (const [name, is] of Object.entries(answer.technologies)) {
      if (is) {
        done.add(name);
      }
    }
    return done;
  }

  /** Fills the research queue along the path to what is wanted. */
  async study(done: Set<string>): Promise<{ left: string[]; current?: string; progress: number }> {
    const wanted = path(this.wanted, done);
    const made = new Set(this.#all.map((e) => e.recipe));
    const filler = researchable(wanted, done).length > 0 ? [] : researchable(path(this.later, done), done).filter((name) => Object.keys(technologies[name]!.packs ?? {}).every((pack) => made.has(pack)));
    const left = [...wanted, ...filler.slice(0, 3).filter((name) => !wanted.includes(name))];
    const state = await this.p.op<{ research: { current?: string; progress: number } }>("state");
    // Packs are made for what is wanted now: anything else at the head of the queue would wait for its packs for ever.
    const astray = state.research.current !== undefined && left.length > 0 && !left.includes(state.research.current);
    if (astray) {
      await this.p.op("research", { action: "cancel" });
    }
    if (state.research.current === undefined || astray) {
      const { queue } = await this.p.op<{ queue: unknown }>("research", { action: "list" });
      if (Object.keys(queue as object).length === 0) {
        for (const name of researchable(left, done).slice(0, 6)) {
          try {
            await this.p.op("research", { action: "add", technology: name });
          } catch (error) {
            console.log(`  research ${name}: ${(error as Error).message}`);
          }
        }
      }
    }
    const now = (await this.p.op<{ research: { current?: string; progress: number } }>("state")).research;
    return { left, ...now };
  }

  /** One tour: collects what is needed from where it lies and brings it to every machine, lab and furnace that wants it. */
  async tour(): Promise<{ short: Items; delivered: number }> {
    const p = this.p;
    await this.look();
    const state = await p.op<{ inventory: Items; tick: number }>("state");
    this.tick = state.tick;
    const held = state.inventory;
    const done = await this.researched();
    const study = await this.study(done);
    const stations = this.stations();
    await this.#restart(held);

    // What is still to be made, from the end back.
    const unfitted = done.has(MODULE) ? this.#unfitted() : [];
    const extra = add({ ...this.extra }, { [MODULE]: unfitted.reduce((n, e) => n + fits(e), 0) });
    const goal: Items = { ...extra };
    for (const name of study.left) {
      const t = technologies[name]!;
      const part = name === study.current ? 1 - study.progress : 1;
      add(goal, t.packs ?? {}, Math.ceil((t.count ?? 0) * part));
    }
    for (const name of path(this.ahead, new Set([...done, ...study.left]))) {
      const t = technologies[name]!;
      add(goal, t.packs ?? {}, t.count ?? 0);
    }
    const stock = this.stock(held);
    const remaining = this.crafts(goal, stock);

    const needs: { entity: Entity; items: Items; weight: number }[] = [];
    const want = (entity: Entity, item: string, target: number, least = 0.5) => {
      const has = entity.holds?.[item] ?? 0;
      if (target > 0 && has < target * least) {
        const found = needs.find((n) => n.entity === entity) ?? needs[needs.push({ entity, items: {}, weight: 1 }) - 1]!;
        found.items[item] = (found.items[item] ?? 0) + Math.ceil(target - has);
      }
    };

    // Machines, those nearest the goal first, so that what they use sets how much the ones before them make.
    for (const s of stations.filter((s) => s.recipe === "steam")) {
      want(s.inputs[0]!.chest, "coal", (stock.coal ?? 0) > 2500 ? 500 : 80);
    }
    const using: Items = {};
    const order = [...new Set(stations.map((s) => s.recipe))].sort((a, b) => depth(b) - depth(a));
    for (const name of this.fuelOnly ? [] : order) {
      const recipe = recipes[name];
      if (recipe === undefined) {
        continue;
      }
      const group = stations.filter((s) => s.recipe === name);
      if (group.length === 0) {
        continue;
      }
      const product = Object.keys(recipe.out)[0]!;
      const yields = recipe.out[product]!;
      const loose = this.#stored(product, stations) + (held[product] ?? 0);
      // Science is made as fast as it goes; of all else what is ordered, and enough ahead for what uses it.
      const enough = product.endsWith("-science-pack") ? Infinity : (extra[product] ?? 0) + (using[product] ?? 0) * (this.horizon > 1200 ? 1.2 : 2.5);
      // What lies inside other machines counts as stock but cannot be had: what is asked for now is made in any case.
      const asked = Math.max(0, ((using[product] ?? 0) - loose) / yields);
      const runs = Math.min(Math.max(remaining[name] ?? 0, asked), Math.max(0, (enough - loose) / yields));
      for (const s of group) {
        const speed = SPEED[s.machine.name] ?? 1;
        const can = (this.horizon * speed) / recipe.time;
        const give = Math.min(can, Math.ceil(runs / group.length));
        // What comes by pipe is nobody's errand, but its maker has to be fed for it.
        for (const fluid of recipe.fluids ?? []) {
          using[fluid] = (using[fluid] ?? 0) + (recipe.in[fluid] ?? 0) * give;
        }
        for (const { chest, items } of s.inputs) {
          const slots = items.reduce((n, i) => n + Math.ceil(((recipe.in[i] ?? 0) * give) / stackOf(i)), 0);
          const fit = slots > 28 ? 28 / slots : 1;
          for (const item of items) {
            if (item === "coal" && name === "steel-plate") {
              want(chest, "coal", give > 0 ? 40 : 0);
            } else {
              const amount = Math.floor((recipe.in[item] ?? 0) * give * fit);
              using[item] = (using[item] ?? 0) + (recipe.in[item] ?? 0) * give * fit;
              want(chest, item, amount);
            }
          }
        }
      }
    }

    // Labs share the packs there are.
    const labs = this.#all.filter((e) => e.name === "lab");
    const current = study.current === undefined ? undefined : technologies[study.current];
    if (current?.packs !== undefined) {
      const units = Math.ceil(Math.max(this.horizon / current.time!, 4));
      for (const lab of labs) {
        for (const [pack, n] of Object.entries(current.packs)) {
          want(lab, pack, Math.min(units * n, 150, Math.ceil(((goal[pack] ?? 0) + 4) / labs.length)));
        }
      }
    }
    // The silo takes the makings of two parts at a time: its chests hold those of thirty.
    for (const { chest, items } of stations.filter((s) => s.machine.name === "rocket-silo").flatMap((s) => s.inputs)) {
      for (const item of items) {
        want(chest, item, recipes["rocket-part"]!.in[item]! * 30);
      }
    }
    // Everything that burns coal and is fed by hand.
    // Until electric drills dig it, coal is dear.
    const dear = !this.#all.some((e) => e.name === "electric-mining-drill" && far(e, this.#coal) < 60);
    for (const e of this.#all) {
      const target = { "stone-furnace": dear ? 8 : 30, "steel-furnace": 30, "burner-mining-drill": dear ? 8 : 15, boiler: dear ? 20 : 5 }[e.name];
      if (target !== undefined && !stations.some((s) => s.machine === e)) {
        want(e, "coal", target, 0.6);
      }
    }
    // The better rounds go to the turrets once there are plenty beyond what science takes.
    const rounds = this.#stored("piercing-rounds-magazine", stations) >= 200 ? "piercing-rounds-magazine" : "firearm-magazine";
    for (const e of this.#all.filter((e) => e.name === "gun-turret")) {
      const loaded = (e.holds?.["piercing-rounds-magazine"] ?? 0) + (e.holds?.["firearm-magazine"] ?? 0);
      // A turret takes one kind at a time.
      const same = (e.holds?.["piercing-rounds-magazine"] ?? 0) > 0 ? "piercing-rounds-magazine" : loaded > 0 ? "firearm-magazine" : rounds;
      if (loaded < 5) {
        want(e, same, 10);
      }
    }
    await this.#dig(needs, stations, held);
    const { short, delivered } = await this.haul(needs, stations, held);
    await p.settle();
    await this.#unload();
    await this.#fit(unfitted);
    await this.#mend();
    return { short, delivered };
  }

  /** Puts back what fills the bag after furnaces and chests were taken down: with no room left nothing can be hauled or mined. */
  async #unload(): Promise<void> {
    const held = await this.p.inventory();
    const sources = this.#sources(this.stations());
    const room = (e: Entity) => 3000 - Object.entries(e.holds ?? {}).reduce((sum, [item, n]) => sum + (n * 100) / stackOf(item), 0);
    for (const [item, keep] of Object.entries({ "iron-ore": 0, "copper-ore": 0, "iron-plate": 800, "copper-plate": 800, "stone-brick": 200, stone: 200, coal: 400 })) {
      const chests = (sources.get(item.replace("-ore", "-plate")) ?? []).filter((e) => e.name === "iron-chest").sort((x, y) => room(y) - room(x));
      let left = held[item] ?? 0;
      for (const e of chests) {
        if (left < keep + 200 || room(e) < 200) {
          break;
        }
        const put = await this.p.put(e, { [item]: left - keep });
        left -= put[item] ?? 0;
        e.holds![item] = (e.holds![item] ?? 0) + (put[item] ?? 0);
      }
    }
  }

  #unfitted(): Entity[] {
    const rank = (e: Entity) => FITTED.indexOf(e.name === "lab" ? "lab" : e.name === "rocket-silo" ? "rocket-part" : e.recipe!);
    return this.#all.filter((e) => fits(e) > 0 && !this.fitted.has(at(e)) && (e.recipe === "production-science-pack" || (e.holds?.[MODULE] ?? 0) < fits(e))).sort((a, b) => rank(a) - rank(b));
  }

  /** Puts modules into the machines that save most ore by them, as many as lie about. */
  async #fit(unfitted: Entity[]): Promise<void> {
    if (unfitted.length === 0) {
      return;
    }
    const wanted = unfitted.reduce((n, e) => n + fits(e), 0);
    const there = this.#stored(MODULE, this.stations()) + (await this.p.have(MODULE));
    if (there < Math.min(4, wanted)) {
      return;
    }
    await this.fetch({ [MODULE]: Math.min(wanted, there, 24) });
    let left = await this.p.have(MODULE);
    for (const e of unfitted) {
      if (left < fits(e)) {
        return;
      }
      const put = await this.p.put(e, { [MODULE]: fits(e) }, "modules");
      left -= put[MODULE] ?? 0;
      this.fitted.add(at(e));
    }
  }

  /** Repairs the turrets that suffered most, a few on each tour. */
  async #mend(): Promise<void> {
    const hurt = this.#all.filter((e) => e.name === "gun-turret" && (e.health ?? 400) < 260).sort((a, b) => a.health! - b.health!).slice(0, 6);
    if (hurt.length === 0) {
      return;
    }
    const packs = { "repair-pack": 2 * hurt.length };
    if ((await this.p.have("repair-pack")) < hurt.length) {
      const lacking = await this.fetch(this.bill(packs, await this.p.inventory()));
      if (Object.keys(lacking).length > 0) {
        return;
      }
      await this.p.craft(packs).catch((error: Error) => { if (!/not enough to make more/.test(error.message)) { throw error; } });
    }
    for (const e of hurt) {
      if ((await this.p.have("repair-pack")) === 0) {
        return;
      }
      await this.p.go(e, 8);
      const { task } = await this.p.op<{ task?: number }>("repair", { entity: { $handle: e.$handle } });
      if (task !== undefined) {
        await this.p.task(task, 120);
      }
    }
  }

  /** Boilers gone cold stop the drills that dig their coal: the first of it is dug by hand. */
  async #restart(held: Items): Promise<void> {
    const boilers = this.#all.filter((e) => e.name === "boiler");
    const cold = boilers.filter((e) => (e.holds?.coal ?? 0) < 2);
    if (cold.length * 2 < boilers.length || cold.length === 0) {
      return;
    }
    const lying = this.#sources(this.stations()).get("coal") ?? [];
    const need = cold.length * 30;
    console.log(`  ${clock(this.tick)} ${cold.length} boilers without coal`);
    for (const e of lying) {
      if ((held.coal ?? 0) < need) {
        const taken = await this.p.take(e, { coal: Math.min(need, e.holds!.coal!) });
        held.coal = (held.coal ?? 0) + (taken.coal ?? 0);
        e.holds!.coal! -= taken.coal ?? 0;
      }
    }
    if ((held.coal ?? 0) < need) {
      await this.p.gather("coal", need - (held.coal ?? 0));
      held.coal = need;
    }
    for (const e of cold) {
      await this.p.put(e, { coal: 30 });
      held.coal! -= 30;
    }
  }

  /** Brings iron ore, from chests where there is some and dug by hand where not, to furnaces that stand idle on the iron: the way out when no drill feeds them. */
  async ironByHand(count: number): Promise<void> {
    const idle = this.#all.filter((e) => e.name.endsWith("furnace") && far(e, this.#iron) < 60 && e.recipe !== "copper-plate" && (e.holds?.["copper-ore"] ?? 0) + (e.holds?.["copper-plate"] ?? 0) + (e.holds?.stone ?? 0) === 0 && (e.holds?.["iron-ore"] ?? 0) === 0).slice(0, 12);
    if (idle.length === 0) {
      return;
    }
    // Only what can be fetched counts: ore that lies in a furnace stays there.
    await this.fetch({ "iron-ore": 50 * idle.length });
    const held = await this.p.have("iron-ore");
    if (held < count) {
      console.log(`  ${clock(this.tick)} digs ${count - held} iron ore by hand`);
      await this.p.go(this.#iron, 12);
      await this.p.gather("iron-ore", count - held, 60);
    } else {
      count = held;
    }
    const coal = await this.p.have("coal");
    if (coal < 5 * idle.length) {
      await this.fetch({ coal: 100 });
    }
    for (const e of idle) {
      await this.p.put(e, { "iron-ore": Math.floor(count / idle.length) });
      if ((e.holds?.coal ?? 0) < 3) {
        await this.p.put(e, { coal: 5 }, "fuel");
      }
    }
    await this.p.wait(count / idle.length / 0.3);
  }

  /** Digs coal by hand when what lies about does not fill the fires: nothing else brings the first of it to the drills that dig more. */
  async #dig(needs: { items: Items }[], stations: Station[], held: Items): Promise<void> {
    const wanted = needs.reduce((n, e) => n + (e.items.coal ?? 0), 0);
    const there = this.#stored("coal", stations) + (held.coal ?? 0);
    if (wanted < 40 || there >= wanted * 0.6) {
      return;
    }
    await this.p.go(this.#coal, 12);
    await this.p.gather("coal", Math.min(60, Math.ceil(wanted - there)), 60);
    held.coal = await this.p.have("coal");
  }

  #stored(item: string, stations: Station[]): number {
    return (this.#sources(stations).get(item) ?? []).reduce((n, e) => n + (e.holds?.[item] ?? 0), 0);
  }

  /** Collects and delivers, in as many rounds as the character's pockets take. */
  async haul(needs: { entity: Entity; items: Items }[], stations: Station[], held: Items): Promise<{ short: Items; delivered: number }> {
    const sources = this.#sources(stations);
    const free: Items = {};
    for (const [item, n] of Object.entries(held)) {
      free[item] = Math.max(0, n - (this.keep[item] ?? 0));
    }
    const demand: Items = {};
    needs.forEach((n) => add(demand, n.items));
    const short: Items = {};
    const there: Items = {};
    for (const [item, n] of Object.entries(demand)) {
      there[item] = (free[item] ?? 0) + (sources.get(item) ?? []).reduce((sum, e) => sum + (e.holds?.[item] ?? 0), 0);
      if (there[item] < n) {
        short[item] = Math.ceil(n - there[item]);
      }
    }
    const shares = shareOut(needs.map((n) => n.items), there);
    const todo = needs.map((n, i) => ({ entity: n.entity, items: shares[i]! })).filter((n) => Object.keys(n.items).length > 0);
    let delivered = 0;
    const room = Math.max(20, 72 - Object.keys(this.keep).reduce((n, i) => n + Math.ceil((held[i] ?? 0) / stackOf(i)), 0));
    while (todo.length > 0) {
      // A load that fits, from neighbours in one corner of the factory first.
      const load: typeof todo = [];
      const total: Items = {};
      todo.sort((a, b) => region(a.entity) - region(b.entity));
      while (todo.length > 0) {
        const next = todo[0]!;
        const after = add({ ...total }, next.items);
        const slots = Object.entries(after).reduce((n, [i, c]) => n + Math.ceil(c / stackOf(i)), 0);
        if (slots > room && load.length > 0) {
          break;
        }
        load.push(todo.shift()!);
        Object.assign(total, after);
      }
      const visits = new Map<Entity, Items>();
      for (const [item, n] of Object.entries(total)) {
        let missing = n - (free[item] ?? 0);
        const from = [...(sources.get(item) ?? [])].sort((a, b) => (b.holds?.[item] ?? 0) - (a.holds?.[item] ?? 0));
        for (const e of from) {
          if (missing <= 0) {
            break;
          }
          const take = Math.min(missing, e.holds?.[item] ?? 0);
          if (take > 0) {
            const list = visits.get(e) ?? visits.set(e, {}).get(e)!;
            list[item] = take;
            missing -= take;
          }
        }
      }
      for (const e of tourOf(p0(this.p), [...visits.keys()])) {
        const taken = await this.p.take(e, visits.get(e));
        for (const [item, n] of Object.entries(taken)) {
          e.holds![item] = (e.holds![item] ?? 0) - n;
          free[item] = (free[item] ?? 0) + n;
        }
      }
      for (const e of tourOf(p0(this.p), load.map((l) => l.entity))) {
        const items: Items = {};
        for (const [item, n] of Object.entries(load.find((l) => l.entity === e)!.items)) {
          const give = Math.min(n, free[item] ?? 0);
          if (give > 0) {
            items[item] = give;
          }
        }
        if (Object.keys(items).length > 0) {
          const put = await this.p.put(e, items, e.name.endsWith("furnace") ? "fuel" : undefined);
          for (const [item, n] of Object.entries(put)) {
            free[item] = (free[item] ?? 0) - n;
            delivered += n;
          }
        }
      }
    }
    return { short, delivered };
  }

  /** Brings items into the character's hands from wherever they lie; crafts nothing. Answers what is still missing. */
  async fetch(items: Items): Promise<Items> {
    await this.look();
    const held = await this.p.inventory();
    const stations = this.stations();
    const sources = this.#sources(stations);
    // Once the stores are empty, what machines were given to work on is taken back: a repair may be what makes more of it.
    const feeds = stations.filter((s) => s.recipe !== "steam").flatMap((s) => s.inputs.map((i) => i.chest));
    const visits = new Map<Entity, Items>();
    const missing: Items = {};
    for (const [item, n] of Object.entries(items)) {
      let left = n - (held[item] ?? 0);
      const byAmount = (a: Entity, b: Entity) => (b.holds?.[item] ?? 0) - (a.holds?.[item] ?? 0);
      for (const e of [...[...(sources.get(item) ?? [])].sort(byAmount), ...feeds.filter((e) => (e.holds?.[item] ?? 0) > 0).sort(byAmount)]) {
        if (left <= 0) {
          break;
        }
        const take = Math.min(left, e.holds?.[item] ?? 0);
        const list = visits.get(e) ?? visits.set(e, {}).get(e)!;
        list[item] = take;
        left -= take;
      }
      if (left > 0) {
        missing[item] = left;
      }
    }
    for (const e of tourOf(p0(this.p), [...visits.keys()])) {
      await this.p.take(e, visits.get(e));
    }
    return missing;
  }

  /** What crafting these by hand takes from what lies about, given what is held: parts made already before plates to make them of. */
  bill(items: Items, held: Items): Items {
    const left = { ...held };
    const lying: Items = {};
    for (const [item, from] of this.#sources(this.stations())) {
      lying[item] = from.reduce((n, e) => n + (e.holds?.[item] ?? 0), 0);
    }
    const out: Items = {};
    const visit = (item: string, count: number, top: boolean) => {
      const use = Math.min(left[item] ?? 0, count);
      left[item] = (left[item] ?? 0) - use;
      out[item] = (out[item] ?? 0) + use;
      count -= use;
      if (count <= 0) {
        return;
      }
      const recipe = recipes[recipeFor(item)];
      const made = Math.min(lying[item] ?? 0, count);
      if (made > 0 && !(top && item === "firearm-magazine")) {
        lying[item]! -= made;
        out[item] = (out[item] ?? 0) + made;
        count -= made;
        if (count <= 0) {
          return;
        }
      }
      if (RAW.has(item) || byMachine(item) || recipe === undefined) {
        out[item] = (out[item] ?? 0) + count;
        return;
      }
      const times = Math.ceil(count / (recipe.out[item] ?? 1));
      for (const [part, n] of Object.entries(recipe.in)) {
        visit(part, n * times, false);
      }
    };
    for (const [item, n] of Object.entries(items)) {
      visit(item, n, true);
    }
    return out;
  }

  /** From the trees near by, or from further off where there are none. */
  async #wood(n: number): Promise<void> {
    await this.p.gather("wood", Math.max(100, n), 100).catch(async (error: Error) => {
      if (!/nothing else gives wood/.test(error.message)) {
        throw error;
      }
      await this.p.gather("wood", Math.max(100, n), 300);
    });
  }

  /** Builds as much of a layout as its makings allow, in its order. Answers what the next piece lacks, or nothing when it is whole. */
  async buildSome(layout: Plan[]): Promise<Items> {
    // Medium poles reach further and take no wood, which may lie among nests.
    const pole = (await this.researched()).has("electric-energy-distribution-1") ? "medium-electric-pole" : "small-electric-pole";
    for (;;) {
      const todo = this.p.missing(layout).map((e) => (e.name === "small-electric-pole" ? { ...e, name: pole } : e));
      if (todo.length === 0) {
        return {};
      }
      // The whole of it if there is enough, else half as much, and so on.
      // Poles go first: they cost next to nothing, and what makes the rest may be waiting for one.
      let part = [...todo.filter((e) => e.name.endsWith("-pole")), ...todo.filter((e) => !e.name.endsWith("-pole"))];
      let lacking: Items = {};
      for (;;) {
        const cost: Items = {};
        part.forEach((e) => { cost[e.name] = (cost[e.name] ?? 0) + 1; });
        const held = await this.p.inventory();
        lacking = await this.fetch(this.bill(cost, held));
        if (Object.keys(lacking).length === 0) {
          break;
        }
        for (const [raw, n] of Object.entries(lacking)) {
          if (raw === "wood") {
            await this.#wood(n);
          } else if (raw === "stone") {
            await this.p.gather("stone", n);
          }
        }
        if (Object.keys(lacking).every((i) => i === "wood" || i === "stone")) {
          break;
        }
        if (part.length === 1) {
          return lacking;
        }
        part = part.slice(0, Math.ceil(part.length / 2));
      }
      await this.p.ensure(part);
      const left = this.p.missing(layout);
      if (left.length >= todo.length) {
        // The makings were there and still nothing came of them: not researched, say, or something in the way.
        return { [left[0]!.name]: left.length };
      }
    }
  }

}

const p0 = (p: Player) => ({ x: p.position.x, y: p.position.y });
/** Neighbours come one after another: strips across the factory, each from west to east. */
const region = (e: Entity) => Math.floor(e.y / 50) * 10_000 + e.x;

/** A short way round these places: always the nearest next. */
function tourOf(from: { x: number; y: number }, places: Entity[]): Entity[] {
  const left = [...places];
  const out: Entity[] = [];
  let here = from;
  while (left.length > 0) {
    let best = 0;
    for (let i = 1; i < left.length; i++) {
      if (far(left[i]!, here) < far(left[best]!, here)) {
        best = i;
      }
    }
    here = left[best]!;
    out.push(...left.splice(best, 1));
  }
  return out;
}

const depths = new Map<string, number>();
/** How many steps of making stand between an item and what comes out of the ground. */
export function depth(name: string): number {
  const known = depths.get(name);
  if (known !== undefined) {
    return known;
  }
  depths.set(name, 0);
  const recipe = recipes[name];
  const d = recipe === undefined || RAW.has(name) ? 0 : 1 + Math.max(0, ...Object.keys(recipe.in).map((i) => (RAW.has(i) ? 0 : depth(recipeFor(i)))));
  depths.set(name, d);
  return d;
}
