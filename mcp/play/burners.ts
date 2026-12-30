import type { Entity, Player } from "./player.ts";

/** One tour of the hand-fed burners: takes the plates and tops up the fuel. */
export async function tour(p: Player): Promise<void> {
  const all = (await p.survey()).filter(p.home);
  const burners = all.filter((e) => e.name === "burner-mining-drill" || e.name === "stone-furnace" || e.name === "boiler");
  const fuel = burners.length * 8;
  for (const chest of all.filter((e) => e.name === "iron-chest" && (e.holds?.coal ?? 0) >= 20)) {
    if ((await p.have("coal")) < fuel) {
      await p.take(chest);
    }
  }
  const coal = await p.have("coal");
  if (coal < fuel * 0.7) {
    await p.gather("coal", fuel - coal);
  }
  for (const e of all.filter((e) => e.name === "gun-turret" && (e.holds?.["firearm-magazine"] ?? 0) < 6)) {
    const give = Math.min(10 - (e.holds?.["firearm-magazine"] ?? 0), await p.have("firearm-magazine"));
    if (give > 0) {
      await p.put(e, { "firearm-magazine": give });
    }
  }
  const places = [...burners].sort((a, b) => a.x + a.y - b.x - b.y);
  const made = (e: Entity) => (e.holds?.["iron-plate"] ?? 0) + (e.holds?.["copper-plate"] ?? 0) + (e.holds?.["stone-brick"] ?? 0);
  for (const e of places) {
    const want = e.name === "burner-mining-drill" ? 12 : e.name === "boiler" ? 30 : 8;
    if (e.name === "stone-furnace" && made(e) > 0) {
      await p.take(e);
    }
    const has = e.holds?.coal ?? 0;
    if (has < want / 2 && (await p.have("coal")) >= want - has) {
      await p.put(e, { coal: want - has });
    }
  }
}

/** Tours until the character holds these; stone comes from its chest or by hand. */
export async function until(p: Player, items: Record<string, number>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const held = await p.inventory();
    const short = Object.entries(items).filter(([name, n]) => (held[name] ?? 0) < n);
    if (short.length === 0) {
      return;
    }
    const stone = short.find(([name]) => name === "stone");
    if (stone !== undefined) {
      const chest = [...p.standing.values()].find((e) => e.name === "iron-chest" && p.home(e) && (e.holds?.stone ?? 0) > 0);
      if (chest !== undefined) {
        await p.take(chest);
      }
      const still = stone[1] - (await p.have("stone"));
      if (still > 0) {
        await p.gather("stone", Math.min(still, 60));
      }
      continue;
    }
    await tour(p);
    await p.wait(30);
  }
  throw new Error(`still short of ${JSON.stringify(items)}`);
}
