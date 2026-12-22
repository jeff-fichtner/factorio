import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/** A headless game hosting a copy of a save, with this repo's Live Link mod, in its own data folder. */
export interface TestGame {
  port: number;
  scriptOutput: string;
  install: string;
  /** The data folder's mods folder, which holds the game's copy of Live Link. */
  mods: string;
  stop: () => Promise<void>;
}

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is not set`);
  }
  return value.trim();
}

/** The folder the test game uses as its data folder. */
export function testData(): string {
  return resolve(required("FACTORIO_TEST_DATA"));
}

/**
 * Starts the game. fresh (the default) puts a clean copy of the mod in place; otherwise the repo's files are
 * copied over the game's copy, keeping the data-stage changes written into it.
 */
export async function startGame(options: { fresh?: boolean } = {}): Promise<TestGame> {
  const install = required("FACTORIO_INSTALL");
  const data = testData();
  const save = resolve(required("FACTORIO_TEST_SAVE"));
  if (!existsSync(save)) {
    throw new Error(`FACTORIO_TEST_SAVE does not exist: ${save}`);
  }
  for (const dir of ["config", "mods"]) {
    mkdirSync(join(data, dir), { recursive: true });
  }
  writeFileSync(join(data, "config", "config.ini"), `[path]\nread-data=__PATH__executable__/../../data\nwrite-data=${data.replaceAll("\\", "/")}\n`);
  const mod = join(data, "mods", "live-link");
  if (options.fresh ?? true) {
    rmSync(mod, { recursive: true, force: true });
  }
  cpSync(resolve(import.meta.dirname, "..", "..", "mods", "live-link"), mod, { recursive: true });
  writeFileSync(join(data, "mods", "mod-list.json"), JSON.stringify({ mods: [{ name: "base", enabled: true }, { name: "live-link", enabled: true }] }));
  const settings = join(data, "test-server-settings.json");
  writeFileSync(settings, JSON.stringify({
    name: "live-link test", description: "", visibility: { public: false, lan: false },
    require_user_verification: false, max_players: 1, auto_pause: false, autosave_interval: 0,
  }));

  const exe = join(install, "bin", "x64", "factorio.exe");
  const game: ChildProcess = spawn(exe, [
    "--config", join(data, "config", "config.ini"),
    "--start-server", save,
    "--server-settings", settings,
    "--bind", "127.0.0.1:0",
    "--enable-lua-udp", "0",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  const exited = new Promise<void>((done) => game.on("exit", () => done()));
  const stop = async () => {
    game.kill();
    await exited;
  };

  let log = "";
  try {
    const port = await new Promise<number>((resolvePort, reject) => {
      const timer = setTimeout(() => reject(new Error(`the game did not start within 60 s:\n${log.slice(-3000)}`)), 60_000);
      let udp: number | undefined;
      const read = (chunk: Buffer): void => {
        log += chunk.toString();
        udp ??= Number(/Lua UDP socket listening on port (\d+)/.exec(log)?.[1]) || undefined;
        if (/Error/.test(log)) {
          clearTimeout(timer);
          reject(new Error(`the game reported an error:\n${log.slice(-3000)}`));
        } else if (udp !== undefined && /to\(InGame\)/.test(log)) {
          clearTimeout(timer);
          resolvePort(udp);
        }
      };
      game.stdout!.on("data", read);
      game.stderr!.on("data", read);
      game.on("exit", (code) => reject(new Error(`the game exited with ${code}:\n${log.slice(-3000)}`)));
    });
    return { port, scriptOutput: join(data, "script-output"), install, mods: join(data, "mods"), stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** The MCP server, as Claude Code runs it, connected to a test game, with a fresh copy of the repo's library. */
export async function connectServer(game: TestGame): Promise<{ client: Client; library: string }> {
  const library = join(testData(), "library");
  rmSync(library, { recursive: true, force: true });
  cpSync(resolve(import.meta.dirname, "..", "..", "library"), library, { recursive: true });
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [resolve(import.meta.dirname, "..", "src", "server.ts")],
    env: {
      ...process.env, FACTORIO_LIVE_PORT: String(game.port), FACTORIO_SCRIPT_OUTPUT: game.scriptOutput,
      FACTORIO_INSTALL: game.install, FACTORIO_LIBRARY: library, FACTORIO_MODS: game.mods,
    } as Record<string, string>,
  }));
  return { client, library };
}

type ToolResult = { content: { type: string; text?: string }[]; isError?: boolean };

/** Calls a tool and parses its JSON answer; a tool error is thrown with its message. */
export async function tool(client: Client, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const result = (await client.callTool({ name, arguments: args }, undefined, { timeout: 600_000 })) as ToolResult;
  const body = result.content.map((c) => c.text ?? "").join("");
  if (result.isError) {
    throw new Error(body);
  }
  return JSON.parse(body);
}
