import { Player } from "./player.ts";

/** Crafts by hand what is asked for, and takes up a gun if one is named: node play/arm.ts '{"gun-turret": 4}' [gun] */
const p = new Player();
await p.begin(60);
await p.craft(JSON.parse(process.argv[2] ?? "{}") as Record<string, number>);
const gun = process.argv[3];
if (gun !== undefined && ((await p.inventory())[gun] ?? 0) > 0) {
  console.log(JSON.stringify(await p.op("equip", { item: gun, slot: 1 })));
}
console.log(JSON.stringify(await p.inventory()));
p.end();
