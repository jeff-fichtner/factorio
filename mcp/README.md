# factorio-live MCP server

Reads and changes a running Factorio game through the Live Link mod (`../mods/live-link`). The
game opens a Lua UDP socket on this computer when started with `--enable-lua-udp <port>`; the mod
answers requests on it. A game that is paused, or at its menu, answers nothing until it runs.

## Settings
Every one is required; the server stops at start, naming the one missing.

| Variable | What it is |
|---|---|
| `FACTORIO_LIVE_PORT` | The port after `--enable-lua-udp` in the game's launch options |
| `FACTORIO_SCRIPT_OUTPUT` | The game's `script-output` folder, where screenshots are written |
| `FACTORIO_INSTALL` | The game's install folder, which holds `doc-html/runtime-api.json` |
| `FACTORIO_LIBRARY` | The library folder (`../library`): standard builds, the opening book, the records of play |
| `FACTORIO_MODS` | The game's mods folder, which holds Live Link; data-stage changes are written into it |

They live in `.env` (not in git; `.env.example` lists them). Registered with Claude Code as:

```
claude mcp add --scope user factorio-live -- node --env-file=C:/dev/games/factorio/mcp/.env C:/dev/games/factorio/mcp/src/server.ts
```

## Tools
- Anything: `lua` (run Lua in the game), `get`, `set`, `call` (by path from a global or a
  handle), `release`, `api` (the game's own API reference).
- Events: `watch`, `unwatch`, `events`.
- Seeing: `screenshot` (needs a game with a window).
- Acting as the player: `walk_to`, `mine`, `craft`, `build`, `task`, `cancel`.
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
- `records.jsonl`: written by play. A line per build placed (the map's seed, the tick, what was placed and
  where, and the opening step it was), per outcome judged, and per research step seen done.

## Checks
`npm run check` type-checks and runs the tests. The tests host a copy of a save in a headless game
with this repo's mod, in its own data folder, and give the server a fresh copy of the library there. They
need:

| Variable | What it is |
|---|---|
| `FACTORIO_INSTALL` | As above |
| `FACTORIO_TEST_DATA` | A folder the test game uses as its data folder (under `out/`) |
| `FACTORIO_TEST_SAVE` | A copy of a save to host (under `out/`) |

A hosted game cannot render, and its offline player has no character, so screenshots and the
player's own character are checked in a windowed game: `out/window-probe.ts` (not in git) starts
one on a copy of a save in its own data folder and drives it through this server. Steam restarts a
windowed game started outside it, dropping its arguments, unless `SteamAppId=427520` is set.
`out/window-step5.ts` does the same for the standard builds: one built as the player by the save's own
character, steam power placed, their status and pictures.
