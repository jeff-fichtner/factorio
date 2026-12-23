import {
  boiler, cellPlan, coalBelt, coalChest, coalDrills, coalLine, copperEast, copperLine, copperWest, guards, ironEast, ironWest, labPoles, labs, moreCoal, powerLine, reserve, southLine, water,
} from "./layout.ts";
import type { Plan, Point } from "./player.ts";

/**
 * What stands, in the order it is wanted: whatever is missing first is built, or rebuilt, first. A stage is a plan to build or nests
 * to clear. A plan waits for the technologies its parts need, nests for the one in after.
 */
export interface Stage { name: string; plan?: Plan[]; nests?: Point[]; after?: string }

/** What is researched, group after group, each with all that leads to it. */
export const research: string[][] = [
  ["gun-turret", "military"],
  ["electric-mining-drill", "automation", "physical-projectile-damage-1", "logistic-science-pack", "steel-processing"],
];

const pair = (list: Plan[], from: number, to: number): Plan[] => list.slice(from * 2, to * 2);
const cells = (recipe: string, places: [number, number][]): Plan[] => places.flatMap(([col, row]) => cellPlan({ recipe, machine: "assembling-machine-1", col, row }));
const link: Plan[] = [{ name: "small-electric-pole", x: -13.5, y: 4.5 }];

export const stages: Stage[] = [
  { name: "power", plan: [...water, ...boiler(0, "top"), ...reserve, ...powerLine, ...labPoles] },
  { name: "two labs", plan: labs.slice(0, 2) },
  { name: "nests to the north", after: "gun-turret", nests: [{ x: 40, y: -160 }, { x: -80, y: -200 }, { x: 160, y: -120 }] },
  { name: "coal by hand", plan: [...coalLine, ...coalChest] },
  { name: "iron east 0-2", plan: [...southLine, ...ironEast.plans.slice(0, 3).flat()] },
  { name: "guards 0-1", plan: pair(guards, 0, 2) },
  { name: "guards 2-5", plan: pair(guards, 2, 6) },
  { name: "copper 0-2", plan: [...copperLine, ...copperWest.plans.slice(0, 3).flat()] },
  { name: "four labs", plan: labs.slice(0, 4) },
  { name: "coal belt", plan: [...coalDrills(0), ...coalBelt] },
  { name: "boiler 1", plan: boiler(1, "top") },
  { name: "guards 6-7", plan: pair(guards, 6, 8) },
  { name: "more coal", plan: moreCoal },
  { name: "iron east", plan: ironEast.plans.flat() },
  { name: "coal belt drills", plan: [...coalDrills(1), ...coalDrills(2)] },
  { name: "boiler 2", plan: boiler(2, "top") },
  { name: "copper west", plan: copperWest.plans.flat() },
  { name: "gears and red", plan: [...link, ...cellPlan({ recipe: "iron-gear-wheel", machine: "assembling-machine-1", col: 0, row: 0 }), ...[1, 2, 3, 4].flatMap((row) => cellPlan({ recipe: "automation-science-pack", machine: "assembling-machine-1", col: 0, row }))] },
  { name: "magazines", plan: cellPlan({ recipe: "firearm-magazine", machine: "assembling-machine-1", col: 0, row: 5 }) },
  { name: "eight labs", plan: labs.slice(0, 8) },
  { name: "guards", plan: guards },
  { name: "green", plan: [
    ...cells("logistic-science-pack", [[1, 2], [1, 3], [1, 4]]), ...cells("copper-cable", [[2, 2]]), ...cells("electronic-circuit", [[2, 3]]), ...cells("inserter", [[2, 0]]), ...cells("transport-belt", [[2, 1]]),
    ...cells("logistic-science-pack", [[2, 4], [2, 5]]),
    ...[-46, -36].flatMap((x) => [-3, 23].flatMap((y) => [{ name: "gun-turret", x, y }, { name: "gun-turret", x: x + 2, y }])),
  ] },
  { name: "iron west", plan: ironWest.plans.flat() },
  { name: "boiler 3", plan: boiler(3, "top") },
  { name: "copper east", plan: copperEast.plans.flat() },
];
