import assert from "node:assert/strict";
import { test } from "node:test";
import { mustNotOverlap } from "../play/pipes.ts";
import type { Plan } from "../play/player.ts";
import { withoutPower } from "../play/power.ts";
import { stages } from "../play/stages.ts";

test("no two parts of the factory stand on one tile, but for those that take another's place", () => {
  mustNotOverlap(stages.filter((s) => !/^(second recipe|piercing rounds|faster .*)$/.test(s.name)).flatMap((s) => s.plan ?? []));
});

test("every machine has power once its stage stands", () => {
  const standing: Plan[] = [];
  const dark: string[] = [];
  for (const stage of stages) {
    standing.push(...(stage.plan ?? []));
    const now = withoutPower(standing).map((e) => `${stage.name}: ${e.name} at ${e.x},${e.y}`);
    dark.push(...now.filter((line) => !dark.some((d) => d.endsWith(line.slice(line.indexOf(": "))))));
  }
  assert.deepEqual(dark, []);
});
