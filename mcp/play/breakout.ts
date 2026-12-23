import { Died, far, Player, type Entity, type Point } from "./player.ts";

/**
 * From a besieged place of return to a corpse whose bag holds turrets: one life leads those waiting there away, the next
 * runs for the bag and sets up turrets round the bag. node play/breakout.ts <corpse x> <corpse y> <lives> <via x,y ...>
 */
const [cx, cy, lives] = process.argv.slice(2, 5).map(Number) as [number, number, number];
const via = process.argv.slice(5).map((v) => v.split(",").map(Number) as [number, number]);
for (let life = 0; life < lives; life++) {
  const p = new Player();
  p.hunting = true;
  try {
    await p.begin(6, 20);
    const near = Object.values((await p.op<{ entities: Record<string, { name: string; health: number; position: Point }> }>("find", { near: p.position, radius: 14, force: "enemy", type: "unit", limit: 50 })).entities);
    console.log(life, "near", near.map((u) => u.name).join(","));
    if (near.length > 1) {
      // Too many to outrun with the bag to come back for: they are led off the other way.
      for (const [x, y] of [[30, -40], [60, -80], [90, -120], [120, -160]] as const) {
        await p.go({ x, y }, 4);
      }
    }
    for (const [x, y] of via) {
      await p.go({ x, y }, 4);
    }
    const found = await p.op<{ entities: Record<string, Entity & { position: Point }> }>("find", { near: { x: cx, y: cy }, radius: 12, type: "character-corpse" });
    for (const e of Object.values(found.entities)) {
      console.log(JSON.stringify(await p.take({ ...e, x: e.position.x, y: e.position.y })));
    }
    if ((await p.inventory())["submachine-gun"] !== undefined) {
      await p.op("equip", { item: "submachine-gun", slot: 1, gun: 1 });
    }
    for (const [dx, dy] of [[3, 0], [-3, 0], [0, 3], [0, -3], [3, 3], [-3, -3], [3, -3], [-3, 3]] as const) {
      if ((await p.have("gun-turret")) > 0 && (await p.have("firearm-magazine")) >= 6) {
        await p.op("build", { item: "gun-turret", position: { x: Math.round(p.position.x) + dx, y: Math.round(p.position.y) + dy }, items: { "firearm-magazine": 6 } }).catch((e: Error) => console.log(e.message));
      }
    }
    const s = await p.check();
    console.log("out:", Math.round(p.position.x), Math.round(p.position.y), Math.round(s.health), JSON.stringify(s.inventory));
    p.end();
    break;
  } catch (error) {
    if (!(error instanceof Died)) {
      throw error;
    }
    console.log(life, "died");
    p.end();
  }
}
