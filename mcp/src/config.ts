import { existsSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

/**
 * Where the running game is and how to reach it. A server serves one game. With FACTORIO_OWN_DATA it is the AI's own,
 * which the server starts and stops in that data folder. Without it, it is a game a person starts, which the server
 * only connects to: starting one then says that the variable is not set.
 */
export interface Config {
  /** The AI's own data folder, when this server runs the AI's own game. */
  ownData?: string;
  /** Whether the AI's own game may open a window, which writes to the Steam Cloud of whoever is signed in to Steam. */
  ownWindow: boolean;
  /** The port the game's Lua UDP socket listens on: the number after --enable-lua-udp. */
  port: number;
  /** The game's script-output folder, where screenshots are written. */
  scriptOutput: string;
  /** The game's install folder, which holds doc-html/runtime-api.json. */
  install: string;
  /** The library: standard builds (builds/), the opening book (openings.json) and the records of play. */
  library: string;
  /** The game's mods folder, which holds the Live Link mod the data-stage changes are written into. */
  mods: string;
}

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is not set`);
  }
  return value.trim();
}

/** The AI's data folder, refused when it is where a person's game keeps its saves and mods. */
function ownDataFolder(value: string): string {
  const folder = resolve(value);
  const person = resolve(required("APPDATA"), "Factorio");
  const inside = relative(person, folder);
  if (inside === "" || (!inside.startsWith("..") && !isAbsolute(inside))) {
    throw new Error(`FACTORIO_OWN_DATA is inside the game's own data folder, which belongs to a person: ${folder}`);
  }
  return folder;
}

/** A window is refused unless it is allowed in so many words, so leaving the variable out is the safe side. */
function windowAllowed(): boolean {
  const value = process.env["FACTORIO_OWN_WINDOW"];
  if (value !== undefined && value !== "allow") {
    throw new Error(`FACTORIO_OWN_WINDOW is allow, or not set at all: ${value}`);
  }
  return value === "allow";
}

/** Reads the configuration from the environment and fails on the first value missing or wrong. */
export function loadConfig(): Config {
  const portText = required("FACTORIO_LIVE_PORT");
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`FACTORIO_LIVE_PORT is not a port number: ${portText}`);
  }
  const install = required("FACTORIO_INSTALL");
  if (!existsSync(join(install, "doc-html", "runtime-api.json"))) {
    throw new Error(`FACTORIO_INSTALL has no doc-html/runtime-api.json: ${install}`);
  }
  const library = required("FACTORIO_LIBRARY");
  if (!existsSync(join(library, "builds"))) {
    throw new Error(`FACTORIO_LIBRARY has no builds folder: ${library}`);
  }
  if (process.env["FACTORIO_OWN_DATA"] !== undefined) {
    const ownData = ownDataFolder(required("FACTORIO_OWN_DATA"));
    return { ownData, ownWindow: windowAllowed(), port, scriptOutput: join(ownData, "script-output"), install, library, mods: join(ownData, "mods") };
  }
  const scriptOutput = required("FACTORIO_SCRIPT_OUTPUT");
  const mods = required("FACTORIO_MODS");
  if (!existsSync(join(mods, "live-link", "info.json"))) {
    throw new Error(`FACTORIO_MODS has no live-link mod folder: ${mods}`);
  }
  return { ownWindow: false, port, scriptOutput, install, library, mods };
}
