import { clock, Player } from "./player.ts";

/** The whole factory in short, read beside whatever plays: node play/look.ts [name part] */
const p = new Player();
await p.lookOn();
const all = await p.survey();
const part = process.argv[2] ?? "";
const s = await p.op<{ tick: number }>("state");
console.log(clock(s.tick), s.tick);
for (const e of all.filter((e) => (part === "" ? !/pole|pipe|belt|inserter/.test(e.name) : e.name.includes(part))).sort((a, b) => a.name.localeCompare(b.name) || a.x - b.x || a.y - b.y)) {
  console.log(`${e.name} ${e.x},${e.y} ${e.status ?? ""} ${e.recipe ?? ""} ${e.made ?? ""} ${e.holds === undefined ? "" : JSON.stringify(e.holds)}`);
}
p.end();
