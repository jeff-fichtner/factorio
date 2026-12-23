import { Player } from "./player.ts";

/** Sets down gun turrets with ammunition: node play/place.ts x,y x,y ... */
const p = new Player();
await p.begin(20);
for (const place of process.argv.slice(2)) {
  const [x, y] = place.split(",").map(Number) as [number, number];
  if (p.standing.get(place) === undefined) {
    await p.build({ name: "gun-turret", x, y }, { "firearm-magazine": 10 });
  }
}
p.end();
