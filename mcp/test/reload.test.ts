import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { tool } from "./game.ts";

/** The server runs from a copy of its files here, which the tests change under it. No game is needed. */
describe("reloading the tools in a running session", () => {
  let folder: string;
  let client: Client;
  let changes = 0;
  const file = () => join(folder, "mcp", "src", "tools.ts");
  const names = async () => (await client.listTools()).tools.map((t) => t.name);

  before(async () => {
    folder = mkdtempSync(join(tmpdir(), "reload-"));
    const mcp = resolve(import.meta.dirname, "..");
    cpSync(join(mcp, "src"), join(folder, "mcp", "src"), { recursive: true });
    cpSync(join(mcp, "package.json"), join(folder, "mcp", "package.json"));
    symlinkSync(join(mcp, "node_modules"), join(folder, "mcp", "node_modules"), "junction");
    mkdirSync(join(folder, "install", "doc-html"), { recursive: true });
    writeFileSync(join(folder, "install", "doc-html", "runtime-api.json"), JSON.stringify({ classes: [], events: [], concepts: [], defines: [], global_objects: [], global_functions: [] }));
    mkdirSync(join(folder, "library", "builds"), { recursive: true });
    client = new Client({ name: "test", version: "0" });
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => { changes += 1; });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [join(folder, "mcp", "src", "server.ts")],
      env: { ...process.env, FACTORIO_LIVE_PORT: "34998", FACTORIO_INSTALL: join(folder, "install"), FACTORIO_LIBRARY: join(folder, "library"), FACTORIO_OWN_DATA: join(folder, "data") } as Record<string, string>,
    }));
  });

  after(async () => {
    await client?.close();
    rmSync(folder, { recursive: true, force: true });
  });

  it("brings in a new tool, and tells the session its list changed", async () => {
    assert.ok(!(await names()).includes("hello"));
    const source = readFileSync(file(), "utf8");
    writeFileSync(file(), source.replace("registerPlayerTools(context);", 'registerPlayerTools(context);\nserver.registerTool("hello", {}, async () => text({ said: "hi" }));'));
    await tool(client, "reload");
    assert.ok((await names()).includes("hello"));
    assert.equal(changes, 1);
    assert.deepEqual(await tool(client, "hello"), { said: "hi" });
  });

  it("keeps the tools that run when the files do not start, and says why", async () => {
    const source = readFileSync(file(), "utf8");
    writeFileSync(file(), `${source}\nthrow new Error("half-written");\n`);
    await assert.rejects(tool(client, "reload"), /half-written/);
    assert.deepEqual(await tool(client, "hello"), { said: "hi" });
    writeFileSync(file(), source);
  });

  it("ends with the session though a call was cancelled", async () => {
    // Connected to a person's game that is not there, a ping waits ten seconds for its answer.
    const { FACTORIO_OWN_DATA: _, ...env } = process.env;
    mkdirSync(join(folder, "mods", "live-link"), { recursive: true });
    writeFileSync(join(folder, "mods", "live-link", "info.json"), "{}");
    const server = spawn(process.execPath, [join(folder, "mcp", "src", "server.ts")], {
      env: { ...env, FACTORIO_LIVE_PORT: "34997", FACTORIO_INSTALL: join(folder, "install"), FACTORIO_LIBRARY: join(folder, "library"), FACTORIO_SCRIPT_OUTPUT: folder, FACTORIO_MODS: join(folder, "mods") }, stdio: ["pipe", "pipe", "ignore"],
    });
    const say = (message: object) => server.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
    const greeted = new Promise((done) => server.stdout.once("data", done));
    say({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } });
    await greeted;
    say({ method: "notifications/initialized" });
    say({ id: 2, method: "tools/call", params: { name: "ping", arguments: {} } });
    say({ method: "notifications/cancelled", params: { requestId: 2 } });
    const ended = new Promise<boolean>((done) => server.on("exit", () => done(true)));
    server.stdin.end();
    const inTime = await Promise.race([ended, new Promise<boolean>((done) => setTimeout(() => done(false), 5_000))]);
    server.kill();
    assert.equal(inTime, true);
  });
});
