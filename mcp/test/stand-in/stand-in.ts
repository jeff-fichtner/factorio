import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

/** Builds the program that stands in for the game (stand-in.cs) with the compiler Windows has, and answers its SHA-256. */
export async function buildStandIn(file: string): Promise<string> {
  const build = "Add-Type -Path $env:STAND_IN_CODE -OutputAssembly $env:STAND_IN_FILE -OutputType WindowsApplication -ReferencedAssemblies System.Windows.Forms, System.Drawing";
  await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", build], {
    windowsHide: true, env: { ...process.env, STAND_IN_CODE: join(import.meta.dirname, "stand-in.cs"), STAND_IN_FILE: file },
  });
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}
