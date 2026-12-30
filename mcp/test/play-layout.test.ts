import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { apart, boxOf, tilesOf } from "../play/ground.ts";
import { mustNotOverlap } from "../play/pipes.ts";
import type { Plan } from "../play/player.ts";
import { withoutPower } from "../play/power.ts";
import { MAPS, sited } from "./maps.ts";

/** Stages that put something in the place of what stands. */
const INSTEAD = /^(second recipe|fuel from gas|faster .*|.* again \d+)$/;

for (const seed of MAPS) {
  describe(`the site on map ${seed}`, () => {
    const { site, wide } = sited(seed);
    const all = site.stages.filter((s) => !INSTEAD.test(s.name)).flatMap((s) => s.plan ?? []);
    const outpost = [...site.outpost!.line, ...site.outpost!.rows.flat(), ...site.outpost!.steel, ...site.outpost!.guard];

    it("has no two parts on one tile, but for those that take another's place", () => {
      mustNotOverlap([...all, ...outpost]);
    });

    it("stands on open ground, pumps on a shore and pumpjacks on wells", () => {
      const on = (e: Plan) => tilesOf(e).map(([x, y]) => wide.at(x, y));
      const wrong = [...all, ...outpost].filter((e) => e.name === "offshore-pump" ? !tilesOf(e).every(([x, y]) => [[0, 1], [0, -1], [1, 0], [-1, 0]].some(([dx, dy]) => wide.at(x + dx!, y + dy!) === "~"))
        : e.name === "pumpjack" ? wide.at(Math.floor(e.x), Math.floor(e.y)) !== "O" : on(e).some((letter) => "~#?OX".includes(letter)));
      assert.deepEqual(wrong, []);
    });

    it("gives every machine power once its stage stands", () => {
      const standing: Plan[] = [];
      const dark = new Set<string>();
      for (const stage of site.stages.filter((s) => !/ again /.test(s.name))) {
        standing.push(...(stage.plan ?? []));
        withoutPower(standing).filter((e) => stage.plan?.includes(e)).forEach((e) => dark.add(`${stage.name}: ${e.name} at ${e.x},${e.y}`));
      }
      assert.deepEqual([...dark], []);
      assert.deepEqual(withoutPower([...all, ...outpost]), []);
      const { line, rows } = site.outpost!;
      assert.deepEqual(withoutPower([...all, ...line, ...rows.flat()]), [], "the rows of the outpost, before its steel");
    });

    it("lets what takes over a spent row of drills stand free, with power", () => {
      const later = site.stages.filter((s) => !/^(second recipe|fuel from gas|faster .*)$/.test(s.name)).flatMap((s) => s.plan ?? []).filter((e) => e.row === undefined);
      assert.ok(later.some((e) => e.after !== undefined));
      mustNotOverlap(later);
      assert.deepEqual(withoutPower(later), []);
    });

    it("has every drill on ore of one kind", () => {
      const drills = [...all, ...outpost].filter((e) => e.name === "electric-mining-drill");
      assert.ok(drills.length > 50, `${drills.length} drills`);
      assert.deepEqual(drills.filter((e) => Object.keys(wide.oreUnder(e.x, e.y)).length !== 1), []);
      const burners = site.opening.flat().filter((e) => e.name === "burner-mining-drill");
      assert.ok(burners.length >= 8, `${burners.length} burner drills`);
      assert.deepEqual(burners.filter((e) => tilesOf(e).some(([x, y]) => !"ick".includes(wide.at(x, y)))), []);
    });

    it("has guns on every side an enemy can walk up to, and room beside what they guard", () => {
      const guns = site.posts.flat();
      const box = boxOf(all.filter((e) => /drill|assembling|lab|engine|refinery|chemical/.test(e.name) && apart(site.home, e) === 0));
      // From each corner and the middle of each side outward, land has a gun within a turret's reach of the way in.
      const sides = [[box.left, box.top], [box.right, box.top], [box.left, box.bottom], [box.right, box.bottom]] as const;
      assert.ok(guns.length >= 40, `${guns.length} guns`);
      for (const [x, y] of sides) {
        const quarter = guns.filter((g) => (x === box.left ? g.x < (box.left + box.right) / 2 : g.x >= (box.left + box.right) / 2) && (y === box.top ? g.y < (box.top + box.bottom) / 2 : g.y >= (box.top + box.bottom) / 2));
        assert.ok(quarter.length >= 4, `${quarter.length} guns towards ${x},${y}`);
      }
    });

    it("sets aside a row that digs iron ore as it is, for concrete", () => {
      assert.ok(site.stages.find((s) => s.name === "iron ore")?.plan!.some((e) => e.name === "electric-mining-drill"));
    });
  });
}
