import { at, clock, Died, far, TimeUp, type Entity, type Player, type Point } from "./player.ts";

/** Where turrets carried to nests were set down: only these are taken up again, never those that guard the factory. */
const carried = new Set<string>();
/** Turrets in the two rows, of what is at hand. */
const LINE = 12;
const FIGHTING_SPEED = 6;
interface Found { $handle: number; name: string; type: string; health: number; position: Point }

/**
 * Clears a nest with gun turrets carried forward: two short rows of them in range of the nearest enemy, the character behind,
 * then taken up and set down again nearer. Answers whether nothing of the nest is left.
 */
export async function clearNest(p: Player, cx: number, cy: number, radius: number): Promise<boolean> {
  const hunted = p.hunting;
  p.hunting = true;
  await p.speed(FIGHTING_SPEED);
  try {
    return await creep(p, cx, cy, radius);
  } finally {
    p.hunting = hunted;
    await p.speed(p.usualSpeed);
  }
}

async function creep(p: Player, cx: number, cy: number, radius: number): Promise<boolean> {
  const enemies = async (near: Point, r: number, type: string[]) => Object.values((await p.op<{ entities: Record<string, Found> }>("find", { near, radius: r, force: "enemy", limit: 200, type })).entities);
  const mine = async (): Promise<Entity[]> => (await p.survey()).filter((e) => e.name === "gun-turret" && carried.has(at(e)) && far(e, p.position) < 40);
  const quietly = <T>(what: Promise<T>) => what.catch((error: Error) => { if (error instanceof Died || error instanceof TimeUp) { throw error; } last = error.message; return undefined; });
  let last = "";

  /** Sets turrets down across the way to a target until count stand there. */
  async function setDown(front: Point, u: Point, count: number): Promise<void> {
    const spots = [0, 1, -1, 2, -2].map((k) => [k, 0]).concat([[0, 1], [1, 1], [-1, 1], [2, 1], [-2, 1], [3, 0], [-3, 0], [3, 1], [-3, 1]]);
    let placed = 0;
    for (const [side, row] of spots as [number, number][]) {
      if (placed >= count || (await p.have("gun-turret")) < 1 || (await p.have("firearm-magazine")) < 8) {
        return;
      }
      const position = { x: Math.round(front.x - u.y * side * 2.3 + u.x * row * 2.3), y: Math.round(front.y + u.x * side * 2.3 + u.y * row * 2.3) };
      if (await quietly(p.op("build", { item: "gun-turret", position, items: { "firearm-magazine": 8 } }))) {
        placed++;
        carried.add(at(position));
      }
    }
  }

  async function takeUp(those: Entity[]): Promise<void> {
    for (const e of those) {
      await quietly(p.take(e));
      await quietly(p.mineEntity(e));
    }
  }

  let cleared = false;
  const began = (await p.check()).tick;
  for (let round = 0; round < 90; round++) {
    const area = { x: cx, y: cy };
    const structures = await enemies(area, radius, ["unit-spawner", "turret"]);
    const units = await enemies(area, radius + 15, ["unit"]);
    if (structures.length === 0) {
      // Nothing is known of ground that is not on the map: it has to be seen first.
      const { rows } = await p.op<{ rows: Record<string, string> }>("terrain", { area: { left_top: area, right_bottom: { x: cx + 1, y: cy + 1 } } });
      if (Object.values(rows)[0]!.startsWith("?") && far(p.position, area) > 60) {
        await p.go({ x: cx + ((p.position.x - cx) * 50) / far(p.position, area), y: cy + ((p.position.y - cy) * 50) / far(p.position, area) }, 9);
        continue;
      }
      cleared = true;
      break;
    }
    if ((await p.have("firearm-magazine")) < 30) {
      console.log("out of magazines: back with the turrets that stand near");
      await takeUp(await mine());
      // Straight away from the nest, out of what it sends after one that stands near.
      const off = Math.max(1, far(p.position, area));
      await quietly(p.go({ x: p.position.x + ((p.position.x - cx) * 60) / off, y: p.position.y + ((p.position.y - cy) * 60) / off }, 8));
      break;
    }
    const targets = [...structures, ...units].sort((a, b) => far(a.position, p.position) - far(b.position, p.position));
    const t = targets[0]!;
    const d = Math.max(1, far(t.position, p.position));
    const u = { x: (p.position.x - t.position.x) / d, y: (p.position.y - t.position.y) / d };
    const front = { x: t.position.x + u.x * 14, y: t.position.y + u.y * 14 };
    const stand = { x: front.x + u.x * 5, y: front.y + u.y * 5 };
    let line = (await mine()).filter((e) => far(e, t.position) < 17.5);
    if (line.length < 5) {
      if (d > 45) {
        await p.go({ x: t.position.x + u.x * 40, y: t.position.y + u.y * 40 }, 3);
        continue;
      }
      // The old rows are given up only when the character is whole again, which it becomes out of the worms' range.
      if ((await p.check()).health < 220) {
        const here = { ...p.position };
        await quietly(p.go({ x: here.x + u.x * 26, y: here.y + u.y * 26 }, 3));
        await p.wait(45, undefined, 40);
        await quietly(p.go(here, 3));
      }
      await takeUp((await mine()).filter((e) => far(e, t.position) >= 17.5));
      await quietly(p.go(stand, 1.5));
      await setDown(front, u, LINE - line.length);
      line = await mine();
      if (line.length === 0) {
        console.log(`no turret stands near ${at(front)}: ${last}, ${await p.have("gun-turret")} turrets, ${await p.have("firearm-magazine")} magazines`);
      break;
      }
    }
    // Worms reach further than turrets: with their rounds in, the turrets stand alone and the character waits out of range.
    const worms = structures.filter((e) => e.type === "turret" && far(e.position, stand) < 27).length;
    const back = { x: stand.x + u.x * 11, y: stand.y + u.y * 11 };
    if (worms > 1) {
      await quietly(p.go(back, 2));
    }
    for (let s = 0; s < 60; s++) {
      await p.wait(0.5, undefined, 4);
      const { health } = await p.check();
      if (health < 130) {
        // Back, but no further than the turrets reach: what follows the character is theirs to shoot.
        await quietly(p.go({ x: front.x + u.x * 15, y: front.y + u.y * 15 }, 2));
        await p.wait(30, undefined, 40);
        await quietly(p.go(stand, 2));
      }
      if (s % (worms > 1 ? 24 : 8) === 7 && (await p.check()).health > 180) {
        await quietly(p.go(stand, 2));
        line = (await mine()).filter((e) => far(e, p.position) < 9.5);
        for (const e of line.filter((e) => (e.holds?.["firearm-magazine"] ?? 0) < 5)) {
          await quietly(p.put(e, { "firearm-magazine": Math.min(6, await p.have("firearm-magazine")) }));
        }
        if (line.length < 4) {
          await setDown(front, u, LINE - line.length);
        }
        if (worms > 1) {
          await quietly(p.go(back, 2));
        }
      }
      const near = await enemies(t.position, 1, [t.type]);
      const close = await enemies(front, 17, ["unit"]);
      if (close.length === 0 && (t.type === "unit" || near.length === 0)) {
        break;
      }
    }
    const { health } = await p.check();
    console.log(`${t.name} ${Math.round(t.position.x)},${Math.round(t.position.y)} | structures ${structures.length} units ${units.length} | turrets ${(await mine()).length}+${await p.have("gun-turret")} magazines ${await p.have("firearm-magazine")} health ${Math.round(health)}`);
  }
  await p.wait(5, undefined, 10);
  await takeUp(await mine());
  const s = await p.check();
  console.log(clock(began), "->", clock(s.tick), JSON.stringify(s.inventory));
  return cleared;
}
