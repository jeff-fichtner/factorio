import { until } from "./burners.ts";
import { clock, Player } from "./player.ts";

/** Lives off the burners until these can be made by hand, and makes them: node play/stock.ts '{"iron-plate": 900}' '{"gun-turret": 8}' */
const [need, make] = process.argv.slice(2).map((a) => JSON.parse(a) as Record<string, number>) as [Record<string, number>, Record<string, number>];
const p = new Player();
await p.begin(60, 60);
await until(p, need);
await p.craft(make);
await until(p, {});
const { tick, inventory } = await p.check();
console.log(clock(tick), JSON.stringify(inventory));
p.end();
