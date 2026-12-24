import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { tool } from "./game.ts";

/** The install folder here holds no game, so nothing can open even where a refusal were missing. */
describe("a window, where the settings do not allow one", () => {
  let folder: string;
  let client: Client;

  before(async () => {
    folder = mkdtempSync(join(tmpdir(), "own-game-"));
    mkdirSync(join(folder, "install", "doc-html"), { recursive: true });
    writeFileSync(join(folder, "install", "doc-html", "runtime-api.json"), JSON.stringify({ classes: [], events: [], concepts: [], defines: [], global_objects: [], global_functions: [] }));
    mkdirSync(join(folder, "library", "builds"), { recursive: true });
    const { FACTORIO_OWN_WINDOW: _, ...env } = process.env;
    client = new Client({ name: "test", version: "0" });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [resolve(import.meta.dirname, "..", "src", "server.ts")],
      env: { ...env, FACTORIO_LIVE_PORT: "34999", FACTORIO_INSTALL: join(folder, "install"), FACTORIO_LIBRARY: join(folder, "library"), FACTORIO_OWN_DATA: join(folder, "data") } as Record<string, string>,
    }));
  });

  after(async () => {
    await client?.close();
    rmSync(folder, { recursive: true, force: true });
  });

  for (const [name, args] of [
    ["new_game", { name: "a" }],
    ["start_game", { save: "a" }],
    ["load_game", { save: "a", discard: true }],
    ["restart_game", { save_as: "a" }],
  ] as const) {
    it(`${name} refuses it, saying why`, async () => {
      await assert.rejects(tool(client, name, { ...args, window: true }), /a window is refused: .*Steam Cloud/);
    });
  }
});
