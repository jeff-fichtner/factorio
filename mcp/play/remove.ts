import { Player } from "./player.ts";

/** Picks up buildings at these places: node play/remove.ts x,y x,y ... */
const p = new Player();
await p.begin(60);
for (const place of process.argv.slice(2)) {
  const e = p.standing.get(place);
  if (e === undefined) {
    console.log("nothing at", place);
    continue;
  }
  await p.take(e).catch(() => ({}));
  await p.mineEntity(e);
}
p.end();
