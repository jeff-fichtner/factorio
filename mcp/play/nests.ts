import { Player } from "./player.ts";

/** Where nests stand on the map known so far, by group: node play/nests.ts <radius> */
const p = new Player();
await p.begin(10);
const { entities } = await p.op<{ entities: Record<string, { name: string; position: { x: number; y: number } }> }>("find", { near: { x: 0, y: 20 }, radius: Number(process.argv[2] ?? 400), force: "enemy", type: ["unit-spawner", "turret"], limit: 500 });
const groups: { x: number; y: number; n: number; s: number }[] = [];
for (const e of Object.values(entities)) {
  const spawner = Number(e.name.includes("spawner"));
  const g = groups.find((g) => Math.hypot(g.x - e.position.x, g.y - e.position.y) < 45);
  if (g === undefined) {
    groups.push({ x: e.position.x, y: e.position.y, n: 1, s: spawner });
  } else {
    g.x = (g.x * g.n + e.position.x) / (g.n + 1);
    g.y = (g.y * g.n + e.position.y) / (g.n + 1);
    g.n++;
    g.s += spawner;
  }
}
console.log(groups.map((g) => `${Math.round(g.x)},${Math.round(g.y)} d${Math.round(Math.hypot(g.x, g.y - 20))}: ${g.s} spawners ${g.n - g.s} worms`).join("\n"));
p.end();
