import { Player } from "./player.ts";

/** From nothing but hands: ore, stone and coal into furnaces, for the first burner drills. */
const p = new Player();
await p.begin(60, 15);
const chest = p.standing.get("34.5,14.5");
if (chest !== undefined && (chest.holds?.coal ?? 0) > 0) {
  await p.take(chest);
}
await p.gather("stone", 160);
const places = [22, 24, 26, 28];
await p.craft({ "stone-furnace": 4 });
for (const x of places) {
  await p.build({ name: "stone-furnace", x, y: 42 }, { coal: 6 });
}
await p.gather("iron-ore", 120);
for (const x of places) {
  await p.put(p.standing.get(`${x},42`)!, { "iron-ore": 30 });
}
await p.gather("iron-ore", 60);
await p.wait(40);
for (const x of places) {
  await p.take(p.standing.get(`${x},42`)!);
}
const { tick, inventory } = await p.check();
console.log(tick, JSON.stringify(inventory));
p.end();
