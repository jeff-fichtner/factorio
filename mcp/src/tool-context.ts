import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import type { Link } from "./link.ts";

/** What the game's run operation answers, as far as the records keep it. */
export interface RunState { game: string; name: string; fair: boolean; seed: number; tick: number }

/** What the files of tools share. */
export interface ToolContext {
  server: McpServer;
  link: Link;
  handle: z.ZodObject<{ $handle: z.ZodNumber }>;
  position: z.ZodType;
  player: z.ZodOptional<z.ZodNumber>;
  character: z.ZodType<{ $handle: number } | undefined>;
  /** Starts, ends or reads the game's run, telling the game which files of the mod it plays with. */
  run: (args: { action: "start" | "status" | "end"; name?: string; fair?: boolean }) => Promise<RunState>;
  /** Writes a moment of a run into the library's records. */
  recordRun: (event: "started" | "loaded" | "ended", run: RunState) => void;
}

export const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 1) }] });
