import { existsSync, readFileSync, statSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

/** The file once it exists and its size has stopped changing: the game writes screenshots after the tick. */
export async function settledFile(file: string, timeoutMs: number): Promise<Buffer> {
  const until = Date.now() + timeoutMs;
  let last = -1;
  while (Date.now() < until) {
    if (existsSync(file)) {
      const size = statSync(file).size;
      if (size > 0 && size === last) {
        return readFileSync(file);
      }
      last = size;
    }
    await sleep(200);
  }
  throw new Error(`the game did not write ${file} within ${timeoutMs} ms`);
}
