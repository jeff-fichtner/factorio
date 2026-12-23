# A live mod: everything a mod can do in Factorio

Handed over on 2026-12-18 from the Satisfactory project (`../satisfactory`). Rewritten on
2026-12-21: the handover had read "kick off factorio in the same way we kicked off astroneer" as
"do the same task as Astroneer" (a guide). Jeff meant only the kickoff: a folder and a session. The
work itself follows Satisfactory.

## What Jeff asked for
"look at what satisfactory did. it's control everything in the game. and then we'll pull it back to
only expose parts of the game ... it's "do everything a mod could possibly do"" (2026-12-21).

## The Satisfactory reference
- `../satisfactory/mods/live-mod-checklist.md`: the live mod "should let an agent see and do
  anything a player can, and set every variable the game has. It has no opinions: what Claude may
  do in a given run is decided by how it is used, never by what the mod refuses."
- `../satisfactory/decisions.md`, "The shape of the AI's play" (2026-12-13): three layers. (1) The
  live mod reaches the whole game, every public part of it through a tool, called directly and
  reliably. (2) Clean standard builds made from those tools. (3) An opening book of builds that
  worked. The other rows there are the kind of rule that later narrows what the AI may do in a run.

## The goal
A mod in the game and a connection Claude Code uses (an MCP server), together reaching everything
a mod can: read anything, change anything, act as the player, and take pictures of the game. The
mod refuses nothing. What Claude may do in a run is decided by how it is used, and later narrowed
to the parts Jeff wants exposed.

Why Factorio makes this easier than Satisfactory: mods are the game's own Lua scripting, and the
whole runtime API ships with the game as `doc-html\runtime-api.json` (classes, methods,
attributes, events, defines; 2.1.25, API version 6). The reach can be generated from that file
rather than written tool by tool.

## Steps
1. The link into Jeff's own game: the mod (`mods/live-link`) and the MCP server (`mcp/`,
   registered with Claude Code as `factorio-live`). Done 2026-12-21: installed in the game's mods
   folder and enabled. The Steam launch option `--enable-lua-udp 34210` is set.
2. Read and change anything: `lua`, `get`, `set`, `call` with handles to game objects, events,
   and `api`, which searches `runtime-api.json`. Done 2026-12-21.
3. Pictures of the game: `screenshot`. Done 2026-12-21.
4. Player actions: `walk_to` (the game's pathfinder), `mine`, `craft`, `build` (from the
   inventory, or a ghost), research through `call`. Done 2026-12-21.
5. What Satisfactory's three layers add on top, and the data stage. Done 2026-12-21:
   - Standard builds (`library/builds`): `burner-coal-pair`, `burner-smelter` (ore, fuel, count) and
     `steam-power`. `fit_build` finds the nearest place one fits, `place_build` builds it as the player
     (walks into reach, uses the inventory, refuses up front if short), at once at no cost, or as ghosts,
     `build_status` reads how it is doing, and `save_build` adds one read from the map or a blueprint.
   - The opening book (`library/openings.json`, `library/records.jsonl`): every placement is recorded with
     the map's seed and the tick, outcomes when judged; `book` ranks openings by their finished runs and
     names the next step in this game. One opening, `burner-start`, from coal to the first research.
   - The data stage (`data_stage`): Lua run on `data.raw` when the game starts, kept in the game's copy
     of Live Link; the running game reports the changes in force, and a failing one stops the start
     with its name.

## Step 6: the AI runs the whole game (piece 1 of the playthrough)
Started 2026-12-23. The game starts itself on its own save, in its own data folder, and every control
a run to the rocket needs is a tool. The guide in the game and the playthrough itself come after.

### What a player does that the tools lacked
Named before building, by walking a run from the first ore to the launch:

| A run needs | Lacking | Built as |
|---|---|---|
| Know where it stands: character, inventory, power, what is near | only `lua` or many `get`s | `state`, `find`, `inspect` |
| Gather wood, stone, coal, ore by amount | `mine` takes one thing in reach | `gather`: nearest, walk, mine, until the count |
| Set a recipe on a machine | none | `configure` |
| Filters, chest limits, splitter priorities, logistic requests | none | `configure` |
| Put fuel, ingredients, modules, ammunition in; take products out | only at building time | `put`, `take` |
| Turn a building; pick it up again | none; `mine` | `rotate`, `mine` |
| Pick up what lies on the ground | none | `pick_up` |
| Belts and pipes along a route, under obstacles | one `build` per tile | `lay` |
| Poles from a power source to a machine | one `build` per pole | `lay` |
| An inserter between two things, facing the right way | working out tile and direction | `build_inserter` |
| Blueprints: read, place as ghosts, build the ghosts by hand | only `save_build` | `blueprint`, `build_ghosts` |
| Research: what can be researched, queue, cancel | `call` by name | `research` |
| Wear armour, hold guns, load them, fill an equipment grid | none | `equip` |
| Fight: shoot, throw grenades and capsules, eat fish | none | `fight`, `use_item` |
| Repair with repair packs | none | `repair` |
| Drive a car or tank; get in and out | none | `drive` |
| Come back after dying | none for a character without a player | the mod does it, as freeplay would |
| The rocket: silo state, parts, launch | `call` by name | `inspect`, `put`, `launch_rocket` |
| Let time pass, fast, and stop at a condition | none | `speed`, `wait` |

Left out, because a run to the rocket can do without them: trains (rails, schedules), circuit network
conditions, and commanding spidertrons. Outside a fair run `lua` and `call` still reach them.

### How each point turned out
Tested on 2.1.28 without a window, unless it says otherwise.

| Point | Result |
|---|---|
| Start, stop, restart | Built. Start 1 to 2 s. In a window: tried once, 11 s, then stopped for good (below). |
| Saves, new game, load, save | Built. A new game 4 s, a save under 0.3 s. |
| Its own character | Built without a window. In a window, tried once: the player took the character over, and it walked, gathered, crafted and went on after a save. |
| Fair play | Built, kept in the save. |
| Speed | Built. The processor limits it: 150 times normal on a new map, 113 on a copy of `default-5`; a window reached 99. |
| What a player does | The table above, built and tested in the game. |
| Editing a save | Both ways: plain parts in the file, the map by the game. |
| New tools in a running session | Built: `reload`. |

Not done: tests in a window beyond that one run (starting a new game in one, dying in one, bringing the mod in
with `reload`, changing between window and none).

![The fair run after 15 minutes: steam power, a lab and an assembler](images/2026-12-fair-run.jpg)

### A window writes to Steam Cloud
On 2026-12-23 at 01:10 the one windowed run changed Jeff's Steam Cloud, though it ran on its own data folder and was
killed, not closed. The game rewrote `player-data.json`, created `achievements-modded.dat`, and Steam
uploaded both (change 42). `achievements.dat` and `config.ini` kept their checksums, and Steam's log has the saves as
unmodified. Nothing was put back. A window is refused by default since. What was found by reading, not by trying:
- No setting of the game's keeps it off Steam. `enable-blueprint-storage-cloud-sync` and `enable-steam-networking`
  were both off in that run.
- Without a window the game does not start Steam's part at all, and the folder's checksums stayed the same around every
  such run.
- The version of the game from factorio.com has no Steam in it. Steam owners are said to get it by
  linking their account; not tried.

## Step 7: a whole fair game, to the rocket
Branch `factorio-rocket`. Played by `mcp/play/`, headless, in `out/run` (not in git), on port 34377. The run is called
"rocket", game id `d80d7141`, started 2026-12-23. It ends with the rocket or at 48 hours of game time (tick 10,368,000).

**Seed 1014**, default map settings and difficulty, biters on. Chosen before the run from previews of seeds 1000 to 1031, for
iron, copper, coal, stone and water within 80 tiles of the start.

### Where it stands: 28h06, not finished
- Save `rocket-15-handoff`, tick 6,076,110. The game is stopped.
- Standing: three boilers, 8 labs, 25 electric drills with their furnaces on iron, copper and coal, red science and magazine
  assemblers, 13 gun turrets (12 loaded). Ten of the drills were without power.
  Damage and fire rate at level 2, heavy armour, military 2 and green science are researched. Green science is still made by hand: its machines are planned (stage "green"), not built.
- The character had just died near (23, 54). Its bag, with the submachine gun and the armour, lies there. Bags last about 15
  minutes of the game.
- Evolution 0.35, 69 deaths. About 12 small spitters and biters stand in and east of the iron field.
- Far from the rocket: no oil, no blue science. Reaching it in the 20 hours left is unlikely.

### What is next
1. Bring the game up, fetch the bag at once (`corpses.ts` or `loot.ts`), equip, refill the turrets (`go.sh`).
2. Clear the nest at (122, 50), the source of most attacks, then (-93, 21) and (-55, -85), with `creep.ts`: ten turrets, 150
   magazines and more. Piercing rounds can be made now (military 2) and nothing uses them yet.
3. Stage "green", then iron west, more labs. Then the oil at (80, 234).
4. `main.ts` asks for techs that wait on a trigger (oil processing needs a pumpjack at work) on every tour: leave them out.

### What was learned
- **Quiet first.** With one boiler, four labs, five burner drills and science made by hand, nothing attacked from 17h03 to 22h36.
  Damage 1 and 2 and fire rate 1 came in that time. It should have been the opening.
- Medium biters take 4 off every bullet. A basic one does about 1; with damage 2 in a turret, about 4.
- A turret without magazines is lost, and what it guarded with it. Nothing is built while one is empty.
- Nests that grow near the base are cleared by carrying turrets forward. It costs about 100 magazines a nest.
- One life can lead biters away from the place of return, so that the next can run for the bag.
- Ore dug by hand from the edge of a patch leaves places where a drill cannot stand.

### Timeline
| Game time | What |
|---|---|
| 0h28 | First burner drills and furnaces |
| 0h48 | Steam power, a lab, automation researched |
| 1h00 | First attack, no turrets: base lost |
| 2h02 to 5h06 | Five nests cleared with turrets |
| 5h40 | 39 smelters, 4 boilers, 32 turrets |
| 5h46 | All of it razed: most turrets had no ammunition |
| 6h28 to 10h00 | Lost: a script waited on after the character died |
| 11h00 to 13h26 | Nests cleared at (72, -23), (-112, -58), (16, 42) on the iron field, most of (-153, 85) |
| 14h16 to 15h46 | Lost: the loop waited for one copper plate, its fires out of coal |
| 16h08 to 16h51 | Base rebuilt with guards, 4 labs; razed by 16h58 by medium biters |
| 17h03 to 22h36 | Quiet stage: damage 2, fire rate 1, steel, heavy armour, green science, military 2 |
| 24h33 | Base stands under 16 loaded turrets |
| 25h23 | 36 loaded turrets, 8 labs, red science by machine |
| 22h55 to 26h00 | No copper: a wrong check in the script left out every new drill |
| 26h12 | Attack takes half the turrets, short of magazines through a fault in the script |
| 28h06 | Handed over |

### Loads
One, at tick 7,914 (2 minutes in), to bring new reading tools of the mod into the game. None to undo a loss. Starting again from
`rocket-15-handoff` will be the second. The tools write each to `library/records.jsonl`.

### Refused, and not worked around
Nothing the fair run refuses was used: no `lua`, no `set`, no instant builds.

## The guide, once built on top
Decided by Jeff on 2026-12-21: a guide follows science, then safety, then the rocket.
1. Science: keep the current research supplied; each step is what to set up so its packs get made.
2. Safety: once science flows, defence against biters.
3. Rocket: the next research on the way to the rocket.

What Jeff asked of the Satisfactory guide still applies to one here: "do this right now" at a
glance, actionable, amounts counted by the game, private to Jeff, and each task with its bigger
goal and where things are. Jeff's view (2026-12-18): a guide that needs no AI runs inside the game
as a mod, with its judgment in a data file.

## What is known
Checked on this machine:
- Installed version 2.1.25 (Steam), base game only: no Space Age, Quality or Elevated Rails.
  No mods: `mod-list.json` lists only `base`.
- Saves: 13, from 2024-11 to 2026-10-28. Steam Cloud syncs the save folder. The newest,
  `default-5`, is 23 minutes into a game: 3 researches done, burner drills, no research running,
  130 biter nests known, the nearest about 200 tiles from the player, evolution about 1%.
- The game runs from its own data folder under `out/sandbox` (`--config` with a `config.ini`
  naming the write-data path), headless, without touching `%APPDATA%\Factorio`. In it:
  `--dump-data` writes every prototype; `--benchmark <save>` loads a copy of a save with our mods
  and runs it for a few ticks; `--start-server` hosts a copy bound to `127.0.0.1`.
- Two links from a program into a running game, both tested on 2026-12-21 against a local server
  on a copy of `default-5`:
  - UDP through a mod (`--enable-lua-udp <port>`, `helpers.recv_udp`, `helpers.send_udp`,
    `on_udp_packet_received`). A script read the game, queued a research and placed a building
    ghost. Needs no server, so it should work in single player; not yet tried there.
  - RCON (`--rcon-port`, `--rcon-password`): needs the game hosted as a server, and `/sc`
    commands turn off achievements for that save.
- A save's map is binary. The reliable reader is the game itself, loading a copy with a mod.
- Achievements: a game with mods keeps its own achievement list in the game; they are not
  recorded on Steam (the game's changelog).
- Where a guide could show: the objectives window, top left (`LuaGui.goal`,
  `LuaPlayer.set_goal_description`), private to each player, can hold item icons with counts.
  Also custom alerts, map pins, flying text and a shortcut-bar button. There is no anchor on the
  research screen.
- Mod portal (2026-12-18): 7,917 mods have a 2.1 release. Nothing popular already does the
  guide. Small new ones that try: Fac Tracker (open source), Atmos Factory Roadmap, Quest Book.
  Worth having for themselves: Helmod or Factory Planner, Rate Calculator, Recipe Book, Bottleneck
  Lite. `mcp-advisor` exposes read-only game state over RCON for an MCP bridge.

The throwaway reader and drive-test mods and the test client are in `out/`, not in git.

## Open questions
1. Whether Space Age comes into it later.

## Found while building
- The game updated itself to 2.1.28 between 2026-12-18 and 2026-12-21; everything was tested on
  2.1.28.
- Steam restarts a windowed game started outside it, dropping its arguments, unless
  `SteamAppId=427520` is set. A headless one starts as it is.
- Hosted, a single-player save's player is offline and has no character on the map; the tests
  drive a character made for them. In a game with a window, the player's mouse moves the selection
  while a script mines, so mining never relies on what is selected.
- Mining takes what is on top: ore under a building is refused by handle, and a position means
  what a player clicking there would mine.
- Factorio 2.1 has no `LuaFluidBox`: fluids are read on the entity (`get_fluid_contents`,
  `get_fluid_box_pipe_connections`), and an offshore pump has none to read. Blueprint methods are on
  `LuaItemCommon` and still answer through an item stack.
- The game writes an empty Lua table as `{}`, so an empty list comes back as an object.
- The steam-power layout was measured in the game (pump facing west, boiler two tiles east of it,
  engines north of the boiler), not taken from a wiki.

- A character without a player: the game counts nothing it crafts by hand, draws no map around it, ignores
  `repair_state`, and lets it select nothing after it mined something away until it is told to stop mining. The mod
  makes up for each. A player's repair is the pack's speed times the building's modifier per tick, for one durability.
- A technology that waits for "craft this item" goes by the total produced, whoever made it, also when that was before
  its prerequisites were done.
- `game.tick_paused` stops the link: on_tick no longer runs. `game.reload_mods()` does nothing in a hosted game.
- `--create` takes part of a map-gen-settings file over a preset, but not part of a map-settings file; difficulty is
  set from inside instead.
- `--test-save` runs a save with a real player and no window. It measures what only a player does, but saves
  nothing.

## Log
- 2026-12-18: folder made; handed over as a guide plan.
- 2026-12-21: first steps done (API, mod portal, data dump, save read); both links into a running
  game tested. Rewritten from a guide plan to a live mod on Jeff's word.
- 2026-12-21: steps 1 to 4 built and tested (16 tests on a hosted copy; walk, mine and screenshot
  in a windowed copy). Mod installed and enabled in the game; server registered. Mod named Live
  Link.
- 2026-12-21: no game was running in Jeff's Factorio, so none was loaded; `ping` answered "no answer
  from the game to ping within 10000 ms". Step 5 built: standard builds, the opening book and the data
  stage. Tested on copies of `default-5`: 30 tests on a hosted copy (14 new, the data stage over four
  restarts); in a windowed copy the save's own character built a smelter pair from its inventory (8
  plates in 20 s) and steam power filled with water and steam, with pictures. Live Link 0.2.0 copied
  into the game's mods folder; the server's `.env` has the library and mods folders.
- 2026-12-23: step 6 built. From nothing running, one session made a new game, played 15 minutes of it fairly (mined,
  smelted, crafted, built steam power, a lab and an assembler, researched automation), saved, stopped, started again and
  went on, in 40 s. 82 tests pass. The one windowed run changed Jeff's Steam Cloud. Live Link 0.3.0, not yet copied into
  the game's mods folder.
- 2026-12-23: step 7 under way: the fair run stands at 28h06 of 48, no rocket. Two reading tools added, `survey` and `terrain`; the
  opening book tells games apart by a name of their own.
