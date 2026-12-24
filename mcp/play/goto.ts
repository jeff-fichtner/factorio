import { at, Player } from "./player.ts";

const p = new Player();
await p.begin(20);
for (const place of process.argv.slice(2)) {
  const [x, y] = place.split(",").map(Number) as [number, number];
  await p.go({ x, y }, 2);
}
console.log(at(p.position));
p.end();
