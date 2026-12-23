import { clock, Player } from "./player.ts";

/** Steel from plates at hand, in the furnaces round a place, and what is made of it: node play/steel.ts <x> <y> <steel> '{"heavy-armor": 1}' */
const [x, y, steel] = process.argv.slice(2, 5).map(Number) as [number, number, number];
const make = JSON.parse(process.argv[5] ?? "{}") as Record<string, number>;
const p = new Player();
await p.begin(60, 30);
await p.go({ x, y }, 5);
const furnaces = [...p.standing.values()].filter((e) => e.name === "stone-furnace" && Math.hypot(e.x - x, e.y - y) < 9);
while ((await p.have("steel-plate")) < steel) {
  const missing = steel - (await p.have("steel-plate"));
  const each = Math.min(20, Math.ceil(missing / furnaces.length));
  for (const f of furnaces) {
    await p.put(f, { "iron-plate": each * 5 });
    if ((f.holds?.coal ?? 0) < 6) {
      await p.put(f, { coal: 6 });
    }
  }
  await p.wait(each * 16 + 5);
  for (const f of furnaces) {
    await p.take(f);
  }
}
await p.craft(make);
const s = await p.check();
console.log(clock(s.tick), Math.round(s.health), JSON.stringify(s.inventory));
p.end();
