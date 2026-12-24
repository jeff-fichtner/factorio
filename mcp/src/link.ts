import dgram from "node:dgram";
import { randomUUID } from "node:crypto";

const PROTOCOL = "LL1";

interface Pending {
  parts: (Buffer | undefined)[];
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/** An error the game reported: the request reached it, and it refused or failed. */
export class GameError extends Error {}

/**
 * Talks to the Live Link mod over the game's Lua UDP socket on this computer. The game reads packets
 * only while it runs ticks: a paused game, or one at its menu, answers nothing until it runs again.
 */
export class Link {
  readonly #socket: dgram.Socket;
  readonly #port: number;
  readonly #pending = new Map<string, Pending>();
  readonly #ready: Promise<void>;
  /** Throws when the game this link is for is not up: whatever else answers on its port is another's. */
  mayAsk: () => void = () => {};

  constructor(port: number) {
    this.#port = port;
    this.#socket = dgram.createSocket("udp4");
    this.#socket.on("message", (message) => this.#receive(message));
    this.#ready = new Promise((resolve) => this.#socket.bind(0, "127.0.0.1", () => {
      // An answer comes as a burst of packets, and one lost loses all of it: room for the largest.
      this.#socket.setRecvBufferSize(8 << 20);
      resolve();
    }));
  }

  /** Sends one request and waits for the whole answer. */
  async request(op: string, params: Record<string, unknown> = {}, timeoutMs = 10_000): Promise<unknown> {
    await this.#ready;
    this.mayAsk();
    const id = randomUUID().slice(0, 8);
    const payload = JSON.stringify({ ...params, id, op });
    const answer = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`no answer from the game to ${op} within ${timeoutMs} ms: is it running, unpaused, started with --enable-lua-udp ${this.#port}, with Live Link on?`));
      }, timeoutMs);
      this.#pending.set(id, { parts: [], resolve, reject, timer });
    });
    this.#socket.send(payload, this.#port, "127.0.0.1");
    return answer;
  }

  close(): void {
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("the link was closed"));
    }
    this.#socket.close();
  }

  #receive(message: Buffer): void {
    const newline = message.indexOf(10);
    if (newline < 0) {
      return;
    }
    const [protocol, id, partText, ofText] = message.subarray(0, newline).toString("utf8").split(" ");
    if (protocol !== PROTOCOL || id === undefined) {
      return;
    }
    const pending = this.#pending.get(id);
    if (pending === undefined) {
      return;
    }
    const part = Number(partText);
    const of = Number(ofText);
    pending.parts.length = of;
    pending.parts[part - 1] = message.subarray(newline + 1);
    for (let i = 0; i < of; i++) {
      if (pending.parts[i] === undefined) {
        return;
      }
    }
    clearTimeout(pending.timer);
    this.#pending.delete(id);
    const body = JSON.parse(Buffer.concat(pending.parts as Buffer[]).toString("utf8")) as { ok: boolean; result?: unknown; error?: string };
    if (body.ok) {
      pending.resolve(body.result ?? null);
    } else {
      pending.reject(new GameError(body.error ?? "the game reported an error without a message"));
    }
  }
}
