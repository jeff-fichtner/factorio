import type { Ground } from "./ground.ts";
import { HOP } from "./pipes.ts";
import type { Plan, Point } from "./player.ts";
import { POLES, wiring } from "./power.ts";

/** Lines over open ground: poles from what has power to what has none, and pipes from one place to another. */

const N = 0, E = 4, S = 8, W = 12;
const STEPS = [[0, -1, N, S], [1, 0, E, W], [0, 1, S, N], [-1, 0, W, E]] as const;

/** No line or pipe leads there over the ground there is. */
/** Nothing leads to a place, or it has no room for what is to stand there. */
export class NoWay extends Error {}

/** A heap by cost: the cheapest out first. */
class Heap<T> {
  readonly #items: { cost: number; value: T }[] = [];
  get size(): number { return this.#items.length; }
  push(cost: number, value: T): void {
    const a = this.#items;
    let i = a.push({ cost, value }) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (a[up]!.cost <= a[i]!.cost) {
        return;
      }
      [a[up], a[i]] = [a[i]!, a[up]!];
      i = up;
    }
  }
  pop(): T {
    const a = this.#items, top = a[0]!, last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let least = i;
        if (l < a.length && a[l]!.cost < a[least]!.cost) { least = l; }
        if (r < a.length && a[r]!.cost < a[least]!.cost) { least = r; }
        if (least === i) { break; }
        [a[least], a[i]] = [a[i]!, a[least]!];
        i = least;
      }
    }
    return top.value;
  }
}

/** Poles from the nearest of some to a place, each on open ground and in wire's reach of the one before; the last one reaches the place. */
export function poleLine(ground: Ground, from: Plan[], to: Plan, pole = "small-electric-pole"): Plan[] {
  const reach = POLES[pole]!.wire;
  // A wire between two kinds of poles is as long as the shorter-reaching one allows.
  const wireTo = (p: Plan) => Math.min(reach, POLES[p.name]!.wire);
  // Each step is a pole. The search goes from the place back to what has power.
  const { left, right, top, bottom } = ground.box;
  const goals = from.filter((p) => p.x > left && p.x < right && p.y > top && p.y < bottom);
  const guess = (p: Point) => Math.min(...goals.map((g) => Math.hypot(g.x - p.x, g.y - p.y))) / reach;
  const best = new Map<string, number>(), heap = new Heap<{ at: Point; cost: number; before?: { at: Point; before?: unknown } }>();
  const offsets: Point[] = [];
  const r = Math.floor(reach);
  for (let x = -r; x <= r; x++) {
    for (let y = -r; y <= r; y++) {
      // Long steps only, and a few short ones for getting round corners.
      const d = Math.hypot(x, y);
      if (d <= reach && (d > reach - 3 || (d > 2 && d < 5 && (x + y) % 2 === 0))) {
        offsets.push({ x, y });
      }
    }
  }
  heap.push(guess(to), { at: to, cost: 0 });
  best.set(`${to.x},${to.y}`, 0);
  for (let tries = 0; heap.size > 0 && tries < 60_000; tries++) {
    const node = heap.pop();
    if (node.cost > best.get(`${node.at.x},${node.at.y}`)!) {
      continue;
    }
    const ends = node.before === undefined ? wireTo(to) : reach;
    if (goals.some((g) => Math.hypot(g.x - node.at.x, g.y - node.at.y) <= Math.min(ends, wireTo(g)))) {
      const out: Plan[] = [];
      for (let n: typeof node | undefined = node; n !== undefined && n.before !== undefined; n = n.before as typeof node) {
        out.push({ name: pole, x: n.at.x, y: n.at.y });
      }
      return out;
    }
    for (const o of offsets) {
      if (ends < reach && Math.hypot(o.x, o.y) > ends) {
        continue;
      }
      const at = { x: node.at.x + o.x, y: node.at.y + o.y }, x = Math.floor(at.x), y = Math.floor(at.y);
      if (!ground.isOpen(x, y)) {
        continue;
      }
      // A tree or ore under it costs a little, so that a line goes round where that is as short.
      const cost = node.cost + 1 + (ground.at(x, y) === "." ? 0 : 0.15), key = `${at.x},${at.y}`;
      if (cost < (best.get(key) ?? Infinity) - 1e-9) {
        best.set(key, cost);
        heap.push(cost + guess(at) * 1.05, { at, cost, before: node });
      }
    }
  }
  throw new NoWay(`no line of poles reaches ${to.x},${to.y}`);
}

/** The poles a part of a layout needs besides its own to have power from what stands: each group of its poles gets a line. */
export function wire(ground: Ground, standing: Plan[], part: Plan[], pole?: string): Plan[] {
  const out: Plan[] = [];
  for (;;) {
    const { live, dark } = wiring([...standing, ...part, ...out]);
    const own = dark.filter((d) => part.some((e) => e.x === d.x && e.y === d.y));
    if (own.length === 0 || live.length === 0) {
      return out;
    }
    const nearest = own.map((d) => ({ d, far: Math.min(...live.map((l) => Math.hypot(l.x - d.x, l.y - d.y))) })).sort((a, b) => a.far - b.far)[0]!.d;
    const line = poleLine(ground, live, nearest, pole);
    if (line.length === 0) {
      throw new Error(`${nearest.name} at ${nearest.x},${nearest.y} is in reach and not wired`);
    }
    ground.take(line, 0);
    out.push(...line);
  }
}

type Tile = [number, number];
const keyOf = (x: number, y: number) => `${x},${y}`;

/**
 * Pipes from a tile to the nearest goal, going underground wherever it can: only plain pipes stop a walk and join what they touch.
 * The first tile gets a plain pipe; a goal is a tile to be reached, where a plain pipe is set unless one is there already.
 */
export function pipeLine(ground: Ground, from: Tile, goals: Map<string, unknown>, standing: ReadonlySet<string> = new Set()): { plan: Plan[]; goal: string; length: number } {
  // Which way a node may go on: any for a plain pipe, only straight on from the end of an underground one.
  interface Node { x: number; y: number; dir: number; cost: number; before?: Node; hop?: number }
  const targets = [...goals.keys()].map((k) => k.split(",").map(Number) as Tile);
  if (targets.length === 0) {
    throw new NoWay(`nowhere to lead a pipe from ${from[0]},${from[1]}`);
  }
  const PER_TILE = 0.35;
  const guess = (x: number, y: number) => {
    let least = Infinity;
    for (const [tx, ty] of targets) {
      least = Math.min(least, Math.abs(tx - x) + Math.abs(ty - y));
    }
    return least * PER_TILE;
  };
  const own = (x: number, y: number) => goals.has(keyOf(x, y));
  const joinsNothing = (x: number, y: number, but?: Tile) => STEPS.every(([dx, dy]) => {
    const key = keyOf(x + dx, y + dy);
    return !ground.fluid.has(key) || goals.has(key) || standing.has(key) || (but !== undefined && x + dx === but[0] && y + dy === but[1]);
  });
  const best = new Map<string, number>(), heap = new Heap<Node>();
  const add = (n: Node) => {
    const key = `${n.x},${n.y},${n.dir}`;
    if (n.cost < (best.get(key) ?? Infinity) - 1e-9) {
      best.set(key, n.cost);
      heap.push(n.cost + guess(n.x, n.y), n);
    }
  };
  add({ x: from[0], y: from[1], dir: -1, cost: 0 });
  for (let tries = 0; heap.size > 0 && tries < 400_000; tries++) {
    const n = heap.pop();
    if (n.cost > best.get(`${n.x},${n.y},${n.dir}`)! + 1e-9) {
      continue;
    }
    if (n.dir === -1 && own(n.x, n.y)) {
      const nodes: Node[] = [];
      for (let at: Node | undefined = n; at !== undefined; at = at.before) {
        nodes.unshift(at);
      }
      const plan: Plan[] = [];
      let length = 0;
      nodes.forEach((at, i) => {
        const before = nodes[i - 1];
        length += before === undefined ? 1 : Math.abs(at.x - before.x) + Math.abs(at.y - before.y);
        if (at.dir === -1) {
          if (!standing.has(keyOf(at.x, at.y))) {
            plan.push({ name: "pipe", x: at.x + 0.5, y: at.y + 0.5 });
          }
        } else {
          const [dx, dy, ahead, back] = STEPS[at.dir]!;
          plan.push({ name: "pipe-to-ground", x: at.x - dx * at.hop! + 0.5, y: at.y - dy * at.hop! + 0.5, direction: back }, { name: "pipe-to-ground", x: at.x + 0.5, y: at.y + 0.5, direction: ahead });
        }
      });
      return { plan, goal: keyOf(n.x, n.y), length };
    }
    // A turn back would run into the tiles the last few steps lie on.
    const behind = new Set<string>();
    for (let at: Node | undefined = n, k = 0; at !== undefined && k < 5; at = at.before, k++) {
      behind.add(keyOf(at.x, at.y));
      if (at.dir !== -1) {
        behind.add(keyOf(at.x - STEPS[at.dir]![0] * at.hop!, at.y - STEPS[at.dir]![1] * at.hop!));
      }
    }
    STEPS.forEach(([dx, dy], dir) => {
      if (n.dir !== -1 && n.dir !== dir) {
        return;
      }
      const x = n.x + dx, y = n.y + dy;
      if (behind.has(keyOf(x, y))) {
        return;
      }
      if (own(x, y) || (ground.isOpen(x, y) && joinsNothing(x, y, [n.x, n.y]))) {
        add({ x, y, dir: -1, cost: n.cost + 1.6, before: n });
      }
      if (!ground.isOpen(x, y) || own(x, y)) {
        return;
      }
      const way = dx === 0 ? "v" : "h";
      for (let hop = 1; hop <= HOP; hop++) {
        const ex = x + dx * hop, ey = y + dy * hop;
        if (ground.under.has(`${ex},${ey},${way}`) || ground.under.has(`${x},${y},${way}`)) {
          break;
        }
        if (ground.isOpen(ex, ey) && !own(ex, ey)) {
          add({ x: ex, y: ey, dir, hop, cost: n.cost + 1.2 + PER_TILE * (hop + 1), before: n });
        }
      }
    });
  }
  throw new NoWay(`no way for a pipe from ${from[0]},${from[1]}`);
}
