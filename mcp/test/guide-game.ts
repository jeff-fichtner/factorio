import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { join, resolve } from "node:path";
import { testData } from "./game.ts";

const MODS = resolve(import.meta.dirname, "..", "..", "mods");
const GAME_LINE = /Starting RCON interface at IP ADDR:\(\{[^:]*:(\d+)\}\)/;

function install(): string {
  const value = process.env.FACTORIO_INSTALL;
  if (value === undefined || value.trim() === "") {
    throw new Error("FACTORIO_INSTALL is not set");
  }
  return value.trim();
}

export const FACTORIO = (): string => join(install(), "bin", "x64", "factorio.exe");

/** A data folder of its own with the named mods of this repo in it, as they are now. Returns the config file. */
export function prepare(name: string, mods: string[]): { data: string; config: string } {
  const data = testData(name);
  rmSync(join(data, "mods"), { recursive: true, force: true });
  for (const dir of ["config", "mods"]) {
    mkdirSync(join(data, dir), { recursive: true });
  }
  const config = join(data, "config", "config.ini");
  writeFileSync(config, `[path]\nread-data=__PATH__executable__/../../data\nwrite-data=${data.replaceAll("\\", "/")}\n`);
  for (const mod of mods) {
    cpSync(join(MODS, mod), join(data, "mods", mod), { recursive: true });
  }
  writeFileSync(join(data, "mods", "mod-list.json"), JSON.stringify({ mods: ["base", ...mods].map((mod) => ({ name: mod, enabled: true })) }));
  return { data, config };
}

/** Sends Lua to a hosted game over RCON, one command at a time. */
class Rcon {
  private readonly socket: Socket;
  private buffer: Buffer = Buffer.alloc(0);
  private readonly waiting = new Map<number, (text: string) => void>();
  private next = 1;

  constructor(socket: Socket) {
    this.socket = socket;
    socket.on("data", (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      while (this.buffer.length >= 4 && this.buffer.length >= 4 + this.buffer.readInt32LE(0)) {
        const size = this.buffer.readInt32LE(0);
        const id = this.buffer.readInt32LE(4);
        const text = this.buffer.subarray(12, 4 + size - 2).toString("utf8");
        this.buffer = this.buffer.subarray(4 + size);
        this.waiting.get(id)?.(text);
        this.waiting.delete(id);
      }
    });
  }

  send(type: number, body: string): Promise<string> {
    const id = this.next++;
    const text = Buffer.from(body, "utf8");
    const packet = Buffer.alloc(14 + text.length);
    packet.writeInt32LE(10 + text.length, 0);
    packet.writeInt32LE(id, 4);
    packet.writeInt32LE(type, 8);
    text.copy(packet, 12);
    return new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`no answer from the game to: ${body.slice(0, 200)}`)), 120_000);
      this.waiting.set(id, (answer) => {
        clearTimeout(timer);
        done(answer);
      });
      this.socket.write(packet);
    });
  }

  close(): void {
    this.socket.destroy();
  }
}

export interface GuideGame {
  /** Runs Lua in the guide's own game and gives back what it returns. An error in it is thrown. */
  lua: (code: string) => Promise<any>;
  log: () => string;
  stop: () => Promise<void>;
}

/** Hosts a save (or, with none, a new map of this seed) without a window, with the guide in it and Live Link beside it. */
export async function host(name: string, save: string | { seed: number }, mods = ["guide", "live-link"]): Promise<GuideGame> {
  const { data, config } = prepare(name, mods);
  let file = join(data, "hosted.zip");
  if (typeof save === "string") {
    if (!existsSync(save)) {
      throw new Error(`there is no save ${save}`);
    }
    cpSync(save, file);
  } else {
    rmSync(file, { force: true });
    await run(["--config", config, "--create", file, "--map-gen-seed", String(save.seed)]);
  }
  const settings = join(data, "server-settings.json");
  writeFileSync(settings, JSON.stringify({ name: "guide test", description: "", visibility: { public: false, lan: false }, require_user_verification: false, max_players: 1, auto_pause: false, autosave_interval: 0 }));
  const password = randomBytes(12).toString("hex");
  const game: ChildProcess = spawn(FACTORIO(), [
    "--config", config, "--start-server", file, "--server-settings", settings, "--bind", "127.0.0.1:0", "--rcon-bind", "127.0.0.1:0", "--rcon-password", password,
  ], { stdio: ["ignore", "pipe", "pipe"] });
  const exited = new Promise<void>((done) => game.on("exit", () => done()));
  let log = "";
  const stop = async () => {
    game.kill();
    await exited;
  };
  try {
    const port = await new Promise<number>((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`the game did not start:\n${log.slice(-3000)}`)), 120_000);
      const read = (chunk: Buffer): void => {
        log += chunk.toString();
        const found = GAME_LINE.exec(log)?.[1];
        if (/Error /.test(log)) {
          clearTimeout(timer);
          fail(new Error(`the game reported an error:\n${log.slice(-3000)}`));
        } else if (found !== undefined && /to\(InGame\)/.test(log)) {
          clearTimeout(timer);
          done(Number(found));
        }
      };
      game.stdout!.on("data", read);
      game.stderr!.on("data", read);
      game.on("exit", (code) => fail(new Error(`the game exited with ${code}:\n${log.slice(-3000)}`)));
    });
    const socket = await new Promise<Socket>((done, fail) => {
      const made = connect(port, "127.0.0.1", () => done(made)).on("error", fail);
    });
    const rcon = new Rcon(socket);
    await rcon.send(3, password);
    // The first command of a game only warns about achievements.
    await rcon.send(2, "/sc local _ = 1");
    const lua = async (code: string): Promise<any> => {
      const answer = await rcon.send(2, `/sc local ok, out = pcall(function() ${code} end) rcon.print(helpers.table_to_json({ ok = ok, out = out }))`);
      if (answer.trim() === "") {
        throw new Error(`the game gave no answer:\n${log.slice(-2000)}`);
      }
      const { ok, out } = JSON.parse(answer);
      if (!ok) {
        throw new Error(String(out));
      }
      return out;
    };
    return { lua, log: () => log, stop: async () => { rcon.close(); await stop(); } };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** Runs the game to its end and gives back what it printed. */
export function run(args: string[]): Promise<string> {
  return new Promise((done, fail) => {
    const game = spawn(FACTORIO(), args, { stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    game.stdout.on("data", (chunk) => (log += chunk));
    game.stderr.on("data", (chunk) => (log += chunk));
    game.on("exit", (code) => (code === 0 ? done(log) : fail(new Error(`the game exited with ${code}:\n${log.slice(-3000)}`))));
  });
}

const ICON = /\[(?:item|fluid|entity|technology)=([^\]]+)\]/g;

/** A localised string as an English reader sees it, near enough: names of things from their keys, icons left out. */
export function plain(text: unknown): string {
  if (text === undefined || text === null) {
    return "";
  }
  if (!Array.isArray(text)) {
    return String(text).replace(ICON, (_, thing: string) => `<${thing.replaceAll("-", " ")}>`);
  }
  const [key, ...rest] = text as [string, ...unknown[]];
  if (key === "") {
    // An icon right before the name of the same thing says nothing more.
    return rest.map((part, i) => (rest[i + 1] === " " && Array.isArray(rest[i + 2]) && String(part).replace(ICON, "") === "" ? "" : plain(part))).join("").replace(/ {2,}/g, " ").trimStart();
  }
  if (key === "?") {
    return plain(rest[0]);
  }
  return key.replace(/^[^.]+\./, "").replaceAll("-", " ") + (rest.length > 0 && /-name\./.test(key) === false ? ` ${rest.map(plain).join(" ")}` : "");
}
