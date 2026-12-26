# Guide

A Factorio mod that keeps the top three things to do now in the top left of the screen, the first one first. Each comes with
the bigger goal it serves, the step, what it needs and how much of that you carry, where it is, and why it is on the list.
Only you see it. It needs no AI and no other program.

![The panel in a grown factory, with the place of its second task shown on the map](../../plans/images/2026-12-guide-place.jpg)

What a task needs is green when you carry it, yellow when you can craft the rest by hand from what you carry, and red when
something is missing.

- **F8** collapses the panel to the three titles, then hides it, then brings the full panel back. The key can be changed
  under Settings, Controls.
- **Click on where a thing is** to see the place on the map. The three places also carry their number, on the map and on the
  ground.

## How it chooses
Science first: what the current research waits for. A pack that is short is followed down to what is really missing, be it a
machine, plates, ore or power. Then safety: empty turrets, sides near a nest without turrets, nests in reach of your smoke.
Then the rocket: ore that will not last to the launch, and the next research, pack or part on the way there. Buildings being
lost right now come before all of it. The first thing of each kind gets a place among the three before a second of any kind.

It says only what you could find out yourself: ground on your map, nests your map shows, your own factory. It builds, moves
and changes nothing.

## What it does not know
- It reads the starting planet in the base game, up to 640 tiles from the middle of your factory, and no other planet.
- It cannot tell a machine you left idle on purpose from one that is stuck.
- It counts for the player's force as one factory, and with several players it counts the first one's inventory.

## Install
Copy this folder to `mods/guide` in the game's user data folder and turn on "Guide" under Mods. It runs beside Live Link and
without it. A game with mods keeps achievements in its own list and does not record them on Steam.

To play without it, turn it off under Mods. It leaves nothing in the world.

## Files
| File | What it holds |
|---|---|
| `playbook.lua` | The judgment: how many labs, turrets and drills, how fast, the way to the rocket, what counts as near. Change advice here. |
| `book.lua` | What the game itself says of recipes, machines and technologies. |
| `look.lua` | Reads the map and the factory, a little each tick. |
| `steps.lua` | Chooses the steps from what was read. |
| `panel.lua` | Draws the panel. |
| `control.lua` | Ties the rest together: when to look, when to change the list, the numbers on the map, the key. |

In `mcp/`, `npm run check` runs its tests, `node test/guide-say.ts <save.zip>` prints what it says in a copy of a save, and
`node test/guide-cost.ts <save.zip>` measures what it costs per tick.
