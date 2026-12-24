// What the guide costs per tick in each save given: the game's own time for scripts, tick by tick, with the guide as the only mod.
// Usage: node test/guide-cost.ts <save.zip>...
import { cpSync } from "node:fs";
import { basename, join } from "node:path";
import { prepare, run } from "./guide-game.ts";

const TICKS = 3600;
for (const save of process.argv.slice(2)) {
  const { data, config } = prepare("guide-cost", ["guide"]);
  const file = join(data, "cost.zip");
  cpSync(save, file);
  const log = await run(["--config", config, "--benchmark", file, "--benchmark-ticks", String(TICKS), "--benchmark-runs", "1", "--benchmark-verbose", "wholeUpdate,scriptUpdate"]);
  const rows = log.split(/\r?\n/).filter((l) => /^t\d+,/.test(l)).map((l) => l.split(",").slice(1).map((n) => Number(n) / 1_000_000));
  if (rows.length !== TICKS) {
    throw new Error(`expected ${TICKS} ticks, read ${rows.length}:\n${log.slice(-1500)}`);
  }
  const script = rows.map((r) => r[1]!).sort((a, b) => a - b);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const at = (share: number) => script[Math.min(script.length - 1, Math.floor(script.length * share))]!.toFixed(3);
  console.log(`${basename(save)}: guide ${mean(script).toFixed(4)} ms a tick on average, median ${at(0.5)}, 99% under ${at(0.99)}, worst ${at(1)}; the whole game ${mean(rows.map((r) => r[0]!)).toFixed(3)} ms`);
  const slow = rows.map((r, i) => [i, r[1]!] as const).sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log(`  slowest: ${slow.map(([i, ms]) => `t${i} ${ms.toFixed(2)}`).join(", ")}`);
}
