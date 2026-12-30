-- The AI's own character, its runs, and the pace of the game.
--
-- The character is an entity the mod keeps (storage.own). With no window there is no player to hold one,
-- so it stands on its own and is driven directly; with a window, the player is attached to that same
-- character. A game nobody made a character for has no storage.own, and nothing here touches it.

local crash_site = require("crash-site")
local util = require("util")

return function(link)
  local OPS, STEP = link.OPS, link.STEP
  local describe, resolve, object_name = link.describe, link.resolve, link.object_name

  local RESPAWN_TICKS = 600

  local BODY_INVENTORIES = { "character_main", "character_guns", "character_ammo", "character_armor", "character_trash" }

  local function own()
    local character = storage.own
    if character ~= nil and character.valid then
      return character
    end
    return nil
  end

  -- Moves every stack of an offline player into a character, whole: ammunition, health and equipment grids kept.
  local function move_belongings(player, character)
    if player.crafting_queue_size > 0 then
      for i = player.crafting_queue_size, 1, -1 do
        local item = player.crafting_queue[i]
        if item ~= nil then
          player.cancel_crafting{ index = i, count = item.count }
        end
      end
    end
    -- Armour first: it widens the main inventory.
    for _, name in ipairs{ "character_armor", "character_guns", "character_ammo", "character_main", "character_trash" } do
      local from, to = player.get_inventory(defines.inventory[name]), character.get_inventory(defines.inventory[name])
      if from ~= nil and to ~= nil then
        for i = 1, #from do
          if from[i].valid_for_read then
            if to[i] == nil or not to[i].swap_stack(from[i]) then
              character.surface.spill_item_stack{ position = character.position, stack = from[i] }
              from[i].clear()
            end
          end
        end
      end
    end
  end

  local function is_empty_handed(character)
    for _, name in ipairs(BODY_INVENTORIES) do
      local inventory = character.get_inventory(defines.inventory[name])
      if inventory ~= nil and not inventory.is_empty() then
        return false
      end
    end
    return true
  end

  -- Gives a connected player the AI's character. The one they came with is removed when it holds nothing.
  local function attach(player)
    local character = own()
    if character == nil or player.character == character then
      return
    end
    local before = player.character
    if player.controller_type == defines.controllers.cutscene then
      player.exit_cutscene()
      before = player.character
    end
    player.set_controller{ type = defines.controllers.character, character = character }
    if before ~= nil and before.valid and is_empty_handed(before) then
      before.destroy()
    end
  end

  local function attach_connected()
    for _, player in pairs(game.connected_players) do
      attach(player)
    end
  end

  local function freeplay(method, ...)
    if remote.interfaces["freeplay"] ~= nil and remote.interfaces["freeplay"][method] then
      return remote.call("freeplay", method, ...)
    end
    return nil
  end

  -- The start freeplay gives a player, done for a character no player holds: the same items, ship and map.
  local function begin_freeplay(character)
    local surface, force = character.surface, character.force
    local items = freeplay("get_created_items")
    if items == nil then
      return "this scenario is not freeplay: the character starts with nothing"
    end
    for name, count in pairs(items) do
      character.insert{ name = name, count = count }
    end
    freeplay("set_created_items", {})
    freeplay("set_skip_intro", true)
    if not freeplay("get_init_ran") then
      force.chart(surface, { { -200, -200 }, { 200, 200 } })
      storage.look_at_start = true
      if not freeplay("get_disable_crashsite") then
        surface.daytime = 0.7
        crash_site.create_crash_site(surface, { -5, -6 }, util.copy(freeplay("get_ship_items")),
          util.copy(freeplay("get_debris_items")), util.copy(freeplay("get_ship_parts")))
        freeplay("set_disable_crashsite", true)
      end
    end
    return "freeplay's start: its items, the crashed ship and the map around it"
  end

  -- The AI's character in this game, made when there is none: from the connected player, from what an offline
  -- player left, or as freeplay would start one in a new game.
  OPS.own_character = function()
    if own() ~= nil then
      return { character = describe(own(), 1), how = "already here" }
    end
    if storage.own_died ~= nil then
      return { how = "dead, and comes back at tick " .. storage.own_died.tick + RESPAWN_TICKS }
    end
    for _, player in pairs(game.connected_players) do
      if player.character ~= nil then
        storage.own = player.character
        return { character = describe(own(), 1), how = "the player's own" }
      end
    end
    local left = game.get_player(1)
    local surface = left and left.surface or game.surfaces[1]
    local force = left and left.force or game.forces.player
    local at = left and left.position or force.get_spawn_position(surface)
    surface.request_to_generate_chunks(at, 2)
    surface.force_generate_chunk_requests()
    local free = surface.find_non_colliding_position("character", at, 32, 0.5)
    if free == nil then
      error("no room for a character near " .. at.x .. "," .. at.y)
    end
    if left == nil and storage.own_began then
      error("this game's character is gone, and it was already given its start once")
    end
    local character = surface.create_entity{ name = "character", position = free, force = force }
    storage.own = character
    if left ~= nil then
      move_belongings(left, character)
      return { character = describe(character, 1), how = "what the offline player had, moved to it" }
    end
    storage.own_began = true
    return { character = describe(character, 1), how = begin_freeplay(character) }
  end

  -- The rules a new game is played by, changed once, before its character begins: the map settings the game
  -- offers when starting one (pollution, enemy_evolution, enemy_expansion, ...) and the technology price.
  OPS.rules = function(request)
    if storage.own_began or storage.run ~= nil then
      error("the rules are set before the game begins, and this one has begun")
    end
    for section, values in pairs(request.map_settings or {}) do
      if type(values) ~= "table" then
        error("map settings are given by section, e.g. { pollution = { enabled = false } }: " .. section)
      end
      for key, value in pairs(values) do
        local target = section == "difficulty_settings" and game.difficulty_settings or game.map_settings[section]
        if target == nil or target[key] == nil then
          error("no map setting " .. section .. "." .. key)
        end
        target[key] = value
      end
    end
    return { technology_price_multiplier = game.difficulty_settings.technology_price_multiplier }
  end

  -- Lets go of the player for a save made in a window: what a player holds leaves the map when the game is
  -- loaded without them, so the character is saved standing on its own. The next tick after it re-attaches.
  OPS.save = function(request)
    local name = request.name
    if game.is_multiplayer() then
      game.server_save(name)
      return { file = name .. ".zip", tick = game.tick }
    end
    if own() ~= nil then
      for _, player in pairs(game.connected_players) do
        if player.character == own() then
          player.set_controller{ type = defines.controllers.god }
        end
      end
      storage.attach_at = game.tick + 2
    end
    game.auto_save(name)
    return { file = "_autosave-" .. name .. ".zip", tick = game.tick }
  end

  local function respawn()
    local force = game.forces[storage.own_died.force]
    local surface = game.surfaces[storage.own_died.surface] or game.surfaces[1]
    local at = surface.find_non_colliding_position("character", force.get_spawn_position(surface), 64, 0.5)
    local character = surface.create_entity{ name = "character", position = at, force = force }
    for name, count in pairs(freeplay("get_respawn_items") or {}) do
      character.insert{ name = name, count = count }
    end
    storage.own = character
    storage.own_died = nil
  end

  link.on(defines.events.on_entity_died, function(event)
    local entity = event.entity
    if entity == storage.own then
      storage.deaths = (storage.deaths or 0) + 1
      if entity.player == nil then
        storage.own_died = { tick = game.tick, force = entity.force.name, surface = entity.surface.name }
      end
    end
    if entity.force.name == "player" and event.force ~= nil and event.force.name == "enemy" then
      storage.attacked = { tick = game.tick, lost = entity.name, position = entity.position }
    end
  end)

  link.on(defines.events.on_player_respawned, function(event)
    if storage.own ~= nil then
      storage.own = game.get_player(event.player_index).character
    end
  end)

  -- Runs ------------------------------------------------------------------------------------

  -- Reading through call: methods whose name says they only look.
  local READERS = { "^get_", "^find_", "^count_", "^can_", "^is_", "^has_", "^calculate_" }
  local NOT_READERS = { get_or_create_control_behavior = true, get_wire_connector = true, get_wire_connectors = true }

  local function reads_only(method)
    if NOT_READERS[method] then
      return false
    end
    for _, pattern in ipairs(READERS) do
      if string.find(method, pattern) then
        return true
      end
    end
    return false
  end

  -- What a request could do that a player cannot, or nil: these are refused while a fair run is on.
  local function beyond_a_player(request)
    if request.op == "lua" then
      return "lua runs anything"
    elseif request.op == "set" then
      return "set writes any value by name"
    elseif request.op == "call" and not reads_only(tostring(request.method)) then
      return "call may only read: " .. tostring(request.method) .. " is not a get_, find_, count_, can_, is_ or has_ method"
    elseif request.op == "place" and request.mode == "instant" then
      return "instant builds at no cost"
    elseif request.character ~= nil and resolve(request.character) ~= own() then
      return "only the run's own character may act"
    elseif request.player ~= nil and (own() == nil or own().player == nil or own().player.index ~= request.player) then
      return "only the run's own character may act, not player " .. tostring(request.player)
    end
    return nil
  end

  local function fair()
    return storage.run ~= nil and storage.run.fair
  end

  link.gate = function(request)
    local reason = beyond_a_player(request)
    if reason == nil then
      return
    end
    if fair() then
      local refused = storage.run.refused
      refused[request.op] = (refused[request.op] or 0) + 1
      error("refused: the run " .. storage.run.name .. " is played fairly, and " .. reason, 0)
    end
    storage.beyond = storage.beyond or {}
    storage.beyond[request.op] = (storage.beyond[request.op] or 0) + 1
  end

  local function prototypes_in_force()
    return { mods = script.active_mods, data_changes = link.data_changes(), data_change_codes = link.data_change_codes() }
  end

  local function seed()
    return game.surfaces[1].map_gen_settings.seed
  end

  -- The game's own name, kept in its saves: two games on one map are told apart by it. It comes from outside,
  -- because the game's own random numbers are the same each time the same map is played.
  link.game_name = function(request)
    if storage.game_name == nil then
      storage.game_name = request.new_game_name
    end
    return storage.game_name
  end

  local function run_state(request)
    local run = storage.run
    if run == nil then
      return { on = false, game = link.game_name(request), seed = seed(), tick = game.tick, ended = storage.runs or {}, beyond_a_player = storage.beyond or {} }
    end
    return {
      on = true, game = link.game_name(request), name = run.name, fair = run.fair, seed = seed(), started_tick = run.started_tick, tick = game.tick,
      deaths = (storage.deaths or 0) - run.deaths_before, refused = run.refused, before = run.before,
      changed = run.changed, prototypes = run.prototypes, mod_files = run.mod_files, console_command_used = game.console_command_used,
      rockets_launched = game.forces.player.rockets_launched, ended = storage.runs or {},
    }
  end

  -- The mod's own files, as a sum the server works out: two copies of one version may differ.
  local function compare_mod_files(run, files)
    if run == nil or files == nil then
      return
    end
    if run.mod_files ~= nil and run.mod_files ~= files then
      table.insert(run.changed, { tick = game.tick, mod_files = files })
    end
    run.mod_files = files
  end

  OPS.run = function(request)
    compare_mod_files(storage.run, request.mod_files)
    if request.action == "start" then
      if storage.run ~= nil then
        error("the run " .. storage.run.name .. " is on: end it first")
      end
      storage.run = {
        name = request.name, fair = request.fair, started_tick = game.tick, refused = {},
        deaths_before = storage.deaths or 0,
        -- What was done in this game before the run that a player could not do.
        before = { beyond_a_player = storage.beyond or {}, runs = #(storage.runs or {}), console_command_used = game.console_command_used },
        prototypes = prototypes_in_force(), mod_files = request.mod_files, changed = {},
      }
    elseif request.action == "end" then
      if storage.run == nil then
        error("no run is on")
      end
      local ended = run_state(request)
      ended.on, ended.ended = nil, nil
      ended.ended_tick = game.tick
      storage.run = nil
      storage.runs = storage.runs or {}
      table.insert(storage.runs, ended)
      return ended
    end
    return run_state(request)
  end

  link.fair = fair

  -- A run started under other prototypes or mods than now in force says so from then on.
  local function compare_prototypes()
    local run = storage.run
    if run == nil then
      return
    end
    local now = prototypes_in_force()
    if helpers.table_to_json(now) ~= helpers.table_to_json(run.prototypes) then
      table.insert(run.changed, { tick = game.tick, now = now })
      run.prototypes = now
    end
  end

  -- Pace ------------------------------------------------------------------------------------

  -- storage.pace: speed while in use; idle_speed once idle_after seconds pass with no request and no task.
  OPS.speed = function(request)
    local pace = storage.pace or { speed = game.speed }
    pace.speed = request.speed or pace.speed
    if request.idle_after == 0 then
      pace.idle_after, pace.idle_speed = nil, nil
    elseif request.idle_after ~= nil then
      pace.idle_after, pace.idle_speed = request.idle_after, request.idle_speed
    end
    storage.pace = pace
    game.speed = pace.speed
    return { speed = game.speed, idle_after = pace.idle_after, idle_speed = pace.idle_speed, tick = game.tick }
  end

  local function busy()
    for _, task in pairs(storage.tasks) do
      if task.status == "running" then
        return true
      end
    end
    return false
  end

  link.on_request = function()
    storage.last_request = game.tick
    if storage.idle then
      storage.idle = nil
      game.speed = storage.pace.speed
    end
  end

  local function hold_when_idle()
    local pace = storage.pace
    if pace == nil or pace.idle_after == nil or storage.idle or busy() then
      return
    end
    if game.tick - (storage.last_request or 0) > pace.idle_after * 60 * pace.speed then
      storage.idle = true
      game.speed = pace.idle_speed
    end
  end

  local function body_for_wait()
    if own() ~= nil then
      return own()
    end
    local player = game.connected_players[1]
    return player and player.character
  end

  -- Whether what a wait is for has come about.
  local function met(task)
    local want, body = task.want, body_for_wait()
    if want.crafted and (body == nil or body.crafting_queue_size > 0) then
      return false
    end
    if want.research ~= nil and not game.forces.player.technologies[want.research].researched then
      return false
    end
    for name, count in pairs(want.have or {}) do
      if body == nil or body.get_item_count(name) < count then
        return false
      end
    end
    if want.entity ~= nil then
      local entity = want.entity
      if not entity.valid then
        return true, "the entity is gone"
      elseif link.hidden(entity) then
        return true, "the entity is out of sight"
      end
      for name, count in pairs(want.holds or {}) do
        if entity.get_item_count(name) < count then
          return false
        end
      end
    end
    return next(want) ~= nil
  end

  -- The speed a wait ran at ends with it, however it ends.
  link.end_wait = function(task)
    game.speed = storage.pace and storage.pace.speed or task.speed_before
  end

  STEP.wait = function(task)
    local tick = game.tick
    local stop, why = nil, nil
    if tick >= task.until_tick then
      stop, why = "done", "the time passed"
    end
    local is_met, note = met(task)
    if is_met then
      stop, why = "done", note or "what was waited for came about"
    end
    if task.stop_when_attacked then
      local body = body_for_wait()
      if storage.own_died ~= nil then
        stop, why = "stopped", "the character died"
      elseif body ~= nil and body.health < task.health then
        stop, why = "stopped", "the character was hurt"
      elseif storage.attacked ~= nil and storage.attacked.tick > task.started_tick then
        stop, why = "stopped", { attacked = storage.attacked }
      end
      task.health = body and body.health or 0
    end
    if stop ~= nil then
      link.end_wait(task)
      link.finish(task, stop, { why = why, ticks = tick - task.started_tick })
    end
  end

  OPS.wait = function(request)
    local want = resolve(request["until"] or {})
    if want.research ~= nil and game.forces.player.technologies[want.research] == nil then
      error("no technology named " .. want.research)
    end
    for _, items in pairs{ want.have or {}, want.holds or {} } do
      for name in pairs(items) do
        if prototypes.item[name] == nil then
          error("no item named " .. name)
        end
      end
    end
    if want.holds ~= nil and want.entity == nil then
      error("holds needs the entity that is to hold them")
    end
    local task = link.new_task("wait")
    task.until_tick = game.tick + math.max(1, math.floor(request.seconds * 60))
    task.want = want
    task.stop_when_attacked = request.stop_when_attacked ~= false
    local body = body_for_wait()
    task.health = body and body.health or 0
    task.speed_before = game.speed
    if request.speed ~= nil then
      game.speed = request.speed
    end
    return { task = task.id }
  end

  -- The world a character sees -----------------------------------------------------------------

  local SIGHT_CHUNKS = 3

  -- The game makes the land ahead of a player and draws their map; a character without one gets the same here.
  -- With no player connected the map is only asked for, and drawn once the game is opened in a window.
  local function look_around()
    local character = own()
    if character == nil or character.player ~= nil then
      return
    end
    local at, r = character.position, SIGHT_CHUNKS * 32
    character.surface.request_to_generate_chunks(at, SIGHT_CHUNKS)
    character.force.chart(character.surface, { { at.x - r, at.y - r }, { at.x + r, at.y + r } })
    link.see_around(character.force, character.surface, at)
    -- The map a new game begins with is drawn as its land is made, in the first seconds.
    if storage.look_at_start and character.surface.is_chunk_generated({ -7, -7 }) and character.surface.is_chunk_generated({ 6, 6 }) then
      link.see(character.force, character.surface, -7, -7, 6, 6)
      storage.look_at_start = nil
    end
  end

  -- Crafting by hand ------------------------------------------------------------------------

  local function queued(character)
    local totals = {}
    if character.crafting_queue_size > 0 then
      for _, item in pairs(character.crafting_queue) do
        totals[item.recipe] = (totals[item.recipe] or 0) + item.count
      end
    end
    return totals
  end

  -- The game counts what a player crafts by hand as produced, and technologies such as red science wait for
  -- that count. For a character without a player it counts nothing, so what left the queue is counted here.
  link.count_crafts = function()
    local character = own()
    if character == nil or character.player ~= nil then
      storage.crafting = nil
      return
    end
    if storage.crafting == nil or storage.crafting.unit_number ~= character.unit_number then
      storage.crafting = { unit_number = character.unit_number, totals = queued(character) }
      return
    end
    if character.crafting_queue_size == 0 and next(storage.crafting.totals) == nil then
      return
    end
    local now = queued(character)
    local produced = character.force.get_item_production_statistics(character.surface)
    for recipe, count in pairs(storage.crafting.totals) do
      local made = count - (now[recipe] or 0)
      if made > 0 then
        for _, product in pairs(prototypes.recipe[recipe].products) do
          if product.type == "item" then
            produced.on_flow(product.name, made * (product.amount or (product.amount_min + product.amount_max) / 2))
          end
        end
      end
    end
    storage.crafting.totals = now
  end

  -- Each tick --------------------------------------------------------------------------------

  -- Not in storage: true from a load until its first tick, when the map may be changed again.
  local just_loaded = true

  link.tick = function()
    if just_loaded then
      just_loaded = false
      compare_prototypes()
      attach_connected()
    end
    if storage.attach_at ~= nil and game.tick >= storage.attach_at then
      storage.attach_at = nil
      attach_connected()
    end
    if storage.own_died ~= nil and game.tick >= storage.own_died.tick + RESPAWN_TICKS then
      respawn()
      attach_connected()
    end
    hold_when_idle()
    link.count_crafts()
    if game.tick % 60 == 0 then
      look_around()
    end
    if game.tick % 600 == 0 then
      link.watch_from_radars()
    end
    if storage.reload_at ~= nil and game.tick >= storage.reload_at then
      storage.reload_at = nil
      game.reload_mods()
    end
  end

  link.on(defines.events.on_player_created, function(event)
    attach(game.get_player(event.player_index))
  end)

  link.own = own
end
