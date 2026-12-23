import { at, clock, Player, type Items } from "./player.ts";

/** What enemies are near the character and near a place: node play/near.ts [x y radius] */
const p = new Player();
await p.lookOn();
const s = await p.op<{ tick: number; health: number; inventory: Items }>("state");
const [x, y, r] = process.argv.slice(2).map(Number) as [number, number, number];
const near = x === undefined ? p.position : { x, y };
const { count, entities } = await p.op<{ count: number; entities: Record<string, { name: string; position: { x: number; y: number } }> }>("find", { near, radius: r ?? 60, force: "enemy", limit: 500 });
const cells: Record<string, number> = {};
for (const e of Object.values(entities)) {
  const key = `${e.name}@${Math.round(e.position.x / 10) * 10},${Math.round(e.position.y / 10) * 10}`;
  cells[key] = (cells[key] ?? 0) + 1;
}
console.log(clock(s.tick), "at", at(p.position), "health", Math.round(s.health), "|", count, JSON.stringify(cells), "|", JSON.stringify(s.inventory));
p.end();
