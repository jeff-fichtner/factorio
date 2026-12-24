import assert from "node:assert/strict";
import { test } from "node:test";
import { near, neededFor, path, recipes, researchable, technologies, waitsFor } from "../play/factory.ts";
import { outpost } from "../play/outpost.ts";
import { research, stages } from "../play/stages.ts";

test("a stage knows the technologies its machines and recipes wait for", () => {
  const needs = neededFor([{ name: "electric-mining-drill", x: 0, y: 0 }, { name: "assembling-machine-1", x: 5, y: 0, recipe: "piercing-rounds-magazine" }]);
  assert.deepEqual([...needs].sort(), ["automation", "electric-mining-drill", "military-2"]);
});

test("power and the first labs wait for no technology: without them none is ever researched", () => {
  const needs = waitsFor(stages);
  for (const name of ["power", "two labs"]) {
    assert.deepEqual([...needs.get(stages.find((s) => s.name === name)!)!], [], name);
  }
});

test("the outpost's poles are researched before the science that sends trips there", () => {
  const order = path(research.flatMap((g) => g.wanted), new Set());
  assert.ok(neededFor(outpost).has("electric-energy-distribution-1"));
  assert.ok(order.indexOf("electric-energy-distribution-1") < order.indexOf("production-science-pack"));
});

test("a queue leaves out what waits for a technology that is not in it", () => {
  const open = researchable(["military-2", "rocket-silo"], new Set(["military", "steel-processing", "logistic-science-pack"]));
  assert.deepEqual(open, ["military-2"]);
});

test("the research groups together reach every technology a stage waits for", () => {
  const reached = new Set(path(research.flatMap((g) => g.wanted), new Set()));
  const waiting = stages.flatMap((s) => [...neededFor(s.plan ?? [])].filter((t) => !reached.has(t)).map((t) => `${s.name}: ${t}`));
  assert.deepEqual(waiting, []);
});

test("every science pack a technology takes is made by a stage of the factory", () => {
  const made = new Set(stages.flatMap((s) => (s.plan ?? []).map((e) => e.recipe)));
  const packs = new Set(path(research.flatMap((g) => g.wanted), new Set()).flatMap((t) => Object.keys(technologies[t]!.packs ?? {})));
  assert.deepEqual([...packs].filter((pack) => !made.has(pack)), []);
});

test("every part of a rocket is made by a stage of the factory", () => {
  const made = new Set(stages.flatMap((s) => (s.plan ?? []).map((e) => e.recipe)));
  assert.deepEqual(Object.keys(recipes["rocket-part"]!.in).filter((part) => !made.has(part)), []);
});

test("a turret left at a far nest is not one of the factory's", () => {
  assert.equal(near({ x: 273, y: -39 }), false);
  assert.equal(near({ x: 116, y: 80 }), true);
});
