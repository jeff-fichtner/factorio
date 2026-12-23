import { Died, far, Player, type Entity, type Point } from "./player.ts";

/** Empties every corpse in reach along a way, without stopping to fight: node play/loot.ts <lives> x,y x,y ... */
const lives = Number(process.argv[2]);
const way = process.argv.slice(3).map((v) => v.split(",").map(Number) as [number, number]);
for (let life = 0; life < lives; life++) {
  const p = new Player();
  p.hunting = true;
  try {
    await p.begin(3, 20);
    const emptied = new Set<string>();
    const loot = async () => {
      const { entities } = await p.op<{ entities: Record<string, Entity & { position: Point }> }>("find", { near: p.position, radius: 30, type: "character-corpse", limit: 60 });
      for (const e of Object.values(entities)) {
        if (far(e.position, p.position) < 9.5 && !emptied.has(String(e.$handle))) {
          await p.op("take", { entity: { $handle: e.$handle } }).catch(() => undefined);
          emptied.add(String(e.$handle));
        }
      }
      if ((await p.inventory())["submachine-gun"] !== undefined) {
        await p.op("equip", { item: "submachine-gun", slot: 1, gun: 1 }).catch(() => undefined);
      }
    };
    await loot();
    for (const [x, y] of way) {
      await p.go({ x, y }, 4);
      await loot();
    }
    const s = await p.check();
    console.log("out:", Math.round(p.position.x), Math.round(p.position.y), Math.round(s.health), JSON.stringify(s.inventory));
    p.end();
    break;
  } catch (error) {
    if (!(error instanceof Died)) {
      throw error;
    }
    console.log(life, "died at", Math.round(p.position.x), Math.round(p.position.y));
    p.end();
  }
}
