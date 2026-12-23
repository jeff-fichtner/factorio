import { Died, Player } from "./player.ts";

/** Fights at the place where the character comes back until nothing is left near it: node play/stand.ts <lives> <radius> */
const lives = Number(process.argv[2] ?? 6);
const radius = Number(process.argv[3] ?? 25);
for (let life = 0; life < lives; life++) {
  const p = new Player();
  p.hunting = true;
  try {
    await p.begin(6);
    const { task } = await p.op<{ task: number }>("fight", { position: p.position, radius, stop_health: 0, hold: true });
    const end = await p.task(task, 12);
    const { health, nearest_enemy } = await p.check();
    console.log(life, end.status, JSON.stringify(end.detail), "health", Math.round(health), JSON.stringify(nearest_enemy));
    if (nearest_enemy === undefined || nearest_enemy.distance > radius) {
      p.end();
      break;
    }
  } catch (error) {
    if (!(error instanceof Died)) {
      throw error;
    }
    console.log(life, "died");
  }
  p.end();
}
