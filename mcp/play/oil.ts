import { pipeline } from "./pipes.ts";
import type { Plan, Point } from "./player.ts";

/**
 * Oil: three refineries, and two rows of machines on one line of pipes at y 60.5, as one block with coordinates of its own (BLOCK), which
 * site.ts sets down as a whole. Crude oil comes in from the south, water from the north.
 * North of that line stand the machines that use a fluid, south of it those that make one, so each part of the line holds one fluid:
 * petroleum gas in the west, then acid, then lubricant. Machines on light oil and concrete stand south of the refineries.
 */

const N = 0, E = 4, S = 8, W = 12;
const REFINERIES = [52.5, 60.5, 68.5];
const small = (x: number, y: number): Plan => ({ name: "small-electric-pole", x, y });
/** The ground the block takes, and the tiles beyond its edge where its two pipes end. */
export const BLOCK = { left: 45, top: 54, right: 112, bottom: 81 };
export const CRUDE_INLET: Point = { x: 90.5, y: 81.5 }, WATER_INLET: Point = { x: 46.5, y: 53.5 };

/** A machine with a chest it is fed from and one it fills, its fluid side south or north. x is the machine's middle. */
function cell(x: number, y: number, machine: string, recipe: string, direction: number, feeds: "both" | "in" | "out" = "both"): Plan[] {
  const side = direction === S ? -1 : 1;
  return [
    small(x - 2, y + side), small(x + 2, y + side),
    { name: machine, x, y, direction, recipe },
    ...(feeds !== "out" ? [{ name: "iron-chest", x: x - 3, y }, { name: "inserter", x: x - 2, y, direction: W }] : []),
    ...(feeds !== "in" ? [{ name: "inserter", x: x + 2, y, direction: W }, { name: "iron-chest", x: x + 3, y }] : []),
  ];
}

const UPPER = 58.5, MIDDLE = 62.5, LOWER = 78.5;
const plastic = [53.5, 61.5], sulfur = 69.5, units = [77.5, 85.5], battery = 93.5, motors = 101.5;
const lightCrackers = [56.5, 64.5], acid = 81.5, lube = 100.5, heavyCracker = 106.5;
const solid = [53.5, 61.5], rocketFuel = [69.5, 77.5], concrete = 85.5;

/** Along the top of the upper row, from the iron, and down to the refineries and the lower row. */
export const oilPoles: Plan[] = [
  ...[...Array(10)].map((_, i) => small(45.5 + 6 * i, 55.5)), small(104.5, 55.5),
  ...[60.5, 66.5, 72.5, 76.5].map((y) => small(45.5, y)), ...[53.5, 59.5, 65.5, 71.5, 77.5, 83.5].map((x) => small(x + 3, 75.5)), small(50.5, 75.5), small(56.5, 71.5), small(64.5, 71.5),
];

/** From the inlet to the refineries. */
export const crude: Plan[] = pipeline([[90.5, 80.5], [90.5, 73.5], [69.5, 73.5], [61.5, 73.5], [53.5, 73.5]]);

/** Where a pumpjack gives its oil, from its middle, by the way it faces. */
export const JACK_OUTPUTS: { direction: number; x: number; y: number }[] = [{ direction: N, x: 1, y: -2 }, { direction: E, x: 2, y: 1 }, { direction: S, x: -1, y: 2 }, { direction: W, x: -2, y: -1 }];

/** Water for sulfur, the first of the machines that need it. */
export const water: Plan[] = [
  ...pipeline([[46.5, 54.5], [46.5, 64.5], [lightCrackers[0]! + 1, 64.5], [lightCrackers[1]! + 1, 64.5], [sulfur + 1, 64.5]]),
  ...[60.5, 61.5, 62.5, 63.5].map((y): Plan => ({ name: "pipe", x: sulfur + 1, y })),
];

/** Refineries on the first recipe, crude to petroleum gas, whose line is y 67.5 and then y 60.5. */
export const refineries: Plan[] = [
  ...REFINERIES.map((x): Plan => ({ name: "oil-refinery", x, y: 70.5, direction: N, recipe: "basic-oil-processing" })),
  ...pipeline([[70.5, 67.5], [62.5, 67.5], [54.5, 67.5], [47.5, 67.5], [47.5, 60.5], ...[plastic[0]! - 1, lightCrackers[0]! - 1, plastic[1]! - 1, lightCrackers[1]! - 1, sulfur - 1].map((x): [number, number] => [x, 60.5])]),
];

/**
 * The second recipe: light and heavy oil besides, with water. Machines come before the pipes that reach them: one that stands without
 * its recipe lets a fluid through from one pipe to another. Light oil runs on y 66.5, heavy oil on y 65.5.
 */
export const secondRecipe: Plan[] = REFINERIES.map((x): Plan => ({ name: "oil-refinery", x, y: 70.5, direction: N, recipe: "advanced-oil-processing", change: true }));
export const crackers: Plan[] = [
  ...lightCrackers.flatMap((x): Plan[] => [{ name: "chemical-plant", x, y: MIDDLE, direction: S, recipe: "light-oil-cracking" }, small(x + 2, MIDDLE)]),
  { name: "chemical-plant", x: heavyCracker, y: MIDDLE, direction: S, recipe: "heavy-oil-cracking" }, small(heavyCracker + 2, MIDDLE),
  { name: "chemical-plant", x: lube, y: MIDDLE, direction: S, recipe: "lubricant" }, small(lube + 2, MIDDLE),
];
export const oilLines: Plan[] = [
  ...REFINERIES.map((x): Plan => ({ name: "pipe", x, y: 67.5 })),
  ...pipeline([[52.5, 66.5], [lightCrackers[0]! - 1, 66.5], [60.5, 66.5], [lightCrackers[1]! - 1, 66.5], [68.5, 66.5], [73.5, 66.5], [heavyCracker + 3, 66.5], [heavyCracker + 3, 60.5], [heavyCracker + 1, 60.5]]),
  ...lightCrackers.flatMap((x): Plan[] => [{ name: "pipe", x: x - 1, y: 64.5 }, { name: "pipe", x: x - 1, y: 65.5 }]),
  ...REFINERIES.flatMap((x): Plan[] => [{ name: "pipe", x: x - 2, y: 67.5 }, { name: "pipe", x: x - 2, y: 66.5 }]),
  ...pipeline([[50.5, 65.5], [58.5, 65.5], [66.5, 65.5], [lube - 1, 65.5], [heavyCracker - 1, 65.5]]),
  { name: "pipe", x: lube - 1, y: 64.5 }, { name: "pipe", x: heavyCracker - 1, y: 64.5 },
  ...pipeline([[acid - 1, 64.5], [heavyCracker + 1, 64.5]]),
  ...pipeline([[46.5, 64.5], [46.5, 74.5], [51.5, 74.5], [59.5, 74.5], [67.5, 74.5]]),
  ...REFINERIES.map((x): Plan => ({ name: "pipe", x: x - 1, y: 73.5 })),
];

export const plastics: Plan[] = plastic.flatMap((x) => cell(x, UPPER, "chemical-plant", "plastic-bar", S));
/**
 * What one of the plastic plants makes once the rocket is all that is left: hardly anything else takes the gas by then, and refineries full of it
 * stop, which ends the light oil that rocket fuel is made of. The other goes on with the plastic that low density structures take.
 */
export const gasFuel: Plan[] = plastic.slice(1).map((x): Plan => ({ name: "chemical-plant", x, y: UPPER, direction: S, recipe: "solid-fuel-from-petroleum-gas", change: true }));
export const sulfurCell: Plan[] = cell(sulfur, UPPER, "chemical-plant", "sulfur", S, "out");
export const acidCell: Plan[] = [
  ...cell(acid, MIDDLE, "chemical-plant", "sulfuric-acid", S, "in"),
  ...pipeline([[sulfur + 1, 64.5], [acid - 1, 64.5]]),
  ...pipeline([[units[0]!, 60.5], [acid - 1, 60.5], [units[1]!, 60.5], [battery - 1, 60.5]]),
];
export const processingUnits: Plan[] = units.flatMap((x) => cell(x, UPPER, "assembling-machine-2", "processing-unit", S));
export const batteries: Plan[] = cell(battery, UPPER, "chemical-plant", "battery", S);
export const electricMotors: Plan[] = cell(motors, UPPER, "assembling-machine-2", "electric-engine-unit", S).concat([{ name: "pipe", x: lube + 1, y: 60.5 }]);
export const solidFuel: Plan[] = solid.flatMap((x) => cell(x, LOWER, "chemical-plant", "solid-fuel-from-light-oil", N, "out"));
export const rocketFuels: Plan[] = [
  ...rocketFuel.flatMap((x) => cell(x, LOWER, "assembling-machine-2", "rocket-fuel", N)),
  ...pipeline([[73.5, 66.5], [73.5, 76.5], [rocketFuel[0]!, 76.5], [solid[1]! - 1, 76.5], [solid[0]! - 1, 76.5]]),
  ...pipeline([[73.5, 76.5], [rocketFuel[1]!, 76.5]]),
];
export const concreteCell: Plan[] = cell(concrete, LOWER, "assembling-machine-2", "concrete", N)
  .concat(pipeline([[67.5, 74.5], [concrete, 74.5], [concrete, 75.5], [concrete, 76.5]]));
