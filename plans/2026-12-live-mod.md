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
| Start, stop, restart | Built. Start 1 to 2 s. In a window: from a copy that reaches neither Steam nor the web (below). |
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
unmodified. Nothing was put back. What was found by reading, not by trying:
- No setting of the game's keeps it off Steam. `enable-blueprint-storage-cloud-sync` and `enable-steam-networking`
  were both off in that run.
- Without a window the game does not start Steam's part at all, and the folder's checksums stayed the same around every
  such run.
- The version of the game from factorio.com has no Steam in it. Steam owners are said to get it by
  linking their account; not tried.

A window now opens from a copy of the program without Steam's library, with its web requests sent to nobody and a watch beside it that closes it when Jeff starts a
game. On 2026-12-26 it opened five times for the pictures of the third run: Steam's files and Jeff's own were the same before and after, and it never took the keyboard. How it is closed off, and what refuses it, is in `mcp/README.md`.

## Step 7: a whole fair game, to the rocket
**Done: the third run launched a rocket at 24h09**, on a map drawn at random that nobody had looked at.
Two runs came before it, each under the fair rules from its first tick, on seed 1014 with default map settings and difficulty, biters on.
**The second counts as a practice run, not a fair one** (Jeff, 2026-12-23): its plan was built on a practice game that had listed the whole map
around the start. `fair` in `library/records.jsonl` says only that the rules were on.

### The first run: stopped at 28h06, no rocket
Branch `factorio-rocket`. Played by `mcp/play/`, headless, in `out/run` (not in git), on port 34377. The run is called
"rocket", game id `d80d7141`, started 2026-12-23. It ends with the rocket or at 48 hours of game time (tick 10,368,000).

**Seed 1014**, default map settings and difficulty, biters on. Chosen before the run from previews of seeds 1000 to 1031, for
iron, copper, coal, stone and water within 80 tiles of the start.

Stopped on 2026-12-23 at tick 6,076,110. Why there was no rocket: the base was razed three times by biters, about ten hours went to
faults in the scripts that played it, and at 28h06 it had no oil and no blue science, too far from a rocket for the 20 hours left.
It had 69 deaths and evolution stood at 0.35. It cannot be resumed: its saves were lost after it was stopped, when the driver session
closed that worker and its worktree with them was deleted. The logs of its scripts went with them. What is left of it is in git: this
account and timeline, its scripts as they stood at the end (commit `6b2dfcb`), and two lines of record, its start and its one load. It has no
line for its end, because it was stopped from outside.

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
One, at tick 7,914 (2 minutes in), to bring new reading tools of the mod into the game. None to undo a loss. Both lines are in
`library/records.jsonl`.

### Refused, and not worked around
Nothing the fair run refuses was used: no `lua`, no `set`, no instant builds.

### The second run: the plan, written before its first tick
Same seed and rules, 48 hours of its own. Played by `mcp/play/play.ts` in `out/run` on port 34391. The map is known from the first run and from
practice games, which are not fair runs and do not count.

What the map gives: open desert without trees, so pollution spreads far. Five spawners stand within 200 tiles, all to the north (two at
40,-160, two at -80,-200, one at 160,-120), four more at 280,-40, and none to the south or west within 350. The nests that razed the first run's base had settled from these. So they go
first, while only small biters live there.

What the rocket takes, worked out from the game's recipes, science included: 250,000 iron ore, 190,000 copper ore, 20,000 stone, 19,000 coal, 440,000
petroleum gas; 5,960 red, 5,785 green, 3,350 blue, 1,600 purple and 1,000 yellow science, 62 lab-hours; 22,500 steel, 76,000 electronic,
14,100 advanced and 1,900 processing units, 2,000 low density structures, 1,000 rocket fuel. The patches hold 361,000 iron and 278,000 copper: enough, not to be wasted.

| By | Stage | Machines |
|---|---|---|
| 0h16 | Quiet start: plates by burner | 11 burner drills, 9 furnaces |
| 0h30 | Steam, two labs, turrets and bullets researched | 1 boiler, 2 engines |
| 0h50 | The three nests to the north cleared with ten turrets carried forward | |
| 1h30 | Electric mining; magazines on a belt along the north, with a burner inserter at each turret | 16 iron, 6 copper, 5 stone drills; 12 turrets on the belt |
| 2h00 | The nest at 280,-40 cleared; red science by machine | 4 red, 3 gear assemblers, 3 boilers |
| 3h00 | Green science; the belt round all sides (430 tiles, 63 turrets) | 5 green, 8 labs, 5 steel furnaces |
| 4h00 | Military science for damage and fire rate 3 and 4; piercing rounds on the belt | 2 military |
| 6h00 | Oil from three wells, plastic, sulfur | 3 refineries, 7 chemical plants, 5 boilers |
| 7h00 | Blue science | 3 blue, 6 advanced circuit, 4 engine assemblers, 16 labs |
| 11h00 | Cracking, purple and yellow science | 2 processing unit, 3 low density assemblers, 8 boilers |
| 16h00 | Silo researched and built (1,000 steel, 1,000 concrete, 200 processing units, 200 electric engines) | 1 silo |
| 20h00 | 100 rocket parts, launch | |

### The second run: 48 hours, no rocket
It started on 2026-12-23 at 05:55 as "rocket-2" (seed 1014, default settings, biters on, fair) and ended at 48h00 the same morning, with
the silo's research at 29% and no silo built. The character died 99 times, 80 of them after 22h. 64 technologies were researched, among them all the silo waits
for. The run's record in `library/records.jsonl` has its start, its one load and its end; nothing was refused.

Why it did not get there:
- **The home iron ran out at about 23h.** The patch holds 361,000 ore. What was lost and built again in three razings ate what the plan had to spare.
- **The west was open at 10h.** A nest at (-160, 70), settled during the run, broke through and took ore, boilers and circuits. The rebuild took until 17h.
- **Nests settled at the walls** from about 26h (36,-60; 0,130; -100,-10) while the script sent kits out only from plenty, so the lines wore down.
- **The way out came too late.** Iron was looked for from 25h and found at 32h50, 620 tiles north-east. The outpost there gave 5,600 plates in one trip, but by
  then the base had to be raised once more, and copper, oil and power were gone.

| Game time | What |
|---|---|
| 0h16 | Steam power; two labs 0h27 |
| 0h42 to 1h44 | The four nest groups known to the north and east cleared |
| 1h20 to 2h58 | Magazines on a belt round all four sides |
| 3h25 | Steel; oil wells and refineries 4h24 to 4h33 |
| 5h06 | Blue science built; 16 labs 5h12 |
| 7h24 to 8h00 | Purple science, processing units, yellow science |
| 8h33 | Rocket fuel |
| 10h to 11h | The attack from the west: ore, coal, boilers and circuits lost; the nest cleared at 10h56 |
| 12h47 to 17h36 | Rebuilt, the oil side last |
| about 22h | The silo's research begins |
| 22h49 | The scouting walk to the north-west, told below |
| 25h02 to 32h | Four radars chart 448 tiles each way: no iron but the home patch |
| 26h to 33h | The lines fall for lack of plates; boilers and engines lost by 33h |
| 32h50 | Iron found on a walk round the base: 8.5 million at (478, -400) |
| 33h08 | An outpost of 16 electric drills stands there; it gives plates from 33h52 |
| 35h46 | The first load home: 5,600 plates |
| 36h to 38h | Loads lost: the first in a raid on the nest west of the base, the next ones on a way home that led through a nest |
| 40h47 | The nest west of the base cleared, 16 structures |
| 42h to 46h37 | The outpost razed in part and repaired; no copper at home |
| 48h00 | The end |

**Loads: one**, at 32h45 (tick 7,075,999). The character stood wedged against a cliff, where no path could start. `walk_to` got `straight` for that, and
the game was saved, stopped and started on that same save to take the mod in. Nothing was undone by it.

**The run's own record does not show the change of the mod at 32h45**: it goes by the mod's version, which had stayed the same. Since then it goes by
the mod's files too.

**What practice knew by `lua`, and the run used.** Before the counted run, a practice game made the map for about 550 tiles round the start and listed
with `lua`, which the counted run refuses, every nest, the oil wells and how much ore the home patches hold. The plan above was built on that: the places of
the four nest groups cleared by 1h44, the three wells to the tile, the 361,000 iron ore. So the run looked for neither nests nor oil in its opening. The first run never
got as far as oil. The new-game preview shows a player ore, oil and nests of a seed too, but not to the tile and not the amounts.

**What the reading tools show.** The run's `find` also answers for ground that has been made and is not on the map yet, and for nests and biters now standing
where nobody looks; a player sees the last state charted. The scripts looked for nests round the base that way. At the end of the run one made piece of ground
was not on the map, so it told of little beyond the map, but it told of nests sooner than a player would have known.

**A walk that practice knowledge steered.** At 22h49 the character was sent north-west, to (-265, -300), towards an iron patch near (-384, -448).
That patch was known only because a practice game had generated the wider map with `lua`, which the counted run refuses. The first run never saw
it. The walk was broken off before it got there and nothing there was used. It took about two minutes of the game, and may have drawn biters home. The iron that was used was found by the run's
own walk in a circle about 560 tiles out. It began at 32h41 in the south, went round by the west and stuck at a cliff at (-539, -287), where the one load came from.
After a death it began again from home, in the east at 32h48, and saw the iron in the north-east at 32h50. Neither half reached that patch. That there was iron
somewhere beyond the radars' reach was no news to the player, though, and may have made the search start sooner than it would have.

### What a third run would do differently
1. Know only what a player may: a seed nobody has looked into with `lua`, or this one with all of that owned up to before its first tick.
2. Prove the scripts from an empty start before the first tick. The radar stage, added during the second run, kept a new game from ever building its labs.
3. Radars at 3h, and the search for more iron then, not at 25h.
4. The outpost at 8h, while the base is whole. It hangs on medium poles, which are researched before purple science now.
5. Turrets on the west before 10h, and a nest at the walls cleared the hour it settles, from a kit kept for that.
6. Ore put by for concrete: 1,000 of it for the silo take 100 iron ore, which no stage brings.
7. Saves and logs copied out of the worktree from the first minute, so that no clean-up can take them.

The second run's saves, logs, records and the Steam folder's checksums are in `C:/dev/games/factorio/out/runs/rocket-2/`; `rocket-2-end-48h00.zip` is the end.

Rules the scripts keep, each from a fault of the first run: every step starts by asking whether the character lives, fills turrets and fires
before anything else, and has a limit; stages know from the game's data which technologies they wait for; nests within 210 tiles are
looked for every quarter of an hour; a test proves offline that every machine of the plan has power.

### The third run: the plan, written before its first tick
A map nobody has seen: the seed is drawn at random as the run starts, default settings and difficulty, biters on, 48 hours at most. This plan holds only
what is true of any map; where things stand is worked out by `mcp/play/site.ts` from what is charted when the game begins.

What is known without looking: the start area holds iron, copper, coal, stone and water within some 200 tiles. It rarely holds oil: of twelve practice
seeds one had a well there, and the nearest field of three or more was 300 to 490 tiles off. So the character looks for it on foot.

| By | Stage |
|---|---|
| 0h20 | Eight to twelve burner drills with their furnaces, one boiler, two labs |
| 0h30 | The first eight turrets, towards the nearest nests known; electric mining researched |
| 1h00 | Coal by electric drills, the belt that feeds the boilers, the second boiler, first smelters of iron and copper |
| 1h30 | Magazines by machine; the walk round at 330 tiles, and further out later if it shows no oil |
| 2h00 | Nests within 170 tiles of the factory cleared, and any that settle there from then on |
| 3h00 | Red and green science by machine, eight labs, four radars; the search for the next iron |
| 4h00 | Turrets on every side that land leads up to |
| 6h00 | Oil: wells, a pipeline with a pump every 280 tiles, refineries |
| 7h00 | The outpost on the next iron may open, whenever plates at home run low |
| 8h00 | Blue science, sixteen labs |
| 12h00 | Purple and yellow science |
| 18h00 | The silo |
| 22h00 | 100 rocket parts, launch |

How the points of the list above are met: 1. `find`, `get` and `call` are held to the map while the run is fair. 2. Practice games on other seeds, counted in the pull
request. 3. to 6. are stages. 7. Every save goes to the main checkout's `out/runs/rocket-3/` as it is made.

### The third run: the rocket at 24h09
Started on 2026-12-24 at 02:02 as "rocket-3" on seed 2323391180, drawn at random, with default settings, biters on, fair; ended at 02:44, after 42 minutes
on the clock. One rocket launched, 19 deaths, nothing refused, no save loaded, no `lua`. Its record is in `library/records.jsonl`; saves, logs, the site and the Steam checksums
(the same before and after) are in `out/runs/rocket-3/` of the main checkout. It was played without a window;
the pictures below were taken afterwards from copies of its saves (`mcp/play/pictures.ts`).

| Game time | What |
|---|---|
| 0h13 | Steam power; two labs 0h15 |
| 0h22 | The first eight turrets; the three nearest nests cleared 0h40 to 0h45 |
| 0h56 | The coal belt and the second boiler |
| 1h19 | Magazines by machine; a walk round at 330 tiles, which showed six wells 436 tiles off |
| 1h47 to 2h14 | Red and green science by machine, eight labs |
| 2h50 | Four radars |
| 3h42 | First death, at a nest on the way to the oil |
| 4h06 | Wells and 79 parts of pipeline; the next iron on the map, 529 tiles off |
| 5h03 | Blue science; sixteen labs 5h09 |
| 7h02 | The outpost: seven trips by 13h42 brought 5,500 to 10,650 plates' worth each |
| 7h00 to 9h17 | Purple and yellow science |
| 9h29, 10h08 | Rocket fuel, concrete |
| 14h24 | The silo's research at 35% |
| 16h48 to 19h42 | That research stands at 99% (see below); six deaths at nests meanwhile |
| 20h03 | The silo, and 61 rocket parts by 20h19 |
| 20h33 to 23h23 | Eight parts in three hours: rocket fuel is out, and biters from the west took the poles the silo hung on |
| 24h08 | 100 parts, launch |

![0h14: steam power, with the first coal drills to the left](images/2026-12-rocket-3-opening.jpg)
![13h43: the factory, all but the silo standing](images/2026-12-rocket-3-factory.jpg)
![23h51: the sixteen labs, four radars below them](images/2026-12-rocket-3-labs.jpg)
![23h51: the three refineries and what is made of their oil](images/2026-12-rocket-3-oil.jpg)
![24h13: the silo after the launch](images/2026-12-rocket-3-silo.jpg)
![24h13: the outpost, with drills on both sides of the furnaces](images/2026-12-rocket-3-outpost.jpg)
![24h13: the six wells and their turrets](images/2026-12-rocket-3-wells.jpg)

What was not clean about it:
- **The scripts were mended twice while the game ran.** At 19h42: they shared 13 purple packs evenly among 16 labs, which rounds down to none for each. At 23h14: the refineries stood full of gas that nothing used any more, so
  no light oil came for rocket fuel; the plastic plants were set to make solid fuel of it. Neither used anything about the map.
- **The script was started again nine times**: once when the PC ran short of memory and it was stopped in the middle of a fight at about 14h50, once because the character died
  in that fight as it came back, five times by its own watch over standing still, twice for the mending. The game all but stands still while nobody asks it anything.
- Every second boiler's engines had no wire until a later boiler brought a pole, the last of them until 11h23, so power was short until then. Mended for later games, not for this one.
- **Walking knew more than the map.** The character is led by the game's pathfinder, which goes round water and cliffs that are not charted yet, on the walk round for oil above all.
  The review after the run found more ways to read under the fog (`fit_build`, `route`, `mine` by place, handles, groups of biters). The scripts use none of them; Live Link 0.5.1 closes them. Walking stays as it is.

What a fourth run would gain: some three hours at the silo's research and three at the rocket fuel, both mended; more turrets on the side of a new nest, as all 19 deaths but the first came after medium biters did.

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
- 2026-12-23: step 7: the first fair run stopped at 28h06 of 48, no rocket. Two reading tools added, `survey` and `terrain`; the
  opening book tells games apart by a name of their own.
- 2026-12-23: step 7: the second run, counted as practice, ended at 48h00, no rocket: the home iron ran out at 23h, and the outpost that replaced it came at 33h.
  `play/` can go back to an outpost for plates; `walk_to` has `straight`.
- 2026-12-23: step 7: the review of both runs' scripts and tools. The outpost has tests, played in a game of its own. Live Link 0.4.0: a run
  notices when the mod's files change under it, `terrain` adds up only ore that is on the map, and a full bag ends mining and gathering.
- 2026-12-24: step 7 done: the third run, on a map drawn at random, launched a rocket at 24h09. `play/` finds its own places on any map, scouts for oil and iron, and opens an
  outpost that makes steel. Live Link 0.5.0, then 0.5.1: in a fair run reading is held to the map. The server for the AI's own game is registered as `factorio-ai`.
