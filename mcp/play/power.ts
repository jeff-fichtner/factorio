import { size } from "./pipes.ts";
import type { Plan } from "./player.ts";

/** How far a pole's wire reaches, and how far from its middle it feeds what stands there, in tiles. */
const POLES: Record<string, { wire: number; feeds: number }> = { "small-electric-pole": { wire: 7.5, feeds: 2.5 }, "medium-electric-pole": { wire: 9, feeds: 3.5 } };
const NEEDS_POWER = /^(electric-mining-drill|assembling-machine-\d|chemical-plant|oil-refinery|lab|inserter|fast-inserter|pumpjack|rocket-silo)$/;

/** What of a layout has no power, going by its poles: those not wired through to an engine feed nothing. */
export function withoutPower(plan: Plan[]): Plan[] {
  const feeds = (pole: Plan, e: Plan) => {
    const [w, h] = size(e);
    const { feeds } = POLES[pole.name]!;
    return Math.abs(pole.x - e.x) < feeds + w / 2 - 0.01 && Math.abs(pole.y - e.y) < feeds + h / 2 - 0.01;
  };
  const poles = plan.filter((e) => POLES[e.name] !== undefined);
  const engines = plan.filter((e) => e.name === "steam-engine");
  const live = poles.filter((pole) => engines.some((e) => feeds(pole, e)));
  const dark = new Set(poles.filter((pole) => !live.includes(pole)));
  for (const pole of live) {
    for (const other of dark) {
      if (Math.hypot(pole.x - other.x, pole.y - other.y) <= Math.min(POLES[pole.name]!.wire, POLES[other.name]!.wire)) {
        dark.delete(other);
        live.push(other);
      }
    }
  }
  return plan.filter((e) => NEEDS_POWER.test(e.name) && !live.some((pole) => feeds(pole, e)));
}
