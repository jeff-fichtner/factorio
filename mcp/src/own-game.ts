import { spawn } from "node:child_process";
import { createSocket } from "node:dgram";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { constants, setPriority } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Link } from "./link.ts";
import { factorioProcesses, type GameProcess } from "./processes.ts";
import { readZip, writeZip } from "./zip.ts";

/** Where the AI's own game lives: a data folder that is nobody else's, the port its Live Link answers on, and whether it may open a window. */
export interface OwnGameSettings { install: string; data: string; port: number; window: boolean }

/** The game these tools started last, written down in the data folder as it starts, so that another session finds it. */
interface Started { pid: number; save: string; window: boolean; started_at: string }

/** How long after the moment written down a process may have begun and still be the one started then. */
const STARTED_WITHIN_MS = 10_000;

export interface NewGame {
  name: string;
  seed?: number;
  preset?: string;
  map_gen_settings?: Record<string, unknown>;
  map_settings?: Record<string, Record<string, unknown>>;
}

export type Unsaved = { save_as: string } | { discard: true };

const START_TIMEOUT_MS = 180_000;
const MOD = resolve(import.meta.dirname, "..", "..", "mods", "live-link");

/** Factorio's Steam id. Without it a windowed game started outside Steam asks Steam to start it again, without its arguments. */
const STEAM_APP_ID = "427520";

/**
 * The AI's own game: started, stopped, saved and loaded in its own data folder. It starts on saves in that folder
 * only, and stops only a process it started itself: one with its data folder on its command line whose id and start
 * time are the ones written down when it was started.
 */
export class OwnGame {
  readonly #settings: OwnGameSettings;
  readonly #link: Link;

  constructor(settings: OwnGameSettings, link: Link) {
    this.#settings = settings;
    this.#link = link;
    link.mayAsk = () => {
      if (!this.isUp()) {
        throw new Error("the AI's own game is not running: start_game starts a save, new_game makes one");
      }
    };
  }

  /** Whether the game these tools started last is still there. */
  isUp(): boolean {
    const started = this.#started();
    return started !== undefined && isUp(started.pid);
  }

  get #configFile(): string { return join(this.#settings.data, "config", "config.ini"); }
  get #startedFile(): string { return join(this.#settings.data, "started.json"); }
  get #outputFile(): string { return join(this.#settings.data, "game-output.log"); }
  get #saves(): string { return join(this.#settings.data, "saves"); }
  get #exe(): string { return join(this.#settings.install, "bin", "x64", "factorio.exe"); }

  // The data folder ---------------------------------------------------------------------------

  /** Prepares a data folder no game has run in yet. */
  prepareNew(): void {
    if (!existsSync(join(this.#settings.data, "mods", "live-link"))) {
      this.prepare();
    }
  }

  /** Writes what the game reads from its data folder at start: its config, the mods it runs, how it hosts. */
  prepare(): void {
    for (const folder of ["config", "mods", "saves"]) {
      mkdirSync(join(this.#settings.data, folder), { recursive: true });
    }
    const data = this.#settings.data.replaceAll("\\", "/");
    writeFileSync(this.#configFile, [
      "[path]", "read-data=__PATH__executable__/../../data", `write-data=${data}`,
      "[other]", "enable-blueprint-storage-cloud-sync=false", "enable-steam-networking=false",
      "[graphics]", "full-screen=false", "",
    ].join("\n"));
    // Copied over the game's copy, so the data-stage changes written into it stay.
    cpSync(MOD, join(this.#settings.data, "mods", "live-link"), { recursive: true });
    writeFileSync(join(this.#settings.data, "mods", "mod-list.json"), JSON.stringify({ mods: [{ name: "base", enabled: true }, { name: "live-link", enabled: true }] }, null, 2));
    writeFileSync(join(this.#settings.data, "server-settings.json"), JSON.stringify({
      name: "own game", description: "", visibility: { public: false, lan: false }, require_user_verification: false,
      max_players: 1, auto_pause: false, autosave_interval: 10, autosave_slots: 3,
    }, null, 2));
  }

  // What is running ---------------------------------------------------------------------------

  #started(): Started | undefined {
    return existsSync(this.#startedFile) ? (JSON.parse(readFileSync(this.#startedFile, "utf8")) as Started) : undefined;
  }

  /** Whether a process runs in this data folder, by the config file named on its command line. */
  #isHere(p: GameProcess): boolean {
    const plain = (path: string) => path.replaceAll("\\", "/").toLowerCase();
    return plain(p.commandLine).includes(plain(this.#configFile));
  }

  async #look(): Promise<{ ours?: GameProcess; stranger?: GameProcess; others: GameProcess[]; started?: Started }> {
    const all = await factorioProcesses();
    const started = this.#started();
    const here = all.filter((p) => this.#isHere(p));
    const ours = here.find((p) => {
      const after = started === undefined ? NaN : Date.parse(p.created) - Date.parse(started.started_at);
      return p.pid === started?.pid && after > -1_000 && after < STARTED_WITHIN_MS;
    });
    return { ours, stranger: here.find((p) => p !== ours), others: all.filter((p) => !here.includes(p)), started };
  }

  #lastLines(count: number): string[] {
    const file = join(this.#settings.data, "factorio-current.log");
    const source = existsSync(file) ? file : this.#outputFile;
    return existsSync(source) ? readFileSync(source, "utf8").trimEnd().split(/\r?\n/).slice(-count) : [];
  }

  async status(): Promise<Record<string, unknown>> {
    const { ours, stranger, others, started } = await this.#look();
    const rest = others.length > 0 ? { other_factorio_running: others.map((p) => ({ pid: p.pid, note: "not started by these tools; never touched" })) } : {};
    if (stranger !== undefined) {
      return { state: "taken", pid: stranger.pid, note: "a game these tools did not start runs in this data folder; they will not stop it", ...rest };
    }
    if (ours === undefined) {
      if (started === undefined) {
        return { state: "not running", ...rest };
      }
      return { state: "crashed", save: started.save, started_at: started.started_at, note: "the game these tools started is gone, and they did not stop it", last_log_lines: this.#lastLines(15), ...rest };
    }
    const about = { pid: ours.pid, save: started!.save, window: started!.window, started_at: started!.started_at };
    try {
      return { state: "running", ...about, game: await this.#link.request("ping", {}, 3_000), ...rest };
    } catch (error) {
      return { state: "not answering", ...about, note: `the process is up but its Live Link does not answer: still loading, paused, or stuck (${(error as Error).message})`, last_log_lines: this.#lastLines(5), ...rest };
    }
  }

  // Saves -------------------------------------------------------------------------------------

  #savePath(name: string): string {
    if (!/^[A-Za-z0-9_][A-Za-z0-9_ .-]*$/.test(name) || name.endsWith(".zip")) {
      throw new Error(`a save's name is letters, digits, spaces, dots, dashes and underscores, without .zip: ${name}`);
    }
    return join(this.#saves, `${name}.zip`);
  }

  #existing(name: string): string {
    const file = this.#savePath(name);
    if (!existsSync(file)) {
      throw new Error(`no save named ${name}; there are: ${this.saves().map((s) => s.name).join(", ") || "none"}`);
    }
    return file;
  }

  /** Fails when there is no save of that name. Asked before anything is stopped for it. */
  checkSave(name: string): void {
    this.#existing(name);
  }

  /** The saves in this data folder, newest first. */
  saves(): { name: string; megabytes: number; saved_at: string }[] {
    if (!existsSync(this.#saves)) {
      return [];
    }
    return readdirSync(this.#saves)
      .filter((f) => f.endsWith(".zip"))
      .map((f) => ({ f, stat: statSync(join(this.#saves, f)) }))
      .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
      .map(({ f, stat }) => ({ name: f.slice(0, -4), megabytes: Math.round(stat.size / 10_000) / 100, saved_at: stat.mtime.toISOString() }));
  }

  /** Copies a save from anywhere on this computer into this data folder; the original is only read. */
  copyIn(from: string, name: string): { name: string } {
    const to = this.#savePath(name);
    if (existsSync(to)) {
      throw new Error(`a save named ${name} exists already`);
    }
    mkdirSync(this.#saves, { recursive: true });
    copyFileSync(from, to);
    return { name };
  }

  /** Saves the running game under a name and waits until the file is whole. */
  async save(name: string, replace = false): Promise<{ name: string; tick: number; seconds: number }> {
    const file = this.#savePath(name);
    const { ours, started } = await this.#look();
    if (ours === undefined) {
      throw new Error("the game is not running");
    }
    if (existsSync(file) && !replace && started!.save !== name) {
      throw new Error(`a save named ${name} exists and is not the one being played; pass replace to write over it`);
    }
    const before = Date.now();
    // A window saves under a name of its own, which no file has: only a file of the save's own name can be there already.
    const old = stamp(file);
    const answer = (await this.#link.request("save", { name })) as { file: string; tick: number };
    const written = join(this.#saves, answer.file);
    await this.#whole(written, written === file ? old : undefined);
    if (written !== file) {
      renameSync(written, file);
    }
    writeFileSync(this.#startedFile, JSON.stringify({ ...started!, save: name }, null, 2));
    return { name, tick: answer.tick, seconds: (Date.now() - before) / 1000 };
  }

  /** Waits until a save is written anew, over the file whose stamp old is, and complete: it opens as a zip and has stopped growing. */
  async #whole(file: string, old: number | undefined): Promise<void> {
    const until = Date.now() + 120_000;
    let size = -1;
    while (Date.now() < until) {
      if (existsSync(file)) {
        const stat = statSync(file);
        if (stat.mtimeMs !== old && stat.size === size && opens(file)) {
          return;
        }
        size = stat.size;
      }
      await sleep(100);
    }
    throw new Error(`the game did not finish writing ${file} within 120 s`);
  }

  // Starting and stopping ---------------------------------------------------------------------

  async #mustBeFree(): Promise<void> {
    const { ours, stranger, started } = await this.#look();
    if (ours !== undefined) {
      throw new Error(`the game is already running (pid ${ours.pid}, on ${started!.save}, ${started!.window ? "in a window" : "without a window"}): load_game changes the save, stop_game stops it`);
    }
    if (stranger !== undefined) {
      throw new Error(`a game these tools did not start runs in this data folder (pid ${stranger.pid}); they will not stop it`);
    }
    // A game that was just stopped lets go of its port a moment after its process is gone.
    const until = Date.now() + 3_000;
    let free = await isFree(this.#settings.port);
    while (!free && Date.now() < until) {
      await sleep(100);
      free = await isFree(this.#settings.port);
    }
    if (!free) {
      throw new Error(`something else listens on port ${this.#settings.port}, which may be a person's game: give this server a FACTORIO_LIVE_PORT of its own`);
    }
  }

  /** Refuses a window that is not allowed. Asked before anything is stopped or made for it. */
  checkWindow(window: boolean): void {
    if (window && !this.#settings.window) {
      throw new Error("a window is refused: the Steam version of the game signs in to Steam when it opens one, and writes player-data.json and achievements to the Steam Cloud of whoever is signed in, whatever data folder it runs in. Without a window it does not use Steam. FACTORIO_OWN_WINDOW=allow in this server's settings allows it");
    }
  }

  async start(save: string, window: boolean): Promise<Record<string, unknown>> {
    this.checkWindow(window);
    await this.#mustBeFree();
    const file = this.#existing(save);
    this.prepare();
    const before = Date.now();
    const args = window
      ? ["--load-game", file, "--disable-audio", "--window-size", "1600x900", "--disable-migration-window"]
      : ["--start-server", file, "--server-settings", join(this.#settings.data, "server-settings.json"), "--bind", "127.0.0.1:0"];
    const pid = this.#launch(args, window, save);
    let ping: unknown;
    let character: unknown;
    try {
      ping = await this.#answers(pid);
      character = await this.#link.request("own_character");
    } catch (error) {
      await end(pid);
      rmSync(this.#startedFile, { force: true });
      throw error;
    }
    return { state: "running", pid, save, window, seconds: (Date.now() - before) / 1000, game: ping, character };
  }

  #launch(args: string[], window: boolean, save: string): number {
    // A log of an earlier start would be read as this one's.
    rmSync(join(this.#settings.data, "factorio-current.log"), { force: true });
    const output = openSync(this.#outputFile, "w");
    const started_at = new Date().toISOString();
    const game = spawn(this.#exe, ["--config", this.#configFile, ...args, "--enable-lua-udp", String(this.#settings.port)], {
      detached: true, windowsHide: !window, stdio: ["ignore", output, output],
      env: window ? { ...process.env, SteamAppId: STEAM_APP_ID, SteamGameId: STEAM_APP_ID } : process.env,
    });
    closeSync(output);
    if (game.pid === undefined) {
      throw new Error(`the game could not be started: ${this.#exe}`);
    }
    game.unref();
    // It takes all the processor it can get: whatever a person does on this computer goes first.
    setPriority(game.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    const started: Started = { pid: game.pid, save, window, started_at };
    writeFileSync(this.#startedFile, JSON.stringify(started, null, 2));
    return game.pid;
  }

  /** Waits for the first answer, and stops waiting as soon as the process is gone or its log ends in an error. */
  async #answers(pid: number): Promise<unknown> {
    const until = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < until) {
      try {
        return await this.#link.request("ping", {}, 700);
      } catch {
        const log = this.#lastLines(40);
        if (!isUp(pid) || log.some((line) => /^-+ Error -+$/.test(line.trim()))) {
          throw new Error(`the game did not start:\n${log.join("\n")}`);
        }
      }
    }
    throw new Error(`the game (pid ${pid}) did not answer within ${START_TIMEOUT_MS / 1000} s; its log ends:\n${this.#lastLines(15).join("\n")}`);
  }

  /** Stops the game these tools started, after saving it or saying that what is unsaved is thrown away. */
  async stop(unsaved: Unsaved): Promise<Record<string, unknown>> {
    const { ours, stranger } = await this.#look();
    if (ours === undefined) {
      if (stranger !== undefined) {
        throw new Error(`the game in this data folder (pid ${stranger.pid}) was not started by these tools; they will not stop it`);
      }
      const crashed = this.#started() !== undefined;
      rmSync(this.#startedFile, { force: true });
      return { state: "not running", note: crashed ? "it had stopped by itself (crashed or closed by someone)" : "it was not running" };
    }
    const saved = "save_as" in unsaved ? await this.save(unsaved.save_as) : undefined;
    await end(ours.pid);
    rmSync(this.#startedFile, { force: true });
    return { state: "not running", stopped: ours.pid, ...(saved ? { saved } : { discarded: true }) };
  }

  /** Makes a new map, starts it, gives it its character and saves it. */
  async create(game: NewGame, window: boolean): Promise<Record<string, unknown>> {
    this.checkWindow(window);
    await this.#mustBeFree();
    const file = this.#savePath(game.name);
    if (existsSync(file)) {
      throw new Error(`a save named ${game.name} exists already`);
    }
    this.prepare();
    const before = Date.now();
    const args = ["--config", this.#configFile, "--create", file];
    if (game.preset !== undefined) {
      args.push("--preset", game.preset);
    }
    if (game.map_gen_settings !== undefined) {
      const settings = join(this.#settings.data, "map-gen-settings.json");
      writeFileSync(settings, JSON.stringify(game.map_gen_settings));
      args.push("--map-gen-settings", settings);
    }
    if (game.seed !== undefined) {
      args.push("--map-gen-seed", String(game.seed));
    }
    const { code, output } = await runToEnd(this.#exe, args);
    if (code !== 0 || !existsSync(file)) {
      rmSync(file, { force: true });
      throw new Error(`the game did not make the map (exit ${code}):\n${output.split(/\r?\n/).filter((l) => / Error |doesn't exist/.test(l)).join("\n") || output.slice(-1500)}`);
    }
    const made = (Date.now() - before) / 1000;
    // The character begins without a window, where the game's opening scene and message have no one to wait for.
    const args2 = ["--start-server", file, "--server-settings", join(this.#settings.data, "server-settings.json"), "--bind", "127.0.0.1:0"];
    const pid = this.#launch(args2, false, game.name);
    try {
      await this.#answers(pid);
      if (game.map_settings !== undefined) {
        await this.#link.request("rules", { map_settings: game.map_settings });
      }
      await this.#link.request("own_character");
      const made = stamp(file);
      await this.#link.request("save", { name: game.name });
      await this.#whole(file, made);
    } catch (error) {
      await end(pid);
      rmSync(this.#startedFile, { force: true });
      rmSync(file, { force: true });
      throw error;
    }
    await end(pid);
    rmSync(this.#startedFile, { force: true });
    const started = await this.start(game.name, window);
    const situation = (await this.#link.request("situation")) as { seed: number };
    return { ...started, seed: situation.seed, seconds_to_make: made, seconds: (Date.now() - before) / 1000 };
  }

  /** Brings the repo's Live Link into the running game, if it differs from the one the game has. */
  async reloadMod(): Promise<string> {
    const { ours, started } = await this.#look();
    if (ours === undefined) {
      return "the game is not running: it starts with the files as they stand";
    }
    const inGame = join(this.#settings.data, "mods", "live-link");
    const changed = readdirSync(MOD).filter((f) => !existsSync(join(inGame, f)) || !readFileSync(join(MOD, f)).equals(readFileSync(join(inGame, f))));
    if (changed.length === 0) {
      return "unchanged";
    }
    if (!started!.window) {
      return `${changed.join(", ")} changed: a game without a window takes them in with restart_game`;
    }
    cpSync(MOD, inGame, { recursive: true });
    await this.#link.request("reload_mods");
    await this.#answers(ours.pid);
    return `${changed.join(", ")} reloaded in the running game`;
  }

  // Editing a save ----------------------------------------------------------------------------

  /** What a save's zip holds: which parts are plain text, and the text of one of them. */
  readSave(name: string, part?: string): Record<string, unknown> {
    const entries = readZip(readFileSync(this.#existing(name)));
    const inside = (path: string) => path.slice(path.indexOf("/") + 1);
    if (part === undefined) {
      return { save: name, parts: entries.filter((e) => !inside(e.name).startsWith("locale/")).map((e) => ({ part: inside(e.name), bytes: e.data.length, plain: isPlain(e.name) })), locale_files: entries.filter((e) => inside(e.name).startsWith("locale/")).length };
    }
    const entry = entries.find((e) => inside(e.name) === part);
    if (entry === undefined) {
      throw new Error(`${name} has no part ${part}`);
    }
    if (!isPlain(entry.name)) {
      throw new Error(`${part} is binary`);
    }
    return { save: name, part, text: entry.data.toString("utf8") };
  }

  /**
   * Writes a changed copy of a save. parts replaces plain files in the zip itself; code is run by the game, in a copy
   * of its own without a window, which then saves. Either way the game loads the result before it is kept, and a save
   * with a fair run on is refused.
   */
  async edit(name: string, as: string, change: { parts?: Record<string, string>; code?: string }): Promise<Record<string, unknown>> {
    const source = this.#existing(name);
    const target = this.#savePath(as);
    if (existsSync(target)) {
      throw new Error(`a save named ${as} exists already: an edit is written as a new save`);
    }
    const before = Date.now();
    this.prepareNew();
    const bench = mkdtempSync(join(this.#settings.data, "edit-"));
    // Its port is any free one, read from its log, and reached by a link of its own.
    const unused = new Link(0);
    const copy = new OwnGame({ install: this.#settings.install, data: bench, port: 0, window: false }, unused);
    unused.close();
    copy.prepare();
    cpSync(join(this.#settings.data, "mods", "live-link"), join(bench, "mods", "live-link"), { recursive: true });
    let entries = readZip(readFileSync(source)).map((e) => ({ name: `${as}/${e.name.slice(e.name.indexOf("/") + 1)}`, data: e.data }));
    for (const [part, text] of Object.entries(change.parts ?? {})) {
      if (!entries.some((e) => e.name === `${as}/${part}`)) {
        throw new Error(`${name} has no part ${part}`);
      }
      if (!isPlain(part)) {
        throw new Error(`${part} is binary: change the map with code, which the game runs`);
      }
      entries = entries.map((e) => (e.name === `${as}/${part}` ? { ...e, data: Buffer.from(text, "utf8") } : e));
    }
    const file = join(bench, "saves", `${as}.zip`);
    writeFileSync(file, writeZip(entries));
    const pid = copy.#launch(["--start-server", file, "--server-settings", join(bench, "server-settings.json"), "--bind", "127.0.0.1:0"], false, as);
    let link: Link | undefined;
    try {
      link = new Link(await copy.#portFromLog(pid));
      const ping = (await link.request("ping")) as { fair_run?: string };
      if (ping.fair_run !== undefined) {
        throw new Error(`${name} has the fair run ${ping.fair_run} on: end the run first, which its record will show`);
      }
      let result: unknown;
      if (change.code !== undefined) {
        result = await link.request("lua", { code: change.code }, 60_000);
        const unedited = stamp(file);
        await link.request("save", { name: as });
        await copy.#whole(file, unedited);
      }
      copyFileSync(file, target);
      return { save: as, from: name, seconds: (Date.now() - before) / 1000, ...(change.code !== undefined ? { result } : {}) };
    } finally {
      link?.close();
      await end(pid);
      rmSync(bench, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }

  async #portFromLog(pid: number): Promise<number> {
    const until = Date.now() + 60_000;
    while (Date.now() < until) {
      const log = existsSync(this.#outputFile) ? readFileSync(this.#outputFile, "utf8") : "";
      const port = Number(/Lua UDP socket listening on port (\d+)/.exec(log)?.[1]);
      if (port > 0 && /to\(InGame\)/.test(log)) {
        return port;
      }
      if (!isUp(pid)) {
        throw new Error(`the game does not load the changed save:\n${log.split(/\r?\n/).slice(-25).join("\n")}`);
      }
      await sleep(100);
    }
    throw new Error("the game did not load the changed save within 60 s");
  }
}

/** When a file was last written, to tell a new writing from the old. */
function stamp(file: string): number | undefined {
  return existsSync(file) ? statSync(file).mtimeMs : undefined;
}

/** Whether nothing on this computer listens on a UDP port. */
function isFree(port: number): Promise<boolean> {
  return new Promise((done, failed) => {
    const socket = createSocket("udp4");
    socket.once("error", (error: NodeJS.ErrnoException) => (error.code === "EADDRINUSE" ? done(false) : failed(error)));
    socket.bind(port, "127.0.0.1", () => socket.close(() => done(true)));
  });
}

function isPlain(path: string): boolean {
  return /\.(lua|json|cfg|txt)$/.test(basename(path));
}

function opens(file: string): boolean {
  try {
    readZip(readFileSync(file));
    return true;
  } catch {
    // Still being written: its end is not there yet, or the game holds it.
    return false;
  }
}

function isUp(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Ends a process started here moments ago, by the id its start answered. */
async function end(pid: number): Promise<void> {
  if (isUp(pid)) {
    process.kill(pid);
  }
  const until = Date.now() + 20_000;
  while (isUp(pid)) {
    if (Date.now() > until) {
      throw new Error(`the game (pid ${pid}) is still there 20 s after it was stopped`);
    }
    await sleep(50);
  }
}

function runToEnd(exe: string, args: string[]): Promise<{ code: number | null; output: string }> {
  return new Promise((done, failed) => {
    const child = spawn(exe, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.on("error", failed);
    child.on("exit", (code) => done({ code, output }));
  });
}
