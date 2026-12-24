import type { Cell } from "./layout.ts";
import type { Items, Plan } from "./player.ts";

/**
 * What stands, in the order it is wanted: whatever is missing first is built, or rebuilt, first. A stage is a plan to build, or nests to
 * clear: those known within reach of the factory, with the kit named. It waits for the technologies its parts need and for the one in after.
 */
export interface Stage { name: string; plan?: Plan[]; reach?: number; kit?: Items; after?: string }

/** What is researched, group after group, each with all that leads to it, and what is made beside the science in the meantime. */
export const research: { wanted: string[]; extra?: Items }[] = [
  { wanted: ["gun-turret", "military", "electric-mining-drill"] },
  { wanted: ["automation", "logistic-science-pack", "radar"] },
  { wanted: ["physical-projectile-damage-1", "steel-processing", "weapon-shooting-speed-1", "fast-inserter", "automation-2", "advanced-material-processing", "repair-pack"] },
  { wanted: ["heavy-armor", "oil-gathering", "electric-energy-distribution-1"], extra: { "steel-plate": 300, "engine-unit": 10 } },
  { wanted: ["military-science-pack", "physical-projectile-damage-2", "weapon-shooting-speed-2"], extra: { "steel-plate": 400 } },
  { wanted: ["plastics", "sulfur-processing", "chemical-science-pack"], extra: { "steel-plate": 400 } },
  { wanted: ["mining-productivity-1", "productivity-module", "physical-projectile-damage-3", "weapon-shooting-speed-3", "research-speed-1"], extra: { "steel-plate": 400 } },
  { wanted: ["advanced-oil-processing", "lubricant", "low-density-structure"], extra: { "steel-plate": 400 } },
  { wanted: ["railway", "advanced-material-processing-2", "production-science-pack", "utility-science-pack", "research-speed-2"], extra: { "steel-plate": 400 } },
  { wanted: ["rocket-fuel", "concrete", "physical-projectile-damage-4"], extra: { "steel-plate": 1200, "processing-unit": 400, "low-density-structure": 400, "rocket-fuel": 200, "electric-engine-unit": 200, concrete: 1000, pipe: 100 } },
  { wanted: ["rocket-silo"], extra: { "steel-plate": 1200, "processing-unit": 1200, "low-density-structure": 1000, "rocket-fuel": 1000, "electric-engine-unit": 200, concrete: 1000, pipe: 100 } },
];

const make = (machine: string, recipes: (string | [string, number])[]): Cell[] => recipes.flatMap((r) => (typeof r === "string" ? [{ recipe: r, machine }] : Array.from({ length: r[1] }, () => ({ recipe: r[0], machine }))));
const FIRST = "assembling-machine-1", SECOND = "assembling-machine-2";

/** The machines between chests, by the stage they are built in and in the order of the stages. */
export const CELLS: Record<string, Cell[]> = {
  magazines: make(FIRST, ["firearm-magazine"]),
  "gears and red": make(FIRST, [["iron-gear-wheel", 3], ["automation-science-pack", 4]]),
  green: make(FIRST, ["electronic-circuit", "copper-cable", "inserter", "transport-belt", ["logistic-science-pack", 5]]),
  "military science": make(FIRST, ["firearm-magazine", ["piercing-rounds-magazine", 2], "grenade", "stone-wall", ["military-science-pack", 2]]),
  engines: make(SECOND, ["pipe", ["engine-unit", 2], "iron-gear-wheel"]),
  "advanced circuits": make(SECOND, ["copper-cable", ["advanced-circuit", 3]]),
  modules: make(SECOND, ["productivity-module"]),
  "blue science": make(SECOND, [["chemical-science-pack", 2]]),
  "more engines": make(SECOND, [["engine-unit", 2], ["advanced-circuit", 3], "chemical-science-pack"]),
  "rails and furnaces": make(SECOND, ["iron-stick", "rail", "electric-furnace", "production-science-pack"]),
  "low density": make(SECOND, [["low-density-structure", 3]]),
  "robots and yellow science": make(SECOND, ["flying-robot-frame", "utility-science-pack"]),
  "more science": make(SECOND, ["rail", ["production-science-pack", 2], "productivity-module", "utility-science-pack", ["advanced-circuit", 2], ["chemical-science-pack", 2]]),
};

/** Guns in one stage: pairs from this many posts. */
const POSTS = 4;

/** The stages from the parts of a site. Parts this map had no room for are left out. */
export function stagesOf(parts: Record<string, Plan[]>, posts: Plan[][]): Stage[] {
  const out: Stage[] = [];
  const used = new Set<string>();
  /** One stage from parts, by their names. */
  const build = (name: string, from: string[] = [name], after?: string) => {
    const plan = from.flatMap((n) => { used.add(n); return parts[n] ?? []; });
    if (plan.length > 0) {
      out.push({ name, plan: [...plan], ...(after === undefined ? {} : { after }) });
    }
  };
  const groups = Array.from({ length: Math.ceil(posts.length / POSTS) }, (_, i) => posts.slice(i * POSTS, (i + 1) * POSTS).flat());
  /** Guns from the first group to before the last: a share of all there are. */
  const guns = (from: number, to: number, after: string) => {
    for (let i = Math.round(from * groups.length); i < Math.round(to * groups.length); i++) {
      out.push({ name: `guns ${i}`, plan: groups[i]!, after });
    }
  };
  const series = (name: string) => Object.keys(parts).filter((n) => n.startsWith(`${name} `) && /\d$/.test(n)).forEach((n) => build(n));

  build("power", ["water", "engine", "lab poles"]);
  build("two labs");
  build("coal by hand");
  guns(0, 0.12, "gun-turret");
  out.push({ name: "nests near by", after: "gun-turret", reach: 150, kit: { "gun-turret": 10, "firearm-magazine": 150 } });
  build("iron 0");
  build("copper 0");
  build("four labs");
  build("coal belt");
  build("boiler 1");
  build("stone");
  guns(0.12, 0.35, "electric-mining-drill");
  build("magazines");
  build("iron 1");
  out.push({ name: "nests further off", after: "electric-mining-drill", reach: 230, kit: { "gun-turret": 16, "firearm-magazine": 350 } });
  build("gears and red");
  build("more coal");
  build("coal belt drills");
  build("boiler 2");
  build("first radar");
  build("copper 1");
  guns(0.35, 0.5, "automation");
  build("green");
  build("eight labs");
  build("iron ore");
  guns(0.5, 0.75, "logistic-science-pack");
  build("steel 0");
  build("iron 2");
  build("boiler 3");
  build("copper 2");
  build("radars");
  guns(0.75, 1, "logistic-science-pack");
  build("circuits 0-1", ["circuits 0", "circuits 1"]);
  build("engines");
  build("steel 1");
  const faster = (metal: string) => {
    parts[`faster ${metal}`] = [0, 1, 2].flatMap((n) => parts[`${metal} ${n}`] ?? []).map((e) => (e.name === "stone-furnace" ? { ...e, name: "steel-furnace" } : e));
    build(`faster ${metal}`);
  };
  faster("iron");
  build("boiler 4");
  build("refineries", ["oil poles", "refineries", "oil water"]);
  build("military science");
  faster("copper");
  series("iron again");
  series("copper again");
  build("raw stone");
  build("plastic and sulfur");
  build("advanced circuits");
  build("blue science");
  build("sixteen labs");
  build("boiler 5");
  build("circuits 2-3", ["circuits 2", "circuits 3"]);
  build("more engines");
  build("steel 2");
  build("modules");
  build("acid");
  build("boiler 6");
  build("crackers");
  build("oil lines");
  build("second recipe");
  build("low density");
  build("rails and furnaces");
  build("processing units");
  build("robots and yellow science");
  build("more science");
  build("boiler 7");
  build("rocket fuel");
  build("concrete");
  build("boiler 8");
  build("boiler 9");
  build("silo");
  build("fuel from gas");
  const left = Object.keys(parts).filter((n) => !used.has(n));
  if (left.length > 0) {
    throw new Error(`no stage builds ${left.join(", ")}`);
  }
  return out;
}
