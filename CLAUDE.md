# Factorio

The folder layout is in [README.md](README.md). The direction is in
[plans/2026-12-live-mod.md](plans/2026-12-live-mod.md): a live mod and an MCP server that reach
everything a mod can do in the running game, later narrowed to what Jeff wants exposed.

## Where the game lives on this machine
- Install: `C:\Program Files (x86)\Steam\steamapps\common\Factorio` (Steam). The version is in
  `data\base\info.json`. The modding API reference ships with the game in `doc-html\`.
- User data: `%APPDATA%\Factorio\`: saves in `saves\` (zip files), mods in `mods\` with
  `mod-list.json`, the game's log in `factorio-current.log`.

These paths differ per machine. Code takes them from configuration and fails loudly when
one is missing or wrong; it never guesses a default.

## Working rules
- Saves are Jeff's. Read copies in `out/`. Nothing writes to the save folder, and no mod is
  installed into the game or enabled in `mod-list.json`, without Jeff's yes.
- Steam Cloud syncs the save folder, so a file put there travels to Jeff's other machines.
