import { clock, far, Player, type Entity, type Point } from "./player.ts";

/** Fetches what the character left where it died, nearest first, and takes up the best gun: node play/corpses.ts <radius> */
const p = new Player();
await p.begin(20);
if (process.argv[3] !== undefined) {
  await p.wait(12);
}
const radius = Number(process.argv[2] ?? 100);
const { entities } = await p.op<{ entities: Record<string, Entity & { position: Point }> }>("find", { near: p.position, radius, type: "character-corpse" });
for (const e of Object.values(entities).sort((a, b) => far(a.position, p.position) - far(b.position, p.position))) {
  await p.take({ ...e, x: e.position.x, y: e.position.y });
  if ((await p.inventory())["submachine-gun"] !== undefined) {
    // The pistol goes back into the bag, its ammunition stays loaded.
    await p.op("equip", { item: "submachine-gun", slot: 1, gun: 1 });
  }
}
const s = await p.check();
console.log(clock(s.tick), s.health, JSON.stringify(s.inventory), JSON.stringify(await p.op("equip", {})));
p.end();
