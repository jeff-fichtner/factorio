import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createSocket } from "node:dgram";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { closedProgram, closeOff, mustBeClosed, OWN_PROGRAM } from "../src/closed.ts";
import { takePictures } from "../play/pictures.ts";
import { GUARD_SCRIPT, startGuard } from "../src/guard.ts";
import { Link } from "../src/link.ts";
import { OwnGame, type StandIn } from "../src/own-game.ts";
import { tool } from "./game.ts";
import { buildStandIn } from "./stand-in/stand-in.ts";

/**
 * A small program stands in for the game here, so no window anybody sees opens. The folder that counts as a Steam
 * library is one of the test's own: a game somebody plays meanwhile changes nothing.
 */
let folder: string;
let install: string;
let data: string;
let program: string;
let sum: string;
const LIBRARY = "\\made-up-library\\common";

before(async () => {
  // With an accent and a space, as a path may have.
  folder = mkdtempSync(join(tmpdir(), "own windów-"));
  install = join(folder, "install");
  data = join(folder, "data");
  program = join(install, "bin", "x64", "factorio.exe");
  for (const made of [join(install, "bin", "x64"), join(install, "doc-html"), join(folder, "library", "builds"), join(data, "saves")]) {
    mkdirSync(made, { recursive: true });
  }
  writeFileSync(join(install, "doc-html", "runtime-api.json"), JSON.stringify({ classes: [], events: [], concepts: [], defines: [], global_objects: [], global_functions: [] }));
  writeFileSync(join(data, "saves", "a.zip"), "");
  sum = await buildStandIn(program);
});

after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }));

const freePort = () => new Promise<number>((done) => {
  const socket = createSocket("udp4").bind(0, "127.0.0.1", () => {
    const { port } = socket.address();
    socket.close(() => done(port));
  });
});

async function until(what: () => Promise<boolean> | boolean, seconds = 20): Promise<void> {
  const end = Date.now() + seconds * 1000;
  while (!(await what())) {
    assert.ok(Date.now() < end, `not within ${seconds} s`);
    await sleep(100);
  }
}

/** A link nobody asks anything, closed at once. */
class Unasked extends Link {
  constructor() {
    super(1);
    this.close();
  }
}

describe("a window through the tools", () => {
  it("is refused by each of them for a program nobody has looked at, and nothing is made for it", async () => {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [resolve(import.meta.dirname, "..", "src", "server.ts")],
      env: { ...process.env, FACTORIO_LIVE_PORT: String(await freePort()), FACTORIO_INSTALL: install, FACTORIO_LIBRARY: join(folder, "library"), FACTORIO_OWN_DATA: data } as Record<string, string>,
    }));
    try {
      for (const [name, args] of [
        ["new_game", { name: "b" }],
        ["start_game", { save: "a" }],
        ["load_game", { save: "a", discard: true }],
        ["restart_game", { save_as: "a" }],
      ] as const) {
        await assert.rejects(tool(client, name, { ...args, window: true }), /a window is refused: the game's program is not one of those looked at/, name);
      }
      assert.equal(existsSync(join(data, "program")), false);
      assert.equal(existsSync(join(data, "saves", "b.zip")), false);
    } finally {
      await client.close();
    }
  });
});

describe("the copy of the program", () => {
  const config = () => join(data, "config", "config.ini");
  const prepared = () => {
    new OwnGame({ install, data, port: 1 }, new Unasked()).prepare();
    return closeOff(install, data);
  };
  it("is closed off as it is made", () => {
    process.env["SteamAppId"] = "427520";
    process.env["NO_PROXY"] = "*";
    try {
      const environment = prepared();
      mustBeClosed(install, data, config(), environment);
      assert.equal(environment["SteamAppId"], undefined);
      assert.equal(environment["NO_PROXY"], undefined);
    } finally {
      delete process.env["SteamAppId"];
      delete process.env["NO_PROXY"];
    }
  });

  for (const [what, open, says] of [
    ["Steam's own library", (x64: string) => writeFileSync(join(x64, "steam_api64.dll"), "another"), /steam_api64.dll beside the program is not the one without Steam/],
    ["another library", (x64: string) => writeFileSync(join(x64, "dxgi.dll"), ""), /dxgi.dll lies beside the program/],
    ["another program", (x64: string) => appendFileSync(join(x64, OWN_PROGRAM), "x"), /the copy of the program is not the installed one/],
    ["crash uploads on", () => writeFileSync(config(), readFileSync(config(), "utf8").replace("enable-crash-log-uploading=false", "enable-crash-log-uploading=true")), /enable-crash-log-uploading=true and not false/],
    ["no proxy", () => writeFileSync(config(), readFileSync(config(), "utf8").replace("proxy=", "; proxy=")), /proxy=nothing and not 127.0.0.1:9/],
    ["a setting said twice", () => appendFileSync(config(), "[other]\nproxy=\n"), /proxy=127.0.0.1:9 and  and not/],
    ["a setting in another section", () => writeFileSync(config(), readFileSync(config(), "utf8").replace("[other]", "[othere]")), /proxy=nothing/],
  ] as const) {
    it(`is not closed with ${what}`, () => {
      const environment = prepared();
      open(join(closedProgram(data), ".."));
      assert.throws(() => mustBeClosed(install, data, config(), environment), says);
    });
  }

  it("is not closed with a variable of Steam's or a way round the proxy", () => {
    assert.throws(() => mustBeClosed(install, data, config(), { ...prepared(), SteamGameId: "1", no_proxy: "*" }), /the variable SteamGameId is set; the variable no_proxy is set/);
  });

  it("is made anew when the installed program changes", () => {
    prepared();
    const old = readFileSync(program);
    appendFileSync(program, "a new version");
    try {
      mustBeClosed(install, data, config(), prepared());
    } finally {
      writeFileSync(program, old);
    }
  });
});

describe("a game in a window", () => {
  let link: Link;
  let game: OwnGame;
  const others: ChildProcess[] = [];

  /** The own game with a stand-in, which does one thing wrong when told to. */
  const open = async (does?: string, needsMb = 0, guard?: string): Promise<OwnGame> => {
    const port = await freePort();
    link = new Link(port);
    const standIn: StandIn = { sum, library: LIBRARY, needsMb, guard };
    game = new OwnGame({ install, data, port, standIn }, link);
    if (does === undefined) {
      delete process.env["STAND_IN_DOES"];
    } else {
      process.env["STAND_IN_DOES"] = does;
    }
    return game;
  };
  /** Starts a game of the player's: the same program, from the folder that counts as a Steam library. */
  const play = (): void => {
    const theirs = join(folder, LIBRARY, "A Game", "their game.exe");
    mkdirSync(join(theirs, ".."), { recursive: true });
    copyFileSync(program, theirs);
    others.push(spawn(theirs, [], { stdio: "ignore" }));
  };
  const guard = () => JSON.parse(readFileSync(join(data, "guard.json"), "utf8")) as { pid: number; game: number };

  afterEach(async () => {
    others.splice(0).forEach((p) => p.kill());
    delete process.env["STAND_IN_DOES"];
    if (game !== undefined) {
      await game.stop({ discard: true });
      link.close();
    }
  });

  it("runs closed off, muted, below all other windows and below normal priority, and can start no other program", async () => {
    process.env["SteamAppId"] = "427520";
    try {
      const started = await (await open()).start("a", true);
      assert.equal(started.state, "running");
      assert.equal(started.window, true);
    } finally {
      delete process.env["SteamAppId"];
    }
    const about = (await link.request("about")) as { windows_below: string; arguments: string; variables: Record<string, string>; priority: string; another_program: string };
    assert.match(about.arguments, /--config\n.*config\.ini\n--load-game\n.*a\.zip\n--disable-audio\n/);
    assert.equal(about.variables["SteamAppId"], undefined);
    assert.equal(about.variables["SDL_WINDOW_ACTIVATE_WHEN_SHOWN"], "0");
    assert.equal(about.windows_below, "");
    assert.equal(about.priority, "BelowNormal");
    assert.equal(about.another_program, "refused");
    const stopped = await game.stop({ discard: true });
    assert.deepEqual(stopped.players_files_changed, []);
  });

  it("does not open while a game of the player's runs", async () => {
    play();
    await sleep(1_500);
    await assert.rejects((await open()).start("a", true), /a window is refused: a game of the player's runs \(their game, pid \d+\), and it goes first; try again when it is closed/);
  });

  it("does not open when less than 4 GB of memory would stay free", async () => {
    await assert.rejects((await open(undefined, 1_000_000)).start("a", true), /a window is refused: \d+ MB of memory is free, the game takes up to 1000000 MB, and 4000 MB has to stay free/);
  });

  it("goes on when the one to come after it would find too little memory", async () => {
    const own = await open();
    await own.start("a", true);
    const greedy = new OwnGame({ install, data, port: 1, standIn: { sum, library: LIBRARY, needsMb: 1_000_000 } }, new Unasked());
    await assert.rejects(greedy.mayOpen(true), /a window is refused: \d+ MB of memory is free/);
    assert.equal(own.isUp(), true);
  });

  it("closes when the player starts a game while its window hangs", async () => {
    await (await open("hang")).start("a", true);
    await sleep(8_000);
    assert.equal(game.isUp(), true);
    play();
    await until(() => !game.isUp(), 10);
    assert.match(String((await game.status()).note), /a game of the player's runs/);
  });

  it("is stopped as it starts when the watch cannot look", async () => {
    const blind = join(folder, "blind.ps1");
    writeFileSync(blind, readFileSync(GUARD_SCRIPT, "utf8").replace("netstat.exe -ano", "no-such-program.exe"));
    await assert.rejects((await open(undefined, 0, blind)).start("a", true), /the game was ended as it started: the watch over it failed/);
    assert.equal(game.isUp(), false);
  });

  it("closes when the player starts a game, and says so", async () => {
    await (await open()).start("a", true);
    play();
    await until(() => !game.isUp());
    const status = await game.status();
    assert.equal(status.state, "ended by its watch");
    assert.match(String(status.note), /a game of the player's runs \(their game, pid \d+\)/);
    await assert.rejects(link.request("ping"), /it was ended because a game of the player's runs/);
  });

  it("ends when its watch does", async () => {
    await (await open()).start("a", true);
    assert.equal(guard().game, (await game.status()).pid);
    process.kill(guard().pid);
    await until(() => !game.isUp(), 5);
  });

  it("has its pictures taken, and the one that was to be refused counts as failed when it is drawn", async () => {
    const saves = join(folder, "their saves");
    const to = join(folder, "pictures");
    mkdirSync(saves, { recursive: true });
    writeFileSync(join(saves, "b.zip"), "");
    // The game's own save of that name is another one, and stays.
    writeFileSync(join(data, "saves", "b.zip"), "its own");
    const picture = { save: "b", x: 0, y: 0, across: 50 };
    const own = await open();
    assert.deepEqual(await takePictures(own, link, data, saves, [{ ...picture, name: "one" }, { ...picture, name: "hidden", refused: true }], to), { failed: 1 });
    assert.deepEqual([...readFileSync(join(to, "one.jpg")).subarray(0, 2)], [0xff, 0xd8]);
    assert.deepEqual(readdirSync(join(data, "saves")).sort(), ["a.zip", "b.zip"]);
    assert.equal(readFileSync(join(data, "saves", "b.zip"), "utf8"), "its own");
    assert.equal(own.isUp(), false);
  });

  it("is stopped when its log does not say that it found no Steam", async () => {
    await assert.rejects((await open("steam")).start("a", true), /its log does not say that it runs without Steam/);
    assert.equal(game.isUp(), false);
  });

  it("is stopped when it changes its settings", async () => {
    await assert.rejects((await open("settings")).start("a", true), /it changed its settings as it started: .*proxy=nothing/);
    assert.equal(game.isUp(), false);
  });

  for (const [does, says] of [["reach", /it reached beyond this computer: TCP .*192\.0\.2\.1:9/], ["library", /a library of Steam's is in it: .*steam_api64\.dll/]] as const) {
    it(`is ended by its watch for: ${does}`, async () => {
      // A harmless library of Windows', under the name of Steam's.
      const library = join(folder, "steam_api64.dll");
      copyFileSync(join(process.env["SystemRoot"]!, "System32", "version.dll"), library);
      process.env["STAND_IN_LIBRARY"] = library;
      // The watch may end it before the start is through or after.
      const why = await (await open(does)).start("a", true).then(async () => {
        await until(() => !game.isUp());
        return String((await game.status()).note);
      }, (error: Error) => error.message);
      assert.match(why, says);
    });
  }
});

describe("the game itself, without a window", () => {
  it("runs from the closed-off copy, sends its web requests to the proxy, and is let be by its watch", { timeout: 60_000 }, async () => {
    const real = process.env["FACTORIO_INSTALL"];
    assert.ok(real, "FACTORIO_INSTALL is not set");
    const own = join(folder, "real");
    const link = new Link(1);
    link.close();
    new OwnGame({ install: real, data: own, port: 1 }, link).prepare();
    const config = join(own, "config", "config.ini");
    const environment = closeOff(real, own);
    mustBeClosed(real, own, config, environment);
    const run = (...args: string[]) => execFileSync(closedProgram(own), ["--config", config, ...args], { env: environment, encoding: "utf8", windowsHide: true });
    const save = join(own, "saves", "made.zip");
    assert.doesNotMatch(run("--create", save), /Resetting config/);
    // Asked for the mods of a save that it does not have, it goes to the mod portal: through the proxy, where nobody is.
    writeFileSync(join(own, "mods", "mod-list.json"), JSON.stringify({ mods: [{ name: "base", enabled: true }] }));
    rmSync(join(own, "mods", "live-link"), { recursive: true });
    const said = run("--sync-mods", save);
    assert.match(said, /Setting CURL proxy: 127\.0\.0\.1:9/);
    assert.match(said, /Mod portal API call failed/);

    // Its watch lets it be: it hosts the map on this computer only, with no library of Steam's in it.
    startGuard(own, LIBRARY, 0);
    const says = (file: string) => (existsSync(join(own, file)) ? (JSON.parse(readFileSync(join(own, file), "utf8")) as { game: number }) : undefined);
    await until(() => says("guard.json") !== undefined);
    const hosted = spawn(closedProgram(own), ["--config", config, "--start-server", save, "--server-settings", join(own, "server-settings.json"), "--bind", "127.0.0.1:0", "--enable-lua-udp", "0"], { env: environment, stdio: "ignore", windowsHide: true });
    try {
      writeFileSync(join(own, "started.json"), JSON.stringify({ pid: hosted.pid }));
      await until(() => says("guard.json")?.game === hosted.pid);
      await until(() => /to\(InGame\)/.test(readFileSync(join(own, "factorio-current.log"), "utf8")));
      await sleep(4_000);
      assert.equal(existsSync(join(own, "stopped.json")), false);
      assert.equal(hosted.exitCode, null);
    } finally {
      hosted.kill();
    }
    await until(() => says("watched.json")?.game === hosted.pid);
  });
});
