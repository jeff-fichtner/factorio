import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import { settingsFile } from "./player.ts";

/** Calls one tool of the server for the AI's own game, from a shell: node play/tool.ts <tool> '<arguments as JSON>' */

const [name, args] = process.argv.slice(2);
if (name === undefined) {
  throw new Error("name a tool");
}
const root = join(import.meta.dirname, "..");
const client = new Client({ name: "play", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [`--env-file=${join(root, settingsFile())}`, join(root, "src", "server.ts")] }));
const answer = await client.callTool({ name, arguments: JSON.parse(args ?? "{}") as Record<string, unknown> }, undefined, { timeout: 3_600_000 });
for (const part of answer.content as { type: string; text?: string }[]) {
  console.log(part.text ?? part.type);
}
await client.close();
process.exitCode = answer.isError ? 1 : 0;
