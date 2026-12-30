import { z } from "zod";
import type { OwnGame, Unsaved } from "./own-game.ts";
import { text, type ToolContext } from "./tool-context.ts";

/** The AI's own game as tools: started, stopped, saved, loaded and edited in its own data folder. */
export function registerOwnGameTools(context: ToolContext, game: OwnGame | undefined): void {
  const { server } = context;
  const own = (): OwnGame => {
    if (game === undefined) {
      throw new Error("FACTORIO_OWN_DATA is not set: this server only connects to a game a person starts");
    }
    return game;
  };
  const window = z.boolean().describe("false runs the game without a window, faster. true opens one, muted and below all other windows, where pictures can be taken: from a copy of the program that has no way to Steam or the web. Refused while a game of the player's runs or memory is short, and ended when a game of theirs starts: save first what should last");
  const name = z.string().describe("A save's name, without .zip");
  const unsaved = {
    save_as: z.string().optional().describe("Save the running game under this name first"),
    discard: z.boolean().optional().describe("true throws away what is unsaved"),
  };
  const unsavedOf = (args: { save_as?: string; discard?: boolean }): Unsaved => {
    if ((args.save_as === undefined) === (args.discard !== true)) {
      throw new Error("say what becomes of the running game: save_as a name, or discard: true");
    }
    return args.save_as === undefined ? { discard: true } : { save_as: args.save_as };
  };
  const loaded = async (answer: Record<string, unknown>) => {
    const ping = answer.game as { fair_run?: string };
    if (ping.fair_run !== undefined) {
      context.recordRun("loaded", await context.run({ action: "status" }));
    }
    return text(answer);
  };

  server.registerTool("game_status", {
    description: "Whether the AI's own game runs: running, not answering (loading, paused or stuck), crashed, ended by its watch (a window closes when a game of the player's starts), not running, or taken by a game these tools did not start; with its save, window and last log lines. Also names any other Factorio on this computer, which is never touched.",
  }, async () => text(await own().status()));

  server.registerTool("saves", { description: "The saves in the AI's own data folder, newest first." }, async () => text(own().saves()));

  server.registerTool("new_game", {
    description: "Makes a new freeplay map in the AI's own data folder, starts it and gives it its character with freeplay's start. The game must not be running.",
    inputSchema: {
      name, window, seed: z.number().int().min(0).max(4_294_967_295).optional().describe("Random when left out"),
      preset: z.string().optional().describe("default, rich-resources, marathon, death-world, death-world-marathon, rail-world, ribbon-world, lakes, island"),
      map_gen_settings: z.record(z.string(), z.unknown()).optional().describe('Over the preset, any part of data/map-gen-settings.example.json, e.g. {"peaceful_mode": true, "autoplace_controls": {"iron-ore": {"size": 2}}}'),
      map_settings: z.record(z.string(), z.record(z.string(), z.unknown())).optional().describe('Difficulty, over the preset, by section, e.g. {"difficulty_settings": {"technology_price_multiplier": 2}, "enemy_evolution": {"enabled": false}, "pollution": {"enabled": false}}'),
    },
  }, async ({ window, ...args }) => text(await own().create(args, window)));

  server.registerTool("start_game", {
    description: "Starts the AI's own game on one of its saves and answers once it plays, with how long that took.",
    inputSchema: { save: name, window },
  }, async ({ save, window }) => loaded(await own().start(save, window)));

  server.registerTool("load_game", {
    description: "Changes to another save: stops the running game, after saving it or discarding it, and starts on the save.",
    inputSchema: { save: name, window, ...unsaved },
  }, async ({ save, window, ...args }) => {
    await own().mayOpen(window);
    if (args.save_as !== save) {
      own().checkSave(save);
    }
    await own().stop(unsavedOf(args));
    return loaded(await own().start(save, window));
  });

  server.registerTool("save_game", {
    description: "Saves the running game under a name and answers once the file is whole. A save that is not the one being played is written over only with replace.",
    inputSchema: { name, replace: z.boolean().optional() },
  }, async ({ name, replace }) => text(await own().save(name, replace)));

  server.registerTool("stop_game", {
    description: "Stops the AI's own game, after saving it or discarding what is unsaved. Never stops a game these tools did not start.",
    inputSchema: unsaved,
  }, async (args) => text(await own().stop(unsavedOf(args))));

  server.registerTool("restart_game", {
    description: "Saves the running game, stops it and starts it again on that save, with or without a window: also how to change between the two.",
    inputSchema: { save_as: z.string(), window },
  }, async ({ save_as, window }) => {
    await own().mayOpen(window);
    await own().stop({ save_as });
    return loaded(await own().start(save_as, window));
  });

  server.registerTool("copy_save", {
    description: "Copies a save file from anywhere on this computer into the AI's own data folder, to load or read. The original is only read.",
    inputSchema: { from: z.string().describe("The full path of a .zip save"), name },
  }, async ({ from, name }) => text(own().copyIn(from, name)));

  server.registerTool("read_save", {
    description: "The parts of a save file, or the text of one that is plain (control.lua, description.json, locale files), read from the file without starting the game.",
    inputSchema: { save: name, part: z.string().optional() },
  }, async ({ save, part }) => text(own().readSave(save, part)));

  server.registerTool("edit_save", {
    description: "Writes a changed copy of a save. parts replaces plain parts in the file itself: control.lua is the save's own script, which the game runs from its next load on. code is Lua the game runs in a copy of its own, without a window, before saving it: the way to change the map, whose format is binary. The result is loaded once to prove it works. A save with a fair run on is refused.",
    inputSchema: { save: name, as: z.string().describe("The new save's name"), parts: z.record(z.string(), z.string()).optional(), code: z.string().optional() },
  }, async ({ save, as, parts, code }) => {
    if (parts === undefined && code === undefined) {
      throw new Error("give parts, code or both");
    }
    return text(await own().edit(save, as, { parts, code }));
  });
}
