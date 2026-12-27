# The Factorio MCP server

Plays, reads and changes a Factorio game through the Live Link mod (`../mods/live-link`). The
game opens a Lua UDP socket on this computer when started with `--enable-lua-udp <port>`; the mod
answers requests on it. A game that is paused, or at its menu, answers nothing until it runs.

One server serves one game, of one of two kinds:
- **A game a person starts.** The server connects to it and never starts or stops it.
- **The AI's own game.** The server starts, stops, saves and loads it, in a data folder of its own that
  shares nothing with a person's game: other saves, other mods, other settings, another port. It
  stops only the process it started, known by its id, its start time and its data folder. It asks nothing of
  a game it did not start: its port must be free when it starts one, and no request goes out while none is up.

## Settings
The server stops at start, naming the one missing.

| Variable | What it is |
|---|---|
| `FACTORIO_LIVE_PORT` | The port after `--enable-lua-udp` in the game's launch options |
| `FACTORIO_SCRIPT_OUTPUT` | A person's game: the `script-output` folder, where screenshots are written |
| `FACTORIO_INSTALL` | The game's install folder, which holds `doc-html/runtime-api.json` |
| `FACTORIO_LIBRARY` | The library folder (`../library`): standard builds, the opening book, the records of play |
| `FACTORIO_MODS` | A person's game: the mods folder, which holds Live Link; data-stage changes are written into it |
| `FACTORIO_OWN_DATA` | The AI's own game: its data folder, in place of the two above. Made on first use; refused inside `%APPDATA%\Factorio` |

They live in `.env` (not in git; `.env.example` lists them). Registered with Claude Code as:

```
claude mcp add --scope user factorio-live -- node --env-file=C:/dev/games/factorio/mcp/.env C:/dev/games/factorio/mcp/src/server.ts
```

A server for the AI's own game is a second registration of the same files, named `factorio-ai`, with its own settings file
(`.env.own`, not in git) and its own port:

```
claude mcp add --scope user factorio-ai -- node --env-file=C:/dev/games/factorio/mcp/.env.own C:/dev/games/factorio/mcp/src/server.ts
```

## The AI's own game
- `game_status` tells apart: running, not answering (loading, paused, stuck), crashed, ended by its watch, not running, and
  taken by a game these tools did not start, which they never stop.
- `new_game` (seed, preset, map settings, difficulty), `start_game`, `load_game`, `save_game`, `saves`,
  `stop_game`, `restart_game`, `copy_save`. Stopping and loading ask what becomes of the unsaved game.
- Measured on this PC without a window, small maps: a new game 4 s, a start or a load 1 to 2 s, a save under
  0.3 s, a stop under 1 s.
- **Its character.** Without a window no player is connected, so the game has no character to drive. The mod makes one
  and keeps it: freeplay's start in a new game, an offline player's belongings in a loaded one, a respawn
  10 seconds after dying. It does for that character what the game does only for a player: draws its map,
  counts its hand crafts as produced, and repairs, throws and eats at a player's rate.
- **Speed.** `speed` sets it, 0.01 to 1000 times normal; the answer has the speed reached. The limit is this
  computer's processor: every tick is still worked out, so the larger the factory, the lower the limit. On a map
  23 minutes old it reached 113 times normal. `wait` runs fast until something has come about. `idle_after` slows
  the game while nobody asks anything. Pausing cuts the link, so the tools never pause.
- **A window** is where pictures come from. It opens from a copy of the program that reaches neither Steam nor the web (next section).
  Without a window the game runs from the install folder, and does not use Steam.
- **Save files.** `read_save` and `edit_save`. A save is a zip. Its script, description and texts are plain, and
  are replaced in the file. The map (`level.dat*`, `script.dat`) is the game's own binary format, which differs by
  version and is not documented, so the game changes that itself: it loads a copy, runs the change, saves. An edit is always
  a new save, kept only if the game loads it.

## A window sends nothing out
The Steam version signs in to Steam when it opens a window, and writes `player-data.json` and achievements to the Steam Cloud of
whoever is signed in, whatever data folder it runs in. So a window opens from a copy of the program in the data folder
(`program/bin/x64/own-game.exe`), which reads the installed game's data and has its own saves and settings.

| What the game could send | How | What closes it |
|---|---|---|
| Achievements, Steam Cloud, friends | `steam_api64.dll` | The copy has a library of that name with no Steam in it (`no-steam.ts`), and starts without Steam's variables |
| Crash reports, sign-in, mods, updates | The game's one web client | Its proxy is a port of this computer where nobody listens; uploading crash logs is off |
| What is being played, to Discord's friends | Discord knows games by the program's name | The copy has another name. NVIDIA's app, which rewrites the player's `config.ini` when a `factorio.exe` starts, passes it over too |

- **Before a start** `closed.ts` writes all this, reads it back, and refuses the window when anything is open. The game's own log then has to say that it found
  no Steam and makes no sound, the player's own files, in `%APPDATA%\Factorio` and in Steam's cloud folder, have to be as they were, and the watch has to have looked at everything once and
  seen the window below all others.
- **The player goes first.** No window opens while a program with a window runs from a Steam library folder, whatever its name, nor when less than
  4 GB of memory would stay free.
- **A watch** (`guard.ps1`) runs beside the window. It ends the game at once when a game of the player's starts, when it reaches beyond this computer, when a library of
  Steam's is in it, or when less than 3 GB of memory is free. What was not saved is lost. When the watch ends, Windows ends the game.
  It keeps the window below all others and the game below normal priority, and lets it start no other program. `watched.json` in the
  data folder has the most memory the last one took.
- **A new version of the game** opens no window until its program is known: `closed.ts` has the SHA-256 of those that are. To add one, look at three things:
  the program imports only Windows' own libraries and `steam_api64.dll`, and from that no function `no-steam.ts` lacks; `--sync-mods` on a save with a mod
  that is missing logs `Setting CURL proxy` and reaches the proxy (the last test in `window.test.ts` does this without a window); and the log of the first window says
  `Steam API could not be initialized`.

## A fair run
`run` starts one with a name. While `fair` is on, everything a player could not do is refused: `lua`, `set`, any `call`
that is not a reading method, instant builds, data-stage changes, acting through another character, and editing
its save. Reading is held to the map: `find`, `get`, `call`, `terrain`, `sources`, `fit_build`, `route` and `fight` answer for ground that is charted, and
for the nests and worms of others as they were when the character, a building or a radar last saw them (`seen_tick`), not for what settled since under
the fog (`mods/live-link/sight.lua`). A handle to something the map no longer shows is refused, and so is a picture of ground nobody looks at. One thing knows more than
the map: `walk_to` asks the game's pathfinder, which goes round water and cliffs that are not charted yet. The run lives in the save, so it holds after a restart. Its record has what was refused,
the deaths, what was done beyond a player before it began, and whether mods, the files of Live Link or prototypes changed under it;
its start, loads and end are lines in the library's records. Outside a run nothing is refused.

## Tools
`reload` starts the tools again from their files, so new and changed ones reach a running session: `server.ts`
holds the session and runs `tools.ts` in a process of its own. Files that do not start leave the running
tools in place. The mod's own files come in with `restart_game`.

- Anything: `lua` (run Lua in the game), `get`, `set`, `call` (by path from a global or a
  handle), `release`, `api` (the game's own API reference).
- Events: `watch`, `unwatch`, `events`.
- Seeing: `screenshot` (needs a game with a window).
- Knowing where it stands: `state` (character, inventory, research, time), `find` (what is near, ore added up),
  `inspect` (one entity: recipe, contents, power, what an inserter joins), `survey` (everything of yours that stands, in
  short), `terrain` (an area drawn as characters, with its ore added up).
- Acting as the player: `walk_to`, `mine`, `gather` (from nature, until the count), `craft`, `build`, `put`, `take`,
  `pick_up`, `configure` (recipe, filters, limits, requests), `rotate`, `research`, `launch_rocket`, `wait`, `task`,
  `cancel`. Reach, costs and recipes are the game's.
- Building along a way: `lay` (a belt, pipe or line of poles, under what is in the way), `build_inserter`
  (between two things), `blueprint` (read, copy, place as ghosts), `build_ghosts`.
- Its body: `equip`, `fight`, `use_item` (grenades, capsules, fish), `repair`, `drive`.
- Standard builds: `builds` (the library), `fit_build` (where one fits: drills wholly on their ore, a pump
  on water; any of four turns), `place_build` (as the player from the inventory, at once at no cost, or as
  ghosts; each placement is recorded), `build_status` (each entity's status and the rate made; can be
  recorded as the build's outcome), `save_build` (a new build read from an area of the map or a blueprint
  string).
- The opening book: `book` (openings ranked by their recorded runs; the next step in this game).
- The data stage: `data_stage` (changes to prototypes, kept in the game's copy of Live Link as
  `changes.json` and `changes.lua`, applied by its `data-final-fixes.lua` when the game starts; the
  running game reports the ones in force).

## The library
`../library` holds what the builds and the book are made of, as files:
- `builds/<name>.json`: a standard build. Its entities are written facing as they stand at anchor 0,0;
  `params` are filled in where a value is `"$name"`; `repeat` lays the entities out again `count` times;
  `site` names the point (`entity` + `at`) that must be on a `resource` or a tile of a `tile_layer`.
- `openings.json`: the opening book, each opening a list of steps (a build with its parameters, or a
  research).
- `records.jsonl`: written by play. A line per build placed (the game's own name, the map's seed, the tick, what was placed and
  where, and the opening step it was), per outcome judged, and per research step seen done.

## Playing a run by script
`play/` holds scripts that play a map nobody has seen, with the same requests the tools send. Each needs `PLAY_SETTINGS`: the name of a
settings file like `.env`, with a port and a data folder of its own.
- `start.ts <name> [seed]` makes a game on a seed drawn at random, with the game's default settings, and begins a fair run on it. A seed is given only for practice.
  Seeds that differ in the last bit only (102 and 103) make nearly the same map.
- `play.ts <real seconds> [last stage]` plays from bare hands to the launch, and goes on where the game stands when started again. It also needs
  `PLAY_SAFE`: an existing folder that gets a copy of every save and of the site. One at a time: two would pull one character two ways.
- The site: `site.ts` works out where everything stands from what is charted when the game begins: which fields of ore, where the coal belt with its boilers runs, blocks
  (`layout.ts`, `oil.ts`) on free land between them, pipes and poles over the ground (`lines.ts`), and guns wherever land leads up to it. It is kept as
  `site-<game>.json` in the data folder. The order of building is in `stages.ts`.
- What the starting ground does not show is looked for: `scout.ts` walks round the factory once machines run, and the map is read again every quarter of an hour
  as radars add to it. Wells join the plan when a field of oil is on the map, and from 3h on the next iron does, as an outpost on a line of poles (`outpost.ts`),
  dug from 7h on when plates run low.
- On each round `play.ts` fills turrets and fires, builds the first stage that is not standing whole, researches what the next stages
  need, clears nests that stand or settle too near, and launches the rocket once it is ready.
- `pictures.ts <folder of saves> <list> <folder to write to>` takes pictures of a game played without a window, from copies of its saves.
  `rocket-3-pictures.json` lists those of the third run.
- `tool.ts <tool> '<json>'` calls one tool of the server. `nests.ts` lists nests, `near.ts` enemies, `look.ts` buildings;
  `goto.ts`, `place.ts` and `remove.ts` do one thing by hand.

## Checks
`npm run check` type-checks and runs the tests, each file with a game and a data folder of its own, four at a
time. Some play the AI's own game: new games, saves, a fair run, a player's actions up to a launch. The others host a copy of a save in a headless game
with this repo's mod and give the server a fresh copy of the library there. They
need:

| Variable | What it is |
|---|---|
| `FACTORIO_INSTALL` | As above |
| `FACTORIO_TEST_DATA` | A folder for the test games' data folders (under `out/`) |
| `FACTORIO_TEST_SAVE` | A copy of a save to host (under `out/`) |

No test opens the game in a window. `window.test.ts` starts a small program in its place (`test/stand-in/`), whose window lies outside the
screen, and runs the closed-off copy of the game without a window. So pictures drawn by the game, and the player's own character in a window, are
not covered by them.
