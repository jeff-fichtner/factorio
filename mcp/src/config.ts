import { existsSync } from "node:fs";
import { join } from "node:path";

/** Where the running game is and how to reach it. Every value is required: none has a default. */
export interface Config {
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
  const scriptOutput = required("FACTORIO_SCRIPT_OUTPUT");
  const library = required("FACTORIO_LIBRARY");
  if (!existsSync(join(library, "builds"))) {
    throw new Error(`FACTORIO_LIBRARY has no builds folder: ${library}`);
  }
  const mods = required("FACTORIO_MODS");
  if (!existsSync(join(mods, "live-link", "info.json"))) {
    throw new Error(`FACTORIO_MODS has no live-link mod folder: ${mods}`);
  }
  return { port, scriptOutput, install, library, mods };
}
