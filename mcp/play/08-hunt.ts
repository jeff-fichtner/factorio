import { Factory } from "./factory.ts";
import { clock, Player } from "./player.ts";

/** Makes ready for a hunt from whatever lies in the factory: node play/08-hunt.ts <turrets> <magazines> */
const [turrets, magazines] = process.argv.slice(2).map(Number) as [number, number];
const p = new Player();
await p.begin(60);
const f = new Factory(p);
f.fuelOnly = true;
await f.tour();
for (const want of [{ "gun-turret": turrets }, { "firearm-magazine": magazines }] as Record<string, number>[]) {
  for (let i = 0; i < 15; i++) {
    const missing = await f.fetch(f.bill(want, await p.inventory(), new Set()));
    if (Object.keys(missing).length === 0) {
      break;
    }
    console.log(clock(f.tick), "missing", JSON.stringify(missing));
    await f.tour();
    await p.wait(45);
  }
  await p.craft(want);
}
await p.op("equip", { item: "submachine-gun", slot: 1 }).catch(() => undefined);
console.log(clock(f.tick), JSON.stringify(await p.inventory()));
p.end();
