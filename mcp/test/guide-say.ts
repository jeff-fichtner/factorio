// What the guide says in each save given, as its panel would show it, with the player where the factory is.
// Usage: node test/guide-say.ts <save.zip>... [--facts]
import { basename } from "node:path";
import { host, plain } from "./guide-game.ts";

const facts = process.argv.includes("--facts");
for (const save of process.argv.slice(2).filter((a) => !a.startsWith("--"))) {
  const game = await host("guide-say", save);
  try {
    const { tasks, lists, facts: seen } = await game.lua(`return remote.call("guide", "now")`);
    const tick = await game.lua("return game.tick");
    console.log(`\n=== ${basename(save)}  ${Math.floor(tick / 216000)}h${String(Math.floor(tick / 3600) % 60).padStart(2, "0")}  research: ${seen.research?.name ?? "none"}`);
    const line = (t: any) => {
      const needs = Object.values(t.needs ?? {}).map((n: any) => `${n[1]} ${n[0]}`).join(", ");
      return `[${t.kind}] ${plain(t.purpose)} | ${plain(t.title)}\n     ${plain(t.detail)}${needs && `\n     needs ${needs}`}${t.at ? `\n     ${plain(t.place)} at ${Math.round(t.at.x)},${Math.round(t.at.y)}` : ""}\n     why: ${plain(t.why)}`;
    };
    Object.values(tasks).forEach((t, i) => console.log(`  ${i + 1}. ${line(t)}`));
    for (const [kind, list] of Object.entries(lists)) {
      console.log(`  (${kind}) ${Object.values(list as object).map((t: any) => plain(t.title)).join(" / ")}`);
    }
    if (facts) {
      const { cells, stock, turrets, done, nests, patches, made, total, ...rest } = seen;
      console.log(JSON.stringify(rest));
      console.log("stock", Object.entries(stock).map(([k, v]: any) => `${k} ${v.n}`).join(", "));
      console.log("made", Object.entries(made).filter(([, v]: any) => v > 0).map(([k, v]: any) => `${k} ${v.toFixed(1)}`).join(", "));
      console.log("nests", Object.values(nests).length, "smoky", (Object.values(nests) as any[]).filter((n) => n.smoke).length, "turrets", Object.values(turrets).length);
      console.log("patches", (Object.values(patches) as any[]).map((p) => `${p.name} ${Math.round(p.amount)} at ${Math.round(p.x)},${Math.round(p.y)}`).join("; "));
    }
  } finally {
    await game.stop();
  }
}
