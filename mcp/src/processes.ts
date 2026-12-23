import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** A Factorio process on this computer, whoever started it. */
export interface GameProcess { pid: number; commandLine: string; created: string }

/** Every Factorio running on this computer. Windows only: the game's paths here are the Windows build's. */
export async function factorioProcesses(): Promise<GameProcess[]> {
  const query = "Get-CimInstance Win32_Process -Filter \"Name='factorio.exe'\" | ForEach-Object { @{ pid = $_.ProcessId; commandLine = [string]$_.CommandLine; created = $_.CreationDate.ToUniversalTime().ToString('o') } } | ConvertTo-Json -Compress";
  const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", query], { windowsHide: true });
  if (stdout.trim() === "") {
    return [];
  }
  const found = JSON.parse(stdout) as GameProcess | GameProcess[];
  return Array.isArray(found) ? found : [found];
}
