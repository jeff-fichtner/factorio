import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** A headless game hosting a copy of a save, with this repo's Live Link mod, in its own data folder. */
export interface TestGame {
  port: number;
  scriptOutput: string;
  install: string;
  stop: () => void;
}

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is not set`);
  }
  return value.trim();
}

export async function startGame(): Promise<TestGame> {
  const install = required("FACTORIO_INSTALL");
  const data = resolve(required("FACTORIO_TEST_DATA"));
  const save = resolve(required("FACTORIO_TEST_SAVE"));
  if (!existsSync(save)) {
    throw new Error(`FACTORIO_TEST_SAVE does not exist: ${save}`);
  }
  for (const dir of ["config", "mods"]) {
    mkdirSync(join(data, dir), { recursive: true });
  }
  writeFileSync(join(data, "config", "config.ini"), `[path]\nread-data=__PATH__executable__/../../data\nwrite-data=${data.replaceAll("\\", "/")}\n`);
  rmSync(join(data, "mods", "live-link"), { recursive: true, force: true });
  cpSync(resolve(import.meta.dirname, "..", "..", "mods", "live-link"), join(data, "mods", "live-link"), { recursive: true });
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

  let log = "";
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
  return { port, scriptOutput: join(data, "script-output"), install, stop: () => game.kill() };
}
