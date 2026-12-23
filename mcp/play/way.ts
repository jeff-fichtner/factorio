import { far, type Player, type Point } from "./player.ts";

const CELL = 16;

/** A way over charted land that keeps as far from the nests as it can, as points to walk to one after another. */
export async function safeWay(p: Player, from: Point, to: Point): Promise<Point[]> {
  const margin = 160;
  const left = Math.floor((Math.min(from.x, to.x) - margin) / CELL), top = Math.floor((Math.min(from.y, to.y) - margin) / CELL);
  const w = Math.ceil((Math.max(from.x, to.x) + margin) / CELL) - left, h = Math.ceil((Math.max(from.y, to.y) + margin) / CELL) - top;
  const middle = (i: number): Point => ({ x: (left + (i % w) + 0.5) * CELL, y: (top + Math.floor(i / w) + 0.5) * CELL });
  const cellOf = (e: Point) => Math.floor(e.x / CELL) - left + (Math.floor(e.y / CELL) - top) * w;
  const centre = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const { entities } = await p.op<{ entities: Record<string, { position: Point }> }>("find", { near: centre, radius: far(from, to) / 2 + margin, force: "enemy", type: ["unit-spawner", "turret"], limit: 1000 });
  const nests = Object.values(entities).map((e) => e.position);
  const cost = new Array<number>(w * h).fill(1);
  const BLOCK = 8;
  for (let by = 0; by < h; by += BLOCK) {
    for (let bx = 0; bx < w; bx += BLOCK) {
      const corner = { x: (left + bx) * CELL, y: (top + by) * CELL };
      const { rows } = await p.op<{ rows: Record<string, string> }>("terrain", { area: { left_top: corner, right_bottom: { x: corner.x + BLOCK * CELL, y: corner.y + BLOCK * CELL } } });
      const lines = Object.values(rows);
      for (let y = by; y < Math.min(h, by + BLOCK); y++) {
        for (let x = bx; x < Math.min(w, bx + BLOCK); x++) {
          const tiles = lines.slice((y - by) * CELL, (y - by + 1) * CELL).map((line) => line.slice((x - bx) * CELL, (x - bx + 1) * CELL)).join("");
          const wet = [...tiles].filter((t) => t === "~" || t === "?").length;
          cost[x + y * w] = wet > tiles.length / 4 ? Infinity : 1;
        }
      }
    }
  }
  cost.forEach((c, i) => {
    const nearest = Math.min(Infinity, ...nests.map((n) => far(n, middle(i))));
    cost[i] = c + (nearest < 40 ? 60 : nearest < 60 ? 15 : nearest < 80 ? 3 : 0);
  });
  const start = cellOf(from), goal = cellOf(to);
  const best = new Map<number, number>([[start, 0]]), before = new Map<number, number>(), open = new Set([start]);
  while (open.size > 0) {
    const i = [...open].reduce((a, b) => (best.get(a)! <= best.get(b)! ? a : b));
    open.delete(i);
    if (i === goal) {
      break;
    }
    const x = i % w, y = Math.floor(i / w);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx === 0 && dy === 0) || x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) {
          continue;
        }
        const j = i + dx + dy * w, total = best.get(i)! + (j === goal ? 1 : cost[j]!) * Math.hypot(dx, dy);
        if (total < (best.get(j) ?? Infinity)) {
          best.set(j, total);
          before.set(j, i);
          open.add(j);
        }
      }
    }
  }
  if (!best.has(goal)) {
    throw new Error(`no way over charted land to ${to.x},${to.y}`);
  }
  const cells = [goal];
  while (cells[0] !== start) {
    cells.unshift(before.get(cells[0]!)!);
  }
  // Every fourth cell: near enough to one another that the walk between them keeps to the way.
  return [...cells.filter((_, i) => i % 4 === 3 && i < cells.length - 2).map(middle), to];
}
