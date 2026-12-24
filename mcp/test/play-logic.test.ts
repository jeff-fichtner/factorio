import assert from "node:assert/strict";
import { test } from "node:test";
import { neededFor, path, recipes, researchable, shareOut, technologies, waitsFor } from "../play/factory.ts";
import { Ground } from "../play/ground.ts";
import { bestFields, firstThatFits, oilFields } from "../play/scout.ts";
import { addWells, isHome, type Site } from "../play/site.ts";
import { research } from "../play/stages.ts";
import { sited } from "./maps.ts";

const { site, wide } = sited("5512001"), { stages } = site;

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

test("an outpost's poles and furnaces are researched before purple science", () => {
  const order = path(research.flatMap((g) => g.wanted), new Set());
  assert.ok(neededFor(site.outpost!.line).has("electric-energy-distribution-1"));
  assert.ok(order.indexOf("advanced-material-processing") < order.indexOf("production-science-pack"));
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

test("a field nothing leads to is passed over for the next one", () => {
  const fields = bestFields(oilFields(wide), site.middle, [], 6);
  assert.ok(fields.length > 1);
  const { box: ring } = fields[0]!, { left, top, right, bottom } = wide.box;
  // Water all round the best field.
  const within = (x: number, y: number, by: number) => x >= ring.left - by && x < ring.right + by && y >= ring.top - by && y < ring.bottom + by;
  const rows = Array.from({ length: bottom - top }, (_, j) => Array.from({ length: right - left }, (_, i) => within(left + i, top + j, 24) && !within(left + i, top + j, 4) ? "~" : wide.at(left + i, top + j)).join(""));
  const cut = new Ground(left, top, rows);
  const bare: Site = { ...site, wells: undefined, stages: site.stages.filter((s) => s.name !== "wells") };
  const chosen = firstThatFits(fields, (field) => addWells(bare, cut, field));
  assert.ok(chosen !== undefined && chosen !== fields[0]);
  assert.equal(bare.stages.filter((s) => s.name === "wells").length, 1);
});

test("what stands at the wells is the factory's, what stands at an outpost or was left at a far nest is not", () => {
  const { home, wells, outpost } = site;
  assert.equal(isHome(site, site.middle), true);
  assert.equal(isHome(site, { x: (wells!.left + wells!.right) / 2, y: (wells!.top + wells!.bottom) / 2 }), true);
  assert.equal(isHome(site, outpost!.middle), false);
  assert.equal(isHome(site, { x: home.left - 60, y: home.top }), false);
});

test("what there is goes to those that ask by how much they ask, and none of it stays behind while one still wants it", () => {
  const labs = Array.from({ length: 16 }, () => ({ pack: 1 }));
  const few = shareOut(labs, { pack: 13 });
  assert.equal(few.reduce((n, items) => n + (items.pack ?? 0), 0), 13);
  assert.ok(few.every((items) => (items.pack ?? 0) <= 1));
  assert.deepEqual(shareOut([{ plate: 10 }, { plate: 30 }, { coal: 5 }], { plate: 21, coal: 50 }), [{ plate: 6 }, { plate: 15 }, { coal: 5 }]);
  assert.deepEqual(shareOut([{ plate: 10 }], {}), [{}]);
});
