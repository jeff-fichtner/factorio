-- The guide: says what to do right now, and never does any of it. What it knows of the game comes from look.lua, what it makes of it from
-- steps.lua and playbook.lua, and panel.lua puts it on the screen of the player who runs it.
local play = require("playbook")
local FEW = 3
-- A new list has to come out of this many looks in a row before it takes the place of the one on the screen.
local STEADY = 2

local make_book, make_look, make_steps, make_panel = require("book"), require("look"), require("steps"), require("panel")
-- Prototypes are there from the first event on, so what is read from them is made then.
local book, look, steps, panel

local function ready()
  if book == nil then
    book = make_book(play)
    look = make_look(play, book)
    steps = make_steps(play, book)
    panel = make_panel(steps, book)
  end
end

local function force_of()
  return game.forces.player
end

local function surface_of()
  return game.surfaces.nauvis or game.surfaces[1]
end

local function start_place()
  for _, player in pairs(game.players) do
    if player.physical_surface == surface_of() then
      return player.physical_position
    end
  end
  return force_of().get_spawn_position(surface_of())
end

local function begin()
  ready()
  storage.views = storage.views or {}
  storage.marks = storage.marks or {}
  storage.tasks, storage.stock, storage.keys, storage.waiting, storage.facts = {}, {}, "", nil, nil
  local losses = storage.look and storage.look.losses or {}
  storage.look = look.new_state(force_of(), surface_of(), start_place())
  storage.look.losses = losses
end

local function keys_of(tasks)
  local keys = {}
  for i, task in ipairs(tasks) do
    keys[i] = task.key
  end
  return table.concat(keys, " ")
end

-- A number on the map and on the ground at each task's place, for the players alone.
local function mark(player, view, tasks)
  for _, one in ipairs(storage.marks[player.index] or {}) do
    if one.valid then
      one.destroy()
    end
  end
  local marks = {}
  if view == panel.FULL then
    for i, task in ipairs(tasks) do
      if task.at then
        for _, mode in ipairs({ "chart", "game" }) do
          marks[#marks + 1] = rendering.draw_text{
            text = tostring(i), color = { 0.98, 0.66, 0.22 }, scale = mode == "chart" and 2 or 3, target = { x = task.at.x, y = task.at.y }, surface = surface_of(),
            players = { player.index }, render_mode = mode, alignment = "center", vertical_alignment = "middle", scale_with_zoom = mode == "chart",
          }
        end
      end
    end
  end
  storage.marks[player.index] = marks
end

local function show(player, changed)
  local view = storage.views[player.index] or panel.FULL
  panel.show(player, view, storage.tasks, storage.stock, surface_of(), changed)
  if changed then
    mark(player, view, storage.tasks)
  end
end

-- Takes a new list in: at once while there is none, else when it has come out twice, so that a machine that stops for a moment does not
-- change the panel. The words of the tasks that stay are brought up to date.
local function take(tasks, stock)
  local keys = keys_of(tasks)
  storage.stock = stock
  if keys ~= storage.keys and storage.keys ~= "" then
    if storage.waiting == nil or storage.waiting.keys ~= keys then
      storage.waiting = { keys = keys, seen = 1 }
    else
      storage.waiting.seen = storage.waiting.seen + 1
    end
    if storage.waiting.seen < STEADY then
      return
    end
  end
  storage.waiting = nil
  storage.keys, storage.tasks = keys, tasks
  for _, player in pairs(game.connected_players) do
    show(player, true)
  end
end

-- Works out the list. An error in it is told once and written to the game's log, and the list on the screen stays: advice is not worth
-- ending the player's game for.
local function judge(facts)
  local fine, tasks = pcall(steps.choose, facts, FEW)
  if fine then
    take(tasks, facts.stock)
    return
  end
  if storage.told ~= tostring(tasks) then
    storage.told = tostring(tasks)
    log("guide: could not work out what to do: " .. storage.told)
    game.print("The guide could not work out what to do, so its list stands still. Why is in the game's log.")
  end
end

script.on_init(begin)
script.on_configuration_changed(begin)

script.on_event(defines.events.on_tick, function(event)
  ready()
  if storage.facts then
    local facts = storage.facts
    storage.facts = nil
    judge(facts)
  else
    storage.facts = look.tick(storage.look, force_of(), surface_of())
  end
  if event.tick % 60 == 0 then
    for _, player in pairs(game.connected_players) do
      show(player, false)
    end
  end
end)

script.on_event("guide-toggle", function(event)
  ready()
  storage.views[event.player_index] = (storage.views[event.player_index] or panel.FULL) % panel.HIDDEN + 1
  show(game.get_player(event.player_index), true)
end)

-- A click on where something is shows it on the player's map.
script.on_event(defines.events.on_gui_click, function(event)
  local task = event.element.valid and event.element.tags.guide_task and storage.tasks[event.element.tags.guide_task]
  if task and task.at then
    game.get_player(event.player_index).set_controller{ type = defines.controllers.remote, position = task.at, surface = surface_of() }
  end
end)

-- While a player is away the list goes on without them.
script.on_event(defines.events.on_player_joined_game, function(event)
  ready()
  show(game.get_player(event.player_index), true)
end)

script.on_event(defines.events.on_player_removed, function(event)
  storage.views[event.player_index], storage.marks[event.player_index] = nil, nil
end)

-- Where the player builds, so that a new corner of the factory is read at once.
local kinds = {}
for i, kind in ipairs({
  "assembling-machine", "furnace", "mining-drill", "lab", "boiler", "generator", "solar-panel", "offshore-pump", "rocket-silo", "radar", "ammo-turret",
  "electric-turret", "fluid-turret", "container", "logistic-container",
}) do
  kinds[i] = { filter = "type", type = kind }
end
for _, name in ipairs({ "on_built_entity", "on_robot_built_entity", "script_raised_built", "script_raised_revive" }) do
  script.on_event(defines.events[name], function(event)
    ready()
    if event.entity.surface == surface_of() and event.entity.force == force_of() then
      look.built(storage.look, event.entity.position)
    end
  end, kinds)
end

-- What biters destroy. Only buildings are listened for, so that a fight costs nothing here.
local BUILDINGS = {
  "assembling-machine", "furnace", "mining-drill", "lab", "boiler", "generator", "ammo-turret", "electric-turret", "fluid-turret", "container", "electric-pole",
  "transport-belt", "inserter", "pipe", "pipe-to-ground", "wall", "radar", "offshore-pump", "rocket-silo", "solar-panel",
}
local filters = {}
for i, kind in ipairs(BUILDINGS) do
  filters[i] = { filter = "type", type = kind }
end
script.on_event(defines.events.on_entity_died, function(event)
  local entity = event.entity
  if entity.force == force_of() and event.force and event.force.name == "enemy" and entity.surface == surface_of() then
    local losses = storage.look.losses
    losses[#losses + 1] = { tick = event.tick, name = entity.name, turret = entity.type:find("turret", 1, true) ~= nil, x = entity.position.x, y = entity.position.y }
    if #losses > 50 then
      table.remove(losses, 1)
    end
  end
end, filters)

-- For programs that check the guide or ask it: the tasks as they stand, as they come out of a full look now, or for made-up facts.
remote.add_interface("guide", {
  tasks = function()
    return storage.tasks
  end,
  now = function()
    ready()
    local state, facts = look.new_state(force_of(), surface_of(), start_place()), nil
    state.losses = storage.look.losses
    while facts == nil do
      facts = look.tick(state, force_of(), surface_of())
    end
    return { tasks = steps.choose(facts, FEW), lists = steps.lists(facts), facts = facts }
  end,
  judge = function(facts)
    ready()
    return steps.choose(facts, FEW)
  end,
  lists = function(facts)
    ready()
    return (steps.lists(facts))
  end,
})
