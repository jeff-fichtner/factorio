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

## Checks
`npm run check` type-checks and runs the tests. The tests host a copy of a save in a headless game
with this repo's mod, in its own data folder, and need:

| Variable | What it is |
|---|---|
| `FACTORIO_INSTALL` | As above |
| `FACTORIO_TEST_DATA` | A folder the test game uses as its data folder (under `out/`) |
| `FACTORIO_TEST_SAVE` | A copy of a save to host (under `out/`) |

A hosted game cannot render, and its offline player has no character, so screenshots and the
player's own character are checked in a windowed game: `out/window-probe.ts` (not in git) starts
one on a copy of a save in its own data folder and drives it through this server. Steam restarts a
windowed game started outside it, dropping its arguments, unless `SteamAppId=427520` is set.
