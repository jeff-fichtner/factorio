import { clock, Player } from "./player.ts";

/** Iron plates by hand from a corner of a patch, and what is made of them: node play/quiet-iron.ts <x> <y> <plates> '{"gun-turret": 10}' */
const [x, y, plates] = process.argv.slice(2, 5).map(Number) as [number, number, number];
const make = JSON.parse(process.argv[5] ?? "{}") as Record<string, number>;
const p = new Player();
await p.begin(60, 45);
await p.go({ x, y }, 1.5);
const spots = [0, 1, 2, 3, 4].map((k) => ({ x: x + 4 + (k % 2) * 2, y: y + 4 + Math.floor(k / 2) * 2 }));
await p.craft({ "stone-furnace": 5 - spots.filter((s) => p.standing.has(`${s.x},${s.y}`)).length });
for (const s of spots) {
  if (!p.standing.has(`${s.x},${s.y}`)) {
    await p.build({ name: "stone-furnace", ...s }, { coal: 8 });
  }
}
const furnaces = spots.map((s) => p.standing.get(`${s.x},${s.y}`)!);
while ((await p.have("iron-plate")) < plates) {
  const ore = await p.have("iron-ore");
  if (ore < 50) {
    await p.gather("iron-ore", 100 - ore, 12);
  }
  for (const f of furnaces) {
    await p.take(f);
    await p.put(f, { "iron-ore": Math.min(20, await p.have("iron-ore")) }).catch(() => ({}));
  }
  await p.go({ x, y }, 2);
}
await p.craft(make);
const s = await p.check();
console.log(clock(s.tick), Math.round(s.health), JSON.stringify(s.inventory));
p.end();
