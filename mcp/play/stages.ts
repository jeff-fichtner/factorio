import {
  beltEast, beltNorth, beltSouth, beltWest, blueLine, boiler, cellPlan, circuitLine, circuitPlan, coalBelt, coalChest, coalDrills, coalLine, copperEast, copperLine, copperAgain, copperWest, faster, ironAgain, ironEdge, ironRim, ironStrip, ironEast, ironWest, labPoles, labs, magazines, moreCoal, piercing,
  powerLine, powerTurrets, radars, rawStone, reserve, southLine, steelLine, steelPlan, stoneAgain, stoneField, turretsEast, turretsNorth, turretsSouth, turretsWest, turretsWestInner, water, westLine, yardTurrets,
} from "./layout.ts";
import * as oil from "./oil.ts";
import type { Items, Plan, Point } from "./player.ts";

/**
 * What stands, in the order it is wanted: whatever is missing first is built, or rebuilt, first. A stage is a plan to build, or nests
 * to clear with the kit named. It waits for the technologies its parts need and for the one in after.
 */
export interface Stage { name: string; plan?: Plan[]; nests?: Point[]; kit?: Items; after?: string }

/** What is researched, group after group, each with all that leads to it, and what is made beside the science in the meantime. */
export const research: { wanted: string[]; extra?: Items }[] = [
  { wanted: ["gun-turret", "military", "electric-mining-drill"] },
  { wanted: ["automation", "logistic-science-pack"] },
  { wanted: ["physical-projectile-damage-1", "steel-processing", "weapon-shooting-speed-1", "fast-inserter", "automation-2", "advanced-material-processing", "repair-pack"] },
  { wanted: ["heavy-armor", "physical-projectile-damage-2", "weapon-shooting-speed-2", "military-science-pack"], extra: { "steel-plate": 200 } },
  { wanted: ["oil-gathering", "plastics", "sulfur-processing", "chemical-science-pack"], extra: { "steel-plate": 400 } },
  { wanted: ["mining-productivity-1", "productivity-module", "physical-projectile-damage-3", "weapon-shooting-speed-3", "research-speed-1"], extra: { "steel-plate": 400 } },
  { wanted: ["mining-productivity-2", "advanced-oil-processing", "lubricant", "low-density-structure"], extra: { "steel-plate": 400 } },
  { wanted: ["railway", "advanced-material-processing-2", "production-science-pack", "utility-science-pack", "research-speed-2"], extra: { "steel-plate": 400 } },
  { wanted: ["rocket-fuel", "concrete", "physical-projectile-damage-4"], extra: { "steel-plate": 1200, "processing-unit": 400, "low-density-structure": 400, "rocket-fuel": 200, "electric-engine-unit": 200, concrete: 1000, pipe: 100 } },
  { wanted: ["rocket-silo"], extra: { "steel-plate": 1200, "processing-unit": 1200, "low-density-structure": 1000, "rocket-fuel": 1000, "electric-engine-unit": 200, concrete: 1000, pipe: 100 } },
];

const cells = (machine: string, list: [string, number, number][]): Plan[] => list.flatMap(([recipe, col, row]) => cellPlan({ recipe, machine, col, row }));
const FIRST = "assembling-machine-1", SECOND = "assembling-machine-2";
/** Turrets come after the belt that fills them, which waits for the machine that makes the magazines. */
const spread = (name: string, parts: Plan[][]): Stage[] => parts.map((plan, i) => ({ name: `${name} ${i}`, plan, after: "automation" }));

/** Three rows at a time: what their chests hold has to fit in the bag. */
const threes = (name: string, rows: Plan[][]): Stage[] => rows.flatMap((_, i) => (i % 3 === 0 ? [{ name: `${name} ${i / 3}`, plan: rows.slice(i, i + 3).flat() }] : []));

export const stages: Stage[] = [
  { name: "power", plan: [...water, ...boiler(0, "top"), ...reserve, ...powerLine, ...labPoles] },
  { name: "radars", plan: radars, after: "production-science-pack" },
  { name: "two labs", plan: labs.slice(0, 2) },
  { name: "nests to the north", after: "gun-turret", nests: [{ x: 40, y: -160 }, { x: -80, y: -200 }, { x: 160, y: -120 }], kit: { "gun-turret": 10, "firearm-magazine": 150 } },
  { name: "power turrets", after: "electric-mining-drill", plan: powerTurrets },
  { name: "coal by hand", plan: [...coalLine, ...coalChest] },
  { name: "iron east 0-3", plan: [...southLine, ...ironEast.plans.slice(0, 4).flat()] },
  { name: "copper 0-2", plan: [...copperLine, ...copperWest.plans.slice(0, 3).flat()] },
  { name: "four labs", plan: labs.slice(0, 4) },
  { name: "coal belt", plan: [...coalDrills(0), ...coalBelt] },
  { name: "boiler 1", plan: boiler(1, "top") },
  { name: "stone", plan: [...westLine, ...stoneField.plans.flat()] },
  { name: "magazines", plan: magazines },
  { name: "north belt", plan: beltNorth },
  ...spread("north turrets", turretsNorth.slice(0, 7)),
  { name: "iron east", plan: ironEast.plans.flat() },
  { name: "yard turrets", after: "electric-mining-drill", plan: yardTurrets },
  { name: "nests to the east", after: "electric-mining-drill", nests: [{ x: 280, y: -40 }], kit: { "gun-turret": 16, "firearm-magazine": 350 } },
  { name: "gears and red", plan: cells(FIRST, [["iron-gear-wheel", 0, 0], ["iron-gear-wheel", 0, 7], ["iron-gear-wheel", 0, 8], ["automation-science-pack", 0, 1], ["automation-science-pack", 0, 2], ["automation-science-pack", 0, 3], ["automation-science-pack", 0, 4]]) },
  { name: "more coal", plan: moreCoal },
  { name: "coal belt drills", plan: [...coalDrills(1), ...coalDrills(2)] },
  { name: "boiler 2", plan: boiler(2, "top") },
  { name: "copper west", plan: copperWest.plans.flat() },
  { name: "green", plan: cells(FIRST, [
    ["electronic-circuit", 2, 3], ["copper-cable", 2, 2], ["inserter", 2, 0], ["transport-belt", 2, 1],
    ["logistic-science-pack", 1, 2], ["logistic-science-pack", 1, 3], ["logistic-science-pack", 1, 4], ["logistic-science-pack", 2, 4], ["logistic-science-pack", 2, 5],
  ]) },
  { name: "eight labs", plan: labs.slice(0, 8) },
  { name: "west belt", plan: beltWest },
  ...spread("west turrets", turretsWest),
  { name: "south belt", plan: beltSouth },
  ...spread("south turrets", turretsSouth),
  { name: "east belt", plan: beltEast },
  ...spread("east turrets", turretsEast),
  ...spread("inner west turrets", turretsWestInner),
  ...spread("more north turrets", turretsNorth.slice(7)),
  { name: "first steel", plan: [...steelLine, ...[0, 1, 2, 3, 4].flatMap((col) => steelPlan(col, 0, "stone-furnace"))] },
  { name: "iron west", plan: ironWest.plans.flat() },
  { name: "boiler 3", plan: boiler(3, "top") },
  { name: "copper east", plan: copperEast.plans.flat() },
  { name: "military science", plan: cells(FIRST, [["firearm-magazine", 1, -2], ["piercing-rounds-magazine", 1, -3], ["grenade", 0, -2], ["stone-wall", 0, -3], ["military-science-pack", 0, -4], ["military-science-pack", 0, -5]]) },
  { name: "piercing rounds", plan: piercing },
  { name: "circuits 0-1", plan: [...circuitLine, ...circuitPlan(0, SECOND), ...circuitPlan(1, SECOND)] },
  { name: "more steel", plan: [0, 1, 2, 3, 4].flatMap((col) => steelPlan(col, 1, "steel-furnace")) },
  { name: "faster iron", plan: [...faster(ironEast.plans), ...faster(ironWest.plans)] },
  { name: "faster copper", plan: [...faster(copperWest.plans), ...faster(copperEast.plans)] },
  ...threes("iron again", ironAgain),
  { name: "iron rim", plan: ironRim },
  { name: "iron edge", plan: ironEdge },
  ...threes("iron strip again", [ironStrip]),
  ...threes("copper again", copperAgain),
  { name: "stone again 0", plan: stoneAgain },
  { name: "raw stone", plan: rawStone },
  { name: "engines", plan: cells(SECOND, [["pipe", 0, 5], ["engine-unit", 1, 0], ["engine-unit", 1, 1], ["iron-gear-wheel", 1, 7]]) },
  { name: "wells", plan: [...oil.oilPoles, ...oil.wellPoles, ...oil.wells, ...oil.wellTurrets] },
  { name: "boiler 4", plan: boiler(0, "bottom") },
  { name: "refineries", plan: [...oil.refineries, ...oil.crudeLine, ...oil.water] },
  { name: "plastic and sulfur", plan: [...oil.plastics, ...oil.sulfurCell] },
  { name: "advanced circuits", plan: cells(SECOND, [["copper-cable", 0, 6], ["advanced-circuit", 3, 0], ["advanced-circuit", 3, 1], ["advanced-circuit", 3, 2]]) },
  { name: "modules", plan: cells(SECOND, [["productivity-module", 2, 9]]) },
  { name: "blue science", plan: [...blueLine, ...cells(SECOND, [["chemical-science-pack", 3, 6], ["chemical-science-pack", 3, 7]])] },
  { name: "sixteen labs", plan: labs },
  { name: "boiler 5", plan: [...boiler(1, "bottom"), ...coalDrills(3)] },
  { name: "circuits 2-3", plan: [...circuitPlan(2, SECOND), ...circuitPlan(3, SECOND)] },
  { name: "more engines", plan: cells(SECOND, [["engine-unit", 1, 5], ["engine-unit", 1, 6], ["advanced-circuit", 3, 3], ["advanced-circuit", 3, 4], ["advanced-circuit", 3, 5], ["chemical-science-pack", 3, 8]]) },
  { name: "last steel", plan: [0, 1, 2, 3, 4].flatMap((col) => steelPlan(col, 2, "steel-furnace")) },
  { name: "acid", plan: oil.acidCell },
  { name: "boiler 6", plan: [...boiler(2, "bottom"), ...coalDrills(4)] },
  { name: "crackers", plan: oil.crackers },
  { name: "oil lines", plan: oil.oilLines },
  { name: "second recipe", plan: oil.secondRecipe },
  { name: "rails and furnaces", plan: cells(SECOND, [["iron-stick", 2, 6], ["rail", 2, 7], ["electric-furnace", 2, 8], ["production-science-pack", 3, 9]]) },
  { name: "low density", plan: cells(SECOND, [["low-density-structure", 1, 8], ["low-density-structure", 1, 9], ["low-density-structure", 1, 10]]) },
  { name: "processing units", plan: [...oil.processingUnits, ...oil.batteries, ...oil.electricMotors] },
  { name: "robots and yellow science", plan: cells(SECOND, [["flying-robot-frame", 2, 10], ["utility-science-pack", 3, 10]]) },
  { name: "more science", plan: cells(SECOND, [["rail", 0, 11], ["production-science-pack", 1, 11], ["production-science-pack", 1, 12], ["productivity-module", 1, 13], ["utility-science-pack", 2, 11], ["advanced-circuit", 3, -4], ["advanced-circuit", 3, -3], ["chemical-science-pack", 0, 9], ["chemical-science-pack", 0, 10]]) },
  { name: "boiler 7", plan: boiler(3, "bottom") },
  { name: "rocket fuel", plan: [...oil.solidFuel, ...oil.rocketFuels] },
  { name: "concrete", plan: oil.concreteCell },
  { name: "silo", plan: [{ name: "small-electric-pole", x: 5.5, y: 32.5 }, { name: "small-electric-pole", x: -1.5, y: 32.5 }, { name: "small-electric-pole", x: -7.5, y: 32.5 }, { name: "rocket-silo", x: 10.5, y: 32.5, recipe: "rocket-part" }, ...[30.5, 31.5, 34.5].flatMap((y): Plan[] => [{ name: "iron-chest", x: 4.5, y }, { name: "inserter", x: 5.5, y, direction: 12 }])] },
];
