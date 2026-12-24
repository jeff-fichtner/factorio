import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { apart, Ground } from "../play/ground.ts";
import { far, type Point } from "../play/player.ts";
import { bestFields, oilFields } from "../play/scout.ts";
import { addWells, planOutpost, planSite, type Site } from "../play/site.ts";

/** Maps of practice games as the terrain tool draws them, charted far around: the ground a site is planned on in the tests. */
export const MAPS = ["41", "5512001", "1200345"];

interface Kept { left: number; top: number; rows: string[]; nests: Point[] }
const START = 224;

/** A site planned on one of them the way a game does it: the factory on the ground known at the start, the wells and an outpost once more is known. */
export function sited(seed: string): { site: Site; wide: Ground } {
  const { left, top, rows, nests } = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, "maps", `${seed}.json.gz`))).toString()) as Kept;
  const start = new Ground(-START, -START, rows.slice(-START - top, START - top).map((row) => row.slice(-START - left, START - left)));
  const site = planSite(start, { spawn: { x: 0, y: 0 }, nests: nests.filter((n) => far(n, { x: 0, y: 0 }) < START) });
  const ground = new Ground(left, top, rows);
  addWells(site, ground, bestFields(oilFields(ground), site.middle, nests, 6)[0]!);
  site.outpost = planOutpost(site, ground, bestFields(ground.patches("i").filter((f) => f.tiles > 300 && apart(site.home, f.middle) > 40), site.middle, nests, 600)[0]!, "iron", nests);
  return { site, wide: new Ground(left, top, rows) };
}
