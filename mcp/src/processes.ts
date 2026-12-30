import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { OWN_PROGRAM } from "./closed.ts";

const run = promisify(execFile);

/** A Factorio process on this computer, whoever started it. */
export interface GameProcess { pid: number; commandLine: string; created: string; megabytes: number }

/** Every Factorio running on this computer, the AI's copy of the program among them. Windows only: the game's paths here are the Windows build's. */
export async function factorioProcesses(): Promise<GameProcess[]> {
  // Without the encoding named, a path with an accent comes back in the console's code page.
  const query = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter "Name='factorio.exe' OR Name='${OWN_PROGRAM}'" | ForEach-Object { @{ pid = $_.ProcessId; commandLine = [string]$_.CommandLine; created = $_.CreationDate.ToUniversalTime().ToString('o'); megabytes = [int]($_.WorkingSetSize / 1MB) } } | ConvertTo-Json -Compress`;
  const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", query], { windowsHide: true });
  if (stdout.trim() === "") {
    return [];
  }
  const found = JSON.parse(stdout) as GameProcess | GameProcess[];
  return Array.isArray(found) ? found : [found];
}
