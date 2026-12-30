import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { noSteam, STEAM_LIBRARY } from "./no-steam.ts";

/**
 * What a game in a window could send out, and what closes it. It reaches Steam (achievements, Steam Cloud, friends)
 * through steam_api64.dll only, and in the AI's copy of the program that library is one with no Steam in it. Every web
 * request (crash reports, mods, sign-in, updates) goes through one part of the game, which obeys its proxy setting: a
 * port of this computer where nobody listens. The README says how that was found out.
 */

/** The programs in which that was looked at: their SHA-256 by game version. Another one opens no window until it is there too. */
const READ_PROGRAMS: Record<string, string> = {
  "2.1.28": "953879ce0415dbbe57eec1238356005217bd09a0cf4d4f2769ae60e7b8b6cb7b",
};

/** The settings that close the rest, in the game's section [other]. Nothing listens on port 9 (discard). */
export const CLOSED_SETTINGS: Record<string, string> = {
  "proxy": "127.0.0.1:9",
  "enable-crash-log-uploading": "false",
  "enable-steam-networking": "false",
  "enable-blueprint-storage-cloud-sync": "false",
  "enable-razer-chroma-support": "false",
  "enable-logitech-led-support": "false",
  "enable-steelseries-gamesense-support": "false",
};

/**
 * The copy has a name of its own, because other programs know games by theirs: Discord shows friends what is played, and
 * NVIDIA's app rewrites the player's own config.ini when a factorio.exe starts.
 */
export const OWN_PROGRAM = "own-game.exe";
const STEAM_APP = "427520";

const programFolder = (data: string): string => join(data, "program", "bin", "x64");

/** The AI's copy of the game's program, in its data folder. */
export const closedProgram = (data: string): string => join(programFolder(data), OWN_PROGRAM);

/** The game's program in its install folder. */
export const installedProgram = (install: string): string => join(install, "bin", "x64", "factorio.exe");

const sumOf = (content: Buffer): string => createHash("sha256").update(content).digest("hex");

/** Fails when the installed program is not one whose ways out were looked at. read is another list, for a program that stands in for the game. */
export function mustBeRead(install: string, read = Object.values(READ_PROGRAMS)): void {
  const program = installedProgram(install);
  const sum = sumOf(readFileSync(program));
  if (!read.includes(sum)) {
    throw new Error(`a window is refused: the game's program is not one of those looked at (${Object.keys(READ_PROGRAMS).join(", ")}), so nothing shows that it sends nothing out: ${program}. mcp/README.md says what to look at before its SHA-256, ${sum}, is added to closed.ts`);
  }
}

/** Makes the copy of the program, without Steam's library, and answers what it is started with. */
export function closeOff(install: string, data: string): NodeJS.ProcessEnv {
  const folder = programFolder(data);
  const installed = readFileSync(installedProgram(install));
  if (!existsSync(closedProgram(data)) || !readFileSync(closedProgram(data)).equals(installed)) {
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    copyFileSync(installedProgram(install), closedProgram(data));
  }
  writeFileSync(join(folder, STEAM_LIBRARY), noSteam());

  const environment = { ...process.env };
  for (const name of Object.keys(environment)) {
    if (OPENS.test(name)) {
      delete environment[name];
    }
  }
  // The window opens without taking the keyboard.
  environment["SDL_WINDOW_ACTIVATE_WHEN_SHOWN"] = "0";
  return environment;
}

/** Variables that tell a program about Steam, or that web requests go another way than the setting says (no_proxy). */
const OPENS = /^steam|_proxy$/i;

/** Fails, naming what is open, unless everything the copy could send out is closed in what it is started from. */
export function mustBeClosed(install: string, data: string, configFile: string, environment: NodeJS.ProcessEnv): void {
  const open: string[] = [];
  const folder = programFolder(data);
  for (const file of readdirSync(folder)) {
    if (file !== OWN_PROGRAM && file !== STEAM_LIBRARY) {
      open.push(`${file} lies beside the program, which might load it`);
    }
  }
  if (sumOf(readFileSync(closedProgram(data))) !== sumOf(readFileSync(installedProgram(install)))) {
    open.push("the copy of the program is not the installed one");
  }
  if (!readFileSync(join(folder, STEAM_LIBRARY)).equals(noSteam())) {
    open.push(`${STEAM_LIBRARY} beside the program is not the one without Steam`);
  }
  open.push(...openSettings(configFile));
  for (const name of Object.keys(environment).filter((n) => OPENS.test(n))) {
    open.push(`the variable ${name} is set`);
  }
  if (open.length > 0) {
    throw new Error(`a window is refused: the game is not closed off: ${open.join("; ")}`);
  }
}

/** Which of the closing settings the game's config file does not hold, each once and in its section. */
export function openSettings(configFile: string): string[] {
  const found = new Map<string, string[]>();
  let section = "";
  for (const line of readFileSync(configFile, "utf8").split(/\r?\n/).map((l) => l.trim())) {
    const at = line.indexOf("=");
    if (line.startsWith("[")) {
      section = line;
    } else if (!line.startsWith(";") && at > 0) {
      const key = `${section}${line.slice(0, at).trim()}`;
      found.set(key, [...(found.get(key) ?? []), line.slice(at + 1).trim()]);
    }
  }
  return Object.entries(CLOSED_SETTINGS).flatMap(([key, value]) => {
    const now = found.get(`[other]${key}`);
    return now?.length === 1 && now[0] === value ? [] : [`${configFile} says ${key}=${now?.join(" and ") ?? "nothing"} and not ${value}`];
  });
}

/** Fails unless the log of a game that has started says itself that it found no Steam and makes no sound. */
export function mustHaveSaidClosed(log: string): void {
  for (const [said, missing] of [
    [/Steam API could not be initialized/, "that it runs without Steam"],
    [/Audio is disabled/, "that it is silent"],
  ] as const) {
    if (!said.test(log)) {
      throw new Error(`the game was stopped: its log does not say ${missing}`);
    }
  }
}

/** The player's own Factorio files, here and in Steam's cloud folder, each with its size and time of writing. */
export async function playersFiles(): Promise<string[]> {
  const appData = process.env["APPDATA"];
  if (appData === undefined) {
    throw new Error("APPDATA is not set");
  }
  const { stdout } = await promisify(execFile)("reg.exe", ["query", "HKCU\\Software\\Valve\\Steam", "/v", "SteamPath"], { windowsHide: true });
  const steam = /REG_SZ\s+(.+?)\s*$/m.exec(stdout)?.[1];
  if (steam === undefined) {
    throw new Error("Steam's folder is not in the registry, so nothing shows whether the player's files stay as they are");
  }
  const users = join(steam, "userdata");
  const folders = [join(appData, "Factorio"), ...readdirSync(users).map((user) => join(users, user, STEAM_APP))].filter((f) => existsSync(f));
  return folders.flatMap((folder) => readdirSync(folder, { recursive: true, encoding: "utf8" }).flatMap((file) => {
    const status = statSync(join(folder, file), { throwIfNoEntry: false });
    return status?.isFile() ? [`${join(folder, file)}, ${status.size} bytes of ${status.mtime.toISOString()}`] : [];
  }));
}

/** The files that are not as they were. */
export function changedFiles(before: string[], now: string[]): string[] {
  return [...now.filter((line) => !before.includes(line)), ...before.filter((line) => !now.includes(line)).map((line) => `before: ${line}`)];
}
