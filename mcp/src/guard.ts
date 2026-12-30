import { execFile, spawn } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

/** The folder every Steam library keeps its games in, by which the player's games are told. */
export const STEAM_LIBRARIES = "\\steamapps\\common";

/** Below this much free memory the watch ends the game. More has to be free before one starts. */
const LEAST_FREE_MB = 3_000;

export const GUARD_SCRIPT = join(import.meta.dirname, "guard.ps1");

/** Which game of the player's runs now, in words, or nothing. What lies in the AI's own data folder is none of theirs. */
export async function playersGame(data: string, library = STEAM_LIBRARIES): Promise<string | undefined> {
  const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", GUARD_SCRIPT, "-Folder", data, "-Library", library, "-Look"], { windowsHide: true });
  return stdout.trim() || undefined;
}

/** Starts the watch over the game that is about to start. It lives as long as that game does, also when these tools are gone. */
export function startGuard(data: string, library = STEAM_LIBRARIES, leastFreeMb = LEAST_FREE_MB, script = GUARD_SCRIPT): void {
  // What node starts ends with it, unless it has no console, and PowerShell does nothing without one: so a first
  // PowerShell starts the one that watches.
  const watch = `-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${script}" -Folder "${data}" -Library "${library}" -LeastFreeMb ${leastFreeMb}`;
  const first = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Start-Process powershell.exe -WindowStyle Hidden -ArgumentList $env:FACTORIO_WATCH"],
    { stdio: "ignore", windowsHide: true, env: { ...process.env, FACTORIO_WATCH: watch } });
  // Whoever starts the game waits for the watch to wake, and starts nothing when it does not.
  first.on("error", () => {});
}
