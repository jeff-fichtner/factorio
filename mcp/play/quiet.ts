import { clock, Player } from "./player.ts";

/** Plates by hand from a corner of a patch, with next to no pollution, and what is made of them: node play/quiet.ts <iron|copper> <x> <y> <plates> '{"gun-turret": 10}' */
const metal = process.argv[2]!;
const [x, y, plates] = process.argv.slice(3, 6).map(Number) as [number, number, number];
const make = JSON.parse(process.argv[6] ?? "{}") as Record<string, number>;
const p = new Player();
await p.begin(60, 45);
const spots = [0, 1, 2, 3, 4].map((k) => ({ x: x + 4 + (k % 2) * 2, y: y + 4 + Math.floor(k / 2) * 2 }));
const lack = 5 * spots.filter((s) => !p.standing.has(`${s.x},${s.y}`)).length - (await p.have("stone"));
if (lack > 0) {
  await p.go({ x: -46, y: -15 }, 4);
  await p.gather("stone", lack + 25, 12);
}
if ((await p.have("coal")) < 40) {
  await p.go({ x: -20, y: 52 }, 4);
  await p.gather("coal", 80, 12);
}
await p.go({ x, y }, 1.5);
await p.craft({ "stone-furnace": 5 - spots.filter((s) => p.standing.has(`${s.x},${s.y}`)).length });
for (const s of spots) {
  if (!p.standing.has(`${s.x},${s.y}`)) {
    await p.build({ name: "stone-furnace", ...s }, { coal: 5 });
  }
}
const furnaces = spots.map((s) => p.standing.get(`${s.x},${s.y}`)!);
while ((await p.have(`${metal}-plate`)) < plates) {
  const ore = await p.have(`${metal}-ore`);
  if (ore < 50) {
    await p.gather(`${metal}-ore`, 100 - ore, 12);
  }
  for (const f of furnaces) {
    await p.take(f);
    if ((await p.have("coal")) >= 5) {
      await p.put(f, { coal: 2 }).catch(() => ({}));
    }
    await p.put(f, { [`${metal}-ore`]: Math.min(20, await p.have(`${metal}-ore`)) }).catch(() => ({}));
  }
  await p.go({ x, y }, 2);
}
await p.craft(make);
const s = await p.check();
console.log(clock(s.tick), Math.round(s.health), JSON.stringify(s.inventory));
p.end();
