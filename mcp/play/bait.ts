import { clock, far, Player, type Entity, type Point } from "./player.ts";

/** Draws what walks round a place to standing turrets, which are fed first: node play/bait.ts <turret x> <turret y> <enemy x> <enemy y> */
const [tx, ty, ex, ey] = process.argv.slice(2).map(Number) as [number, number, number, number];
const p = new Player();
p.hunting = true;
await p.begin(6, 15);
if (far(p.position, { x: tx, y: ty }) > 20) {
  await p.go({ x: 30, y: 24 }, 4);
}
await p.go({ x: tx, y: ty }, 2);
const turrets = async () => (await p.survey()).filter((e: Entity) => e.name === "gun-turret" && far(e, { x: tx, y: ty }) < 15);
for (const t of await turrets()) {
  const has = t.holds?.["firearm-magazine"] ?? 0;
  const give = Math.min(5, await p.have("firearm-magazine"));
  if (has < 3 && give > 0) {
    await p.put(t, { "firearm-magazine": give });
  }
}
const units = async () => Object.values((await p.op<{ entities: Record<string, { name: string; health: number; position: Point }> }>("find", { near: { x: ex, y: ey }, radius: 45, force: "enemy", type: "unit" })).entities);
for (let i = 0; i < 25; i++) {
  const left = await units();
  const { health, tick } = await p.check();
  console.log(clock(tick), "health", Math.round(health), left.map((u) => `${u.name} ${Math.round(u.health)} @${Math.round(u.position.x)},${Math.round(u.position.y)}`).join(" | "));
  if (left.length === 0) {
    break;
  }
  const nearest = left.sort((a, b) => far(a.position, p.position) - far(b.position, p.position))[0]!;
  if (far(nearest.position, { x: tx, y: ty }) > 18) {
    const d = far(nearest.position, p.position);
    const step = Math.max(0, d - 14) / d;
    await p.go({ x: p.position.x + (nearest.position.x - p.position.x) * step, y: p.position.y + (nearest.position.y - p.position.y) * step }, 2);
    await p.go({ x: tx + 3, y: ty }, 2);
  }
  await p.wait(4, undefined, 6);
}
p.end();
