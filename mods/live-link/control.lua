-- Live Link: a program on this computer reads and changes the running game through the Lua UDP
-- socket the game opens with --enable-lua-udp <port>. Each request is one packet of JSON:
-- { "id": "...", "op": "...", ... }. Each answer is JSON, split into packets that start with
-- "LL1 <id> <part> <parts>\n". The mod refuses nothing, whatever the runtime API allows can be done, but
-- for one case: while a fair run is on (own.lua), what a player could not do is refused.
--
-- The parts: this file holds the link, anything by name, walking, mining and building; own.lua the AI's
-- character, runs and the pace of the game; look.lua reading at a glance; actions.lua what hands do;
-- route.lua belts, pipes, poles, inserters and blueprints; sight.lua what the map shows, which a fair run is held to.
--
-- Game objects in answers are described with a handle ({ "$object": class, "$handle": n, ... });
-- a request passes { "$handle": n } where it means that object. Handles live in this game
-- instance only: a load empties them, and the oldest are dropped past MAX_HANDLES.

local PROTOCOL = "LL1"
local MAX_CHUNK = 8000
local MAX_HANDLES = 20000
local MAX_ENTRIES = 1000
local MAX_EVENTS = 2000
local SUMMARY = { "valid", "name", "type", "unit_number", "index", "position", "direction", "force_name", "health", "amount" }
local NOT_WATCHABLE = { on_tick = true, on_udp_packet_received = true, on_script_path_request_finished = true }

local handles = {}
local next_handle = 0

local function remember(object)
  next_handle = next_handle + 1
  handles[next_handle] = object
  handles[next_handle - MAX_HANDLES] = nil
  return next_handle
end

local function object_name(v)
  local t = type(v)
  if t ~= "userdata" and t ~= "table" then
    return nil
  end
  local ok, name = pcall(function() return v.object_name end)
  if ok and type(name) == "string" then
    return name
  end
  return nil
end

local function is_sequence(t)
  local n = #t
  if n == 0 then
    return next(t) == nil
  end
  for k in pairs(t) do
    if type(k) ~= "number" or k < 1 or k > n or k % 1 ~= 0 then
      return false
    end
  end
  return true
end

local describe
-- What the parts of the mod share.
local link = {}

local function describe_entries(source, depth)
  local out, n = {}, 0
  local sequence = type(source) == "table" and is_sequence(source)
  for k, item in pairs(source) do
    n = n + 1
    if n > MAX_ENTRIES then
      out["$truncated"] = true
      break
    end
    out[sequence and k or tostring(k)] = describe(item, depth - 1)
  end
  return out
end

describe = function(v, depth)
  local t = type(v)
  if t == "nil" or t == "boolean" or t == "string" then
    return v
  end
  if t == "number" then
    if v ~= v or v == math.huge or v == -math.huge then
      return tostring(v)
    end
    return v
  end
  if t == "function" then
    return { ["$function"] = true }
  end
  local class = object_name(v)
  if class == "LuaCustomTable" then
    if depth <= 0 then
      return { ["$object"] = class, ["$handle"] = remember(v), length = #v }
    end
    return describe_entries(v, depth)
  end
  if class ~= nil then
    if link.unseen(v) then
      return { ["$object"] = class, ["$hidden"] = "not on the map as it was last seen" }
    end
    local d = { ["$object"] = class, ["$handle"] = remember(v) }
    for _, field in ipairs(SUMMARY) do
      local ok, value = pcall(function() return v[field] end)
      if ok and value ~= nil and object_name(value) == nil and type(value) ~= "function" then
        d[field] = value
      end
    end
    return d
  end
  if t == "table" then
    if depth <= 0 then
      return { ["$table"] = "deeper than the depth asked" }
    end
    return describe_entries(v, depth)
  end
  return tostring(v)
end

-- Turns { "$handle": n } anywhere in a request into the object it names.
local function resolve(v)
  if type(v) ~= "table" then
    return v
  end
  if v["$handle"] ~= nil then
    local object = handles[v["$handle"]]
    if object == nil then
      error("handle " .. tostring(v["$handle"]) .. " is not known: handles do not survive a load, and old ones are dropped")
    end
    link.must_see(object)
    return object
  end
  local out = {}
  for k, x in pairs(v) do
    out[k] = resolve(x)
  end
  return out
end

-- The object a request starts from: a global the runtime has (game, prototypes, helpers, script,
-- rendering, settings, defines, storage, remote, commands) or a handle.
local function root(target)
  if type(target) == "table" then
    return resolve(target)
  end
  if type(target) ~= "string" then
    error("target must be a global's name or a handle")
  end
  local value = _ENV[target]
  if value == nil then
    error("no global named " .. target)
  end
  return value
end

local function walk(value, path)
  for i, key in ipairs(path or {}) do
    local ok, nextValue = pcall(function() return value[key] end)
    if not ok then
      error("path step " .. i .. " (" .. tostring(key) .. "): " .. tostring(nextValue))
    end
    if nextValue == nil then
      error("path step " .. i .. " (" .. tostring(key) .. ") is nil")
    end
    value = nextValue
    link.must_see(value)
  end
  return value
end

local function results(packed, depth)
  if packed.n <= 1 then
    return describe(packed[1], depth)
  end
  local out = {}
  for i = 1, packed.n do
    out[i] = describe(packed[i], depth)
  end
  return out
end

local function player_of(request)
  local player = game.get_player(request.player or 1)
  if player == nil then
    error("no player " .. tostring(request.player or 1))
  end
  return player
end

-- What walks, mines and reaches, always a character entity: one given by handle, else the AI's own, else the
-- player's.
local function actor_of(request)
  if request.character ~= nil then
    local character = resolve(request.character)
    if object_name(character) ~= "LuaEntity" or character.type ~= "character" then
      error("character must be a handle to a character entity")
    end
    return character
  end
  if request.player == nil and storage.own ~= nil then
    if storage.own.valid then
      return storage.own
    end
    if storage.own_died ~= nil then
      error("the character is dead and comes back at tick " .. storage.own_died.tick + 600)
    end
  end
  local character = player_of(request).character
  if character == nil then
    error("the player has no character (an offline player's character is detached: pass it as character)")
  end
  return character
end

-- Who holds things, crafts and builds: the actor when there is one, else the player, who keeps an inventory
-- while offline too.
local function body_of(request)
  if request.character ~= nil or (request.player == nil and storage.own ~= nil) then
    return actor_of(request)
  end
  return player_of(request)
end

local function position_of(v)
  local object = resolve(v)
  if object_name(object) ~= nil then
    if not object.valid then
      error("the entity is gone")
    end
    return object.position
  end
  return object
end

-- Events ------------------------------------------------------------------------------------

local mod_handlers = {}

local function record_event(event)
  if link.unseen_event(event) then
    return
  end
  local name = storage.event_names[event.name]
  local list = storage.events
  list[#list + 1] = { event = name, tick = event.tick, data = describe(event, 2) }
  if #list > MAX_EVENTS then
    table.remove(list, 1)
    storage.events_dropped = (storage.events_dropped or 0) + 1
  end
end

-- One event has one handler in the game: this one does the mod's own work and records the event when watched.
link.handler = function(id)
  return function(event)
    if mod_handlers[id] ~= nil then
      mod_handlers[id](event)
    end
    if storage.event_names[id] ~= nil and storage.watched[storage.event_names[id]] then
      record_event(event)
    end
  end
end

link.on = function(id, handler)
  mod_handlers[id] = handler
  script.on_event(id, link.handler(id))
end

local function register_watched()
  for name in pairs(storage.watched or {}) do
    script.on_event(defines.events[name], link.handler(defines.events[name]))
  end
end

-- Tasks: actions that take many ticks -------------------------------------------------------

local DIRECTIONS = {
  defines.direction.east, defines.direction.southeast, defines.direction.south, defines.direction.southwest,
  defines.direction.west, defines.direction.northwest, defines.direction.north, defines.direction.northeast,
}

local function direction_to(from, to)
  local angle = math.atan2(to.y - from.y, to.x - from.x)
  local index = math.floor(angle / (math.pi / 4) + 0.5) % 8
  return DIRECTIONS[index + 1]
end

local function distance(a, b)
  return math.sqrt((a.x - b.x) ^ 2 + (a.y - b.y) ^ 2)
end

local function finish(task, status, detail)
  task.status = status
  task.detail = detail
  task.finished_tick = game.tick
end

local function new_task(kind, actor)
  storage.next_task = storage.next_task + 1
  local task = { id = storage.next_task, kind = kind, actor = actor, status = "running", started_tick = game.tick }
  storage.tasks[task.id] = task
  return task
end

local STEP = {}

-- Asks the game's pathfinder for a way for a body (a character or a vehicle); task.route holds it once found.
-- task.asked is the question last put, with the tick of its first asking; an answer to an earlier one is dropped.
link.ask_path = function(task, body, goal, radius)
  local request = body.surface.request_path{
    bounding_box = body.prototype.collision_box,
    collision_mask = body.prototype.collision_mask,
    start = body.position,
    goal = goal,
    force = body.force,
    radius = radius,
    entity_to_ignore = body,
    pathfind_flags = { cache = false },
  }
  task.next, task.nearest, task.stuck = 1, nil, 0
  task.asked = { id = request, body = body, goal = goal, radius = radius, tick = game.tick }
  storage.path_requests[request] = task.id
end

-- One tick of walking along task.route: "walking", "there" or "stuck".
-- Stuck is a second without getting nearer to the waypoint: a body can slide along what blocks it and never stand still.
link.follow = function(task, body)
  local here = body.position
  local waypoint = task.route[task.next]
  while waypoint ~= nil and distance(here, waypoint) < 0.25 do
    task.next = task.next + 1
    waypoint = task.route[task.next]
    task.nearest = nil
  end
  local state = "walking"
  if waypoint == nil then
    state = "there"
  else
    local left = distance(here, waypoint)
    if task.nearest == nil or left < task.nearest - 0.01 then
      task.nearest, task.stuck = left, 0
    else
      task.stuck = task.stuck + 1
      if task.stuck > 60 then
        state = "stuck"
      end
    end
  end
  if state == "walking" then
    body.walking_state = { walking = true, direction = direction_to(here, waypoint) }
  else
    body.walking_state = { walking = false, direction = defines.direction.north }
    task.nearest, task.stuck = nil, 0
  end
  return state
end

STEP.walk = function(task, body)
  if task.route == nil then
    if game.tick - task.started_tick > 600 then
      finish(task, "failed", "no path found within 10 seconds")
    end
    return
  end
  local state = link.follow(task, body)
  if state == "there" then
    finish(task, "done", { position = body.position })
  elseif state == "stuck" then
    finish(task, "failed", { reason = "stuck", position = body.position })
  end
end

-- A character that mined something away selects nothing more until it is told to stop mining, so every end says so.
local function finish_mining(task, player, status, detail)
  player.mining_state = { mining = false }
  finish(task, status, detail)
end

-- Points the character at an entity and answers where: at its middle, or at another part of it where something in front, a tree's crown say, covers that.
-- Where all of it is covered, the answer also names what is in front.
local function aim_at(player, entity)
  local box, middle = entity.selection_box, entity.position
  local w, h = (box.right_bottom.x - box.left_top.x) * 0.4, (box.right_bottom.y - box.left_top.y) * 0.4
  local c = { x = (box.left_top.x + box.right_bottom.x) / 2, y = (box.left_top.y + box.right_bottom.y) / 2 }
  for _, at in ipairs{ middle, { x = c.x, y = c.y + h }, { x = c.x - w, y = c.y + h }, { x = c.x + w, y = c.y + h }, { x = c.x - w, y = c.y }, { x = c.x + w, y = c.y }, { x = c.x, y = c.y - h }, { x = c.x - w, y = c.y - h }, { x = c.x + w, y = c.y - h } } do
    player.update_selected_entity(at)
    if player.selected == entity then
      return at
    end
  end
  player.update_selected_entity(middle)
  return middle, player.selected
end

STEP.mine = function(task, player)
  local entity = task.entity
  if not entity.valid then
    finish_mining(task, player, "done", { gained = player.get_item_count(task.product) - task.before })
    return
  end
  if task.count ~= nil and task.product ~= nil and player.get_item_count(task.product) - task.before >= task.count then
    finish_mining(task, player, "done", { gained = player.get_item_count(task.product) - task.before })
    return
  end
  if not player.can_reach_entity(entity) then
    finish_mining(task, player, "failed", { reason = "out of reach", position = entity.position })
    return
  end
  -- With no room for it the game mines on for ever and gives nothing.
  if task.product ~= nil and not player.can_insert{ name = task.product } then
    finish_mining(task, player, "failed", { reason = "no room in the inventory for " .. task.product, gained = player.get_item_count(task.product) - task.before })
    return
  end
  -- Mining takes what is on top at the spot: a building standing on the ore would be mined instead.
  -- The selection itself is not compared, because in a game with a window the mouse moves it too.
  if entity.type == "resource" then
    for _, above in pairs(entity.surface.find_entities_filtered{ position = entity.position }) do
      if above ~= entity and above.type ~= "resource" and above.type ~= "character" and above.minable then
        finish_mining(task, player, "failed", { reason = "something else is on top of it", on_top = above.name })
        return
      end
    end
  end
  -- A chest whose contents do not fit is worked to the end and stays: the work begins again with nothing gained.
  -- Trees and rocks hold nothing, and where two overlap the work begins again when the other one falls.
  local aim, front = aim_at(player, entity)
  -- What nature has in front falls first, if it is in reach.
  if front ~= nil and not ((front.type == "tree" or front.type == "simple-entity") and player.can_reach_entity(front)) then
    finish_mining(task, player, "failed", { reason = "something is in front of it", in_front = front.name, position = front.position })
    return
  end
  if front ~= nil then
    task.progress = nil
  elseif entity.type ~= "resource" and entity.type ~= "tree" and entity.type ~= "simple-entity" then
    local progress = player.character_mining_progress
    if task.progress ~= nil and progress < task.progress - 0.5 then
      finish_mining(task, player, "failed", { reason = "no room in the inventory for what " .. entity.name .. " holds" })
      return
    end
    task.progress = progress
  end
  player.mining_state = { mining = true, position = aim }
end

local function step_tasks()
  for id, task in pairs(storage.tasks) do
    if task.status == "running" then
      if task.actor ~= nil and not task.actor.valid then
        finish(task, "failed", "the character is gone")
      else
        STEP[task.kind](task, task.actor)
      end
    elseif game.tick - task.finished_tick > 36000 then
      storage.tasks[id] = nil
    end
  end
end

-- Operations ----------------------------------------------------------------------------------

local OPS = {}

-- The data-stage changes in force in this game: those applied when the game was started.
local function data_changes()
  local record = prototypes.mod_data["live-link-changes"]
  return record and record.data.names or {}
end

-- The same with their code, so that a change rewritten under its old name shows.
link.data_change_codes = function()
  local record = prototypes.mod_data["live-link-changes"]
  return record and record.data.codes or {}
end

OPS.ping = function()
  return {
    protocol = PROTOCOL, version = script.active_mods["live-link"], tick = game.tick, players = #game.players, data_changes = data_changes(),
    speed = game.speed, fair_run = link.fair() and storage.run.name or nil,
  }
end

OPS.lua = function(request)
  local env = setmetatable({ h = function(n) return resolve({ ["$handle"] = n }) end }, { __index = _ENV })
  local chunk, err = load("return " .. request.code, "=live", "t", env)
  if chunk == nil then
    chunk, err = load(request.code, "=live", "t", env)
  end
  if chunk == nil then
    error(err)
  end
  return results(table.pack(chunk()), request.depth or 2)
end

OPS.get = function(request)
  return describe(walk(root(request.target), request.path), request.depth or 2)
end

OPS.set = function(request)
  local path = request.path or {}
  if #path == 0 then
    error("set needs a path ending in the key to set")
  end
  local parent = walk(root(request.target), { table.unpack(path, 1, #path - 1) })
  parent[path[#path]] = resolve(request.value)
  return describe(parent[path[#path]], request.depth or 1)
end

OPS.call = function(request)
  local object = walk(root(request.target), request.path)
  local fn = object[request.method]
  if fn == nil then
    error("no method " .. tostring(request.method))
  end
  local args = resolve(request.args or {})
  local count = request.arg_count or #args
  if link.fair() then
    return results(link.call_by_map(object, request.method, args, count), request.depth or 2)
  end
  return results(table.pack(fn(table.unpack(args, 1, count))), request.depth or 2)
end

OPS.release = function(request)
  if request.handles == nil then
    handles = {}
    return { released = "all" }
  end
  for _, n in ipairs(request.handles) do
    handles[n] = nil
  end
  return { released = #request.handles }
end

OPS.watch = function(request)
  for _, name in ipairs(request.events) do
    if defines.events[name] == nil then
      error("no event named " .. name)
    end
    if NOT_WATCHABLE[name] then
      error(name .. " is used by Live Link itself")
    end
    storage.watched[name] = true
    storage.event_names[defines.events[name]] = name
    script.on_event(defines.events[name], link.handler(defines.events[name]))
  end
  return { watched = storage.watched }
end

OPS.unwatch = function(request)
  for _, name in ipairs(request.events or {}) do
    storage.watched[name] = nil
    if not NOT_WATCHABLE[name] and defines.events[name] ~= nil and mod_handlers[defines.events[name]] == nil then
      script.on_event(defines.events[name], nil)
    end
  end
  return { watched = storage.watched }
end

OPS.events = function(request)
  local list = storage.events
  local count = math.min(#list, request.max or 200)
  local out = {}
  for i = 1, count do
    out[i] = list[i]
  end
  for _ = 1, count do
    table.remove(list, 1)
  end
  return { events = out, left = #list, dropped = storage.events_dropped or 0 }
end

OPS.screenshot = function(request)
  local player = game.get_player(request.player or 1)
  if player == nil then
    error("a picture needs a game with a window: no player is here to render it")
  end
  local surface = request.surface and game.surfaces[request.surface] or player.surface
  local position = request.position and position_of(request.position) or player.position
  local resolution, zoom = request.resolution or { x = 1280, y = 720 }, request.zoom or 1
  local across, down = resolution.x / 64 / zoom, resolution.y / 64 / zoom
  if not link.looked_at(surface, { left = position.x - across, right = position.x + across, top = position.y - down, bottom = position.y + down }) then
    error("refused: the picture would show ground nobody looks at, and the run is played fairly")
  end
  local path = "live-link/" .. request.name .. ".png"
  game.take_screenshot{
    player = player,
    by_player = player,
    surface = surface,
    position = position,
    resolution = resolution,
    zoom = zoom,
    path = path,
    show_gui = request.show_gui or false,
    show_entity_info = request.show_entity_info ~= false,
    daytime = request.daytime,
  }
  return { path = path }
end

OPS.walk_to = function(request)
  local character = actor_of(request)
  if character.vehicle ~= nil then
    error("in a " .. character.vehicle.name .. ": drive, or get out first")
  end
  local task = new_task("walk", character)
  task.goal = position_of(request.position)
  if request.straight then
    -- As with the arrow keys: for a body that stands where the pathfinder finds no way to start, such as against a cliff.
    task.route, task.next, task.stuck = { task.goal }, 1, 0
  else
    link.ask_path(task, character, task.goal, request.radius or 1)
  end
  return { task = task.id }
end

OPS.mine = function(request)
  local player = actor_of(request)
  local entity = resolve(request.entity)
  if entity == nil and request.position ~= nil then
    local position = position_of(request.position)
    if link.off_map(player.surface, position) then
      error("that place is not on the map yet")
    end
    -- What a player clicking there would mine: a building on top before the ore under it, never a character.
    for _, found in pairs(player.surface.find_entities_filtered{ position = position }) do
      if found.type ~= "character" and found.minable and not link.hidden(found) and (entity == nil or entity.type == "resource") then
        entity = found
      end
    end
  end
  if entity == nil or not entity.valid then
    error("nothing to mine there")
  end
  player.mining_state = { mining = false }
  local task = new_task("mine", player)
  task.entity = entity
  task.count = request.count
  local products = entity.prototype.mineable_properties.products
  task.product = products and products[1] and products[1].name or nil
  task.before = task.product and player.get_item_count(task.product) or 0
  return { task = task.id, entity = describe(entity, 1) }
end

OPS.craft = function(request)
  local body = body_of(request)
  if prototypes.recipe[request.recipe] == nil then
    error("no recipe named " .. tostring(request.recipe))
  end
  link.count_crafts()
  local started = body.begin_crafting{ recipe = request.recipe, count = request.count or 1 }
  storage.crafting = nil
  link.count_crafts()
  return { started = started }
end

-- The item that places an entity, as a player's cursor would hold it.
local function item_for(entity_name)
  local entity = prototypes.entity[entity_name]
  if entity == nil then
    error("no entity named " .. tostring(entity_name))
  end
  local items = entity.items_to_place_this
  if items == nil or items[1] == nil then
    error(entity_name .. " is placed by no item")
  end
  return items[1].name
end

-- Builds as the player would: from the actor's inventory, in reach, where the actor could place it. items are
-- moved from the actor's inventory into the new building (fuel, ingredients); recipe is set on it.
OPS.build = function(request)
  local actor = body_of(request)
  local player = object_name(actor) == "LuaPlayer" and actor or actor.player
  local item_name = request.item or item_for(request.entity)
  local item = prototypes.item[item_name]
  if item == nil then
    error("no item named " .. tostring(item_name))
  end
  local place = item.place_result
  if place == nil then
    error(item_name .. " places nothing")
  end
  local spec = { name = place.name, position = position_of(request.position), direction = request.direction or defines.direction.north }
  if request.recipe ~= nil then
    link.known_recipe(actor.force, request.recipe)
  end
  if request.ghost then
    local ghost = actor.surface.create_entity{ name = "entity-ghost", inner_name = place.name, position = spec.position, direction = spec.direction, force = actor.force, player = player }
    if request.recipe ~= nil then
      ghost.set_recipe(request.recipe)
    end
    return { ghost = describe(ghost, 1) }
  end
  local short = {}
  if actor.get_item_count(item_name) < 1 then
    short[item_name] = 1
  end
  for name, count in pairs(request.items or {}) do
    local need = count + (name == item_name and 1 or 0)
    if actor.get_item_count(name) < need then
      short[name] = need - actor.get_item_count(name)
    end
  end
  if next(short) ~= nil then
    error("not enough in the inventory: short " .. helpers.table_to_json(short))
  end
  if not actor.can_place_entity(spec) then
    error("cannot place " .. place.name .. " at " .. spec.position.x .. "," .. spec.position.y .. " (blocked or out of reach)")
  end
  local built = actor.surface.create_entity{
    name = place.name, position = spec.position, direction = spec.direction, force = actor.force, player = player,
    raise_built = true, fast_replace = true, spill = true, type = request.type, move_stuck_players = true,
  }
  if built == nil then
    error("the game refused to build " .. place.name)
  end
  actor.remove_item{ name = item_name, count = 1 }
  if request.recipe ~= nil then
    link.set_recipe(actor, built, request.recipe)
  end
  for name, count in pairs(request.items or {}) do
    local inserted = built.insert{ name = name, count = count }
    actor.remove_item{ name = name, count = inserted }
  end
  return { built = describe(built, 1) }
end

-- Layouts: a standard build's entities placed relative to an anchor --------------------------------

local function rotate(v, quarter_turns)
  local x, y = v.x, v.y
  for _ = 1, quarter_turns % 4 do
    x, y = -y, x
  end
  return { x = x, y = y }
end

-- The build's entities at an anchor, turned clockwise by quarter turns about it.
local function layout_at(entities, anchor, rotation)
  local out = {}
  for i, e in ipairs(entities) do
    local p = rotate(e.position, rotation)
    local proto = prototypes.entity[e.name]
    if proto == nil then
      error("no entity named " .. tostring(e.name))
    end
    local placers = proto.items_to_place_this
    out[i] = {
      name = e.name, position = { x = anchor.x + p.x, y = anchor.y + p.y },
      direction = ((e.direction or 0) + 4 * rotation) % 16, recipe = e.recipe, items = e.items,
      item = placers and placers[1] and placers[1].name or nil,
    }
  end
  return out
end

-- What stops a layout being built: an entity blocked, or a drill not wholly on the resource asked for.
local function problems_of(surface, force, layout, resource)
  local problems = {}
  for i, e in ipairs(layout) do
    local proto = prototypes.entity[e.name]
    if link.off_map(surface, e.position) then
      problems[#problems + 1] = { entity = i, name = e.name, problem = "not on the map yet" }
    elseif not link.can_place(surface, force, e.name, e.position, e.direction, "manual") then
      problems[#problems + 1] = { entity = i, name = e.name, problem = "blocked" }
    elseif proto.type == "mining-drill" then
      local r = proto.mining_drill_radius
      local area = { { e.position.x - r, e.position.y - r }, { e.position.x + r, e.position.y + r } }
      local side = math.ceil(2 * r - 0.001)
      local all = surface.count_entities_filtered{ area = area, type = "resource" }
      if resource == nil then
        if all == 0 then
          problems[#problems + 1] = { entity = i, name = e.name, problem = "no resource under it" }
        end
      else
        local wanted = surface.count_entities_filtered{ area = area, type = "resource", name = resource }
        if wanted < side * side or all > wanted then
          problems[#problems + 1] = { entity = i, name = e.name, problem = "not wholly on " .. resource, tiles = wanted, of = side * side }
        end
      end
    end
  end
  return problems
end

local function round(v)
  return math.floor(v + 0.5)
end

-- Where a build fits. With anchor, checks there only; otherwise searches near a position for the nearest
-- anchor where every entity can be placed. site says where to look: resource (the drills sit wholly on it),
-- tile_layer (a tile with that collision layer, e.g. water_tile), each at the point entity + at.
OPS.fit = function(request)
  local surface = request.surface and game.surfaces[request.surface] or body_of(request).surface
  local force = request.force or "player"
  local site = request.site or {}
  local rotations = request.rotation ~= nil and { request.rotation } or { 0, 1, 2, 3 }
  if request.anchor ~= nil then
    local layout = layout_at(request.entities, request.anchor, rotations[1])
    local problems = problems_of(surface, force, layout, site.resource)
    return { found = #problems == 0, anchor = request.anchor, rotation = rotations[1], entities = layout, problems = problems }
  end
  local center = request.near and position_of(request.near) or body_of(request).position
  local radius = request.radius or 64
  local points = {}
  if site.resource ~= nil then
    for _, r in pairs(surface.find_entities_filtered{ position = center, radius = radius, type = "resource", name = site.resource }) do
      if not link.off_map(surface, r.position) then
        points[#points + 1] = r.position
      end
    end
  elseif site.tile_layer ~= nil then
    for _, t in pairs(surface.find_tiles_filtered{ position = center, radius = radius, collision_mask = site.tile_layer }) do
      if not link.off_map(surface, t.position) then
        points[#points + 1] = { x = t.position.x + 0.5, y = t.position.y + 0.5 }
      end
    end
  else
    local r = math.ceil(radius)
    for x = -r, r do
      for y = -r, r do
        if x * x + y * y <= radius * radius then
          points[#points + 1] = { x = round(center.x) + x + 0.5, y = round(center.y) + y + 0.5 }
        end
      end
    end
  end
  table.sort(points, function(a, b) return distance(a, center) < distance(b, center) end)
  local first = request.entities[(site.entity or 0) + 1]
  if first == nil then
    error("site.entity names no entity of the build")
  end
  local at = site.at or { x = 0, y = 0 }
  local point = { x = first.position.x + at.x, y = first.position.y + at.y }
  local limit = request.max_tries or 20000
  local tried, seen, nearest = 0, {}, nil
  for _, p in ipairs(points) do
    for _, rotation in ipairs(rotations) do
      local offset = rotate(point, rotation)
      local anchor = { x = round(p.x - offset.x), y = round(p.y - offset.y) }
      local key = anchor.x .. "," .. anchor.y .. "," .. rotation
      if not seen[key] then
        seen[key] = true
        tried = tried + 1
        local layout = layout_at(request.entities, anchor, rotation)
        local problems = problems_of(surface, force, layout, site.resource)
        if #problems == 0 then
          return { found = true, anchor = anchor, rotation = rotation, entities = layout, problems = problems, tried = tried, distance = distance(anchor, center) }
        end
        nearest = nearest or { anchor = anchor, rotation = rotation, problems = problems }
        if tried >= limit then
          return { found = false, tried = tried, nearest = nearest }
        end
      end
    end
  end
  return { found = false, tried = tried, candidates = #points, nearest = nearest }
end

-- Places a layout at once, without a player: built (as a script would, at no cost, items created) or as
-- ghosts for robots or the player to build. Every entity is checked before any is placed.
OPS.place = function(request)
  local surface = request.surface and game.surfaces[request.surface] or body_of(request).surface
  local force = request.force or "player"
  local ghost = request.mode == "ghost"
  if request.mode ~= "ghost" and request.mode ~= "instant" then
    error("mode must be instant or ghost")
  end
  for i, e in ipairs(request.entities) do
    if ghost and not link.on_map(game.forces[force], surface, e.position) then
      error("entity " .. i .. " (" .. e.name .. ") is somewhere not on the map yet")
    end
    if not link.can_place(surface, force, e.name, e.position, e.direction, ghost and "manual_ghost" or "script") then
      error("entity " .. i .. " (" .. e.name .. ") cannot be placed at " .. e.position.x .. "," .. e.position.y)
    end
  end
  local placed = {}
  local ok, err = pcall(function()
    for i, e in ipairs(request.entities) do
      local built
      if ghost then
        built = surface.create_entity{ name = "entity-ghost", inner_name = e.name, position = e.position, direction = e.direction, force = force, raise_built = true }
      else
        built = surface.create_entity{ name = e.name, position = e.position, direction = e.direction, force = force, raise_built = true }
      end
      if built == nil then
        error("the game refused entity " .. i .. " (" .. e.name .. ")")
      end
      placed[i] = built
      if e.recipe ~= nil then
        built.set_recipe(e.recipe)
      end
      if not ghost then
        for name, count in pairs(e.items or {}) do
          built.insert{ name = name, count = count }
        end
      end
    end
  end)
  if not ok then
    -- Nothing of a half-placed build is left standing.
    for _, made in pairs(placed) do
      if made.valid then
        made.destroy()
      end
    end
    error(err)
  end
  local out = {}
  for i, built in ipairs(placed) do
    out[i] = { name = built.name, ghost_of = ghost and built.ghost_name or nil, position = built.position, direction = built.direction }
  end
  return { placed = out, surface = surface.name }
end

-- The situation a build is made in: which map, how far the game is, where the player is.
OPS.situation = function(request)
  local player = body_of(request)
  local surface = player.surface
  local force = player.force
  local researched = 0
  for _, tech in pairs(force.technologies) do
    if tech.researched then
      researched = researched + 1
    end
  end
  local asked = {}
  for _, name in ipairs(request.technologies or {}) do
    local tech = force.technologies[name]
    if tech == nil then
      error("no technology named " .. name)
    end
    asked[name] = tech.researched
  end
  return {
    game = link.game_name(request), seed = surface.map_gen_settings.seed, surface = surface.name, tick = game.tick,
    researched = researched, research = force.current_research and force.current_research.name or nil,
    evolution = game.forces.enemy.get_evolution_factor(surface), position = player.position, technologies = asked,
    run = storage.run and { name = storage.run.name, fair = storage.run.fair } or nil,
  }
end

-- Where the actor is, how far it builds, and which of the items asked it is short of.
OPS.actor = function(request)
  local actor = body_of(request)
  local short = {}
  for name, count in pairs(request.items or {}) do
    local have = actor.get_item_count(name)
    if have < count then
      short[name] = count - have
    end
  end
  return {
    position = actor.position, build_distance = actor.build_distance, short = short,
    count = request.count and actor.get_item_count(request.count) or nil,
  }
end

OPS.reload_mods = function()
  storage.reload_at = game.tick + 1
  return { reloads_at = storage.reload_at }
end

-- What in nature gives an item, near the actor, nearest first: ore, trees, rocks, fish. skip names those that
-- were tried and could not be mined, by the key each answer has.
OPS.sources = function(request)
  local actor = body_of(request)
  if prototypes.item[request.item] == nil then
    error("no item named " .. tostring(request.item))
  end
  local names = {}
  for name, proto in pairs(prototypes.get_entity_filtered{ { filter = "type", type = { "resource", "tree", "simple-entity", "fish", "plant" } } }) do
    local mineable = proto.mineable_properties
    if mineable.minable and mineable.required_fluid == nil then
      for _, product in pairs(mineable.products or {}) do
        if product.name == request.item then
          names[#names + 1] = name
        end
      end
    end
  end
  if #names == 0 then
    error("nothing in nature gives " .. request.item .. " by hand")
  end
  local skip = {}
  for _, key in pairs(request.skip or {}) do
    skip[key] = true
  end
  local nearest, far = nil, math.huge
  for _, entity in pairs(actor.surface.find_entities_filtered{ name = names, position = actor.position, radius = request.radius }) do
    local d = distance(actor.position, entity.position)
    if d < far then
      local key = entity.name .. "@" .. entity.position.x .. "," .. entity.position.y
      if not skip[key] and not link.off_map(entity.surface, entity.position) then
        nearest, far = { ["$handle"] = 0, key = key, name = entity.name, position = entity.position, resource = entity.type == "resource", entity = entity }, d
      end
    end
  end
  if nearest == nil then
    return { sources = {} }
  end
  -- Reach is measured to the edge, so a rock is worked from further off than a tile of ore.
  local box = nearest.entity.prototype.collision_box
  local half = math.min(box.right_bottom.x - box.left_top.x, box.right_bottom.y - box.left_top.y) / 2
  nearest.within = actor.prototype.reach_resource_distance + half - 0.2
  nearest["$handle"], nearest.entity = remember(nearest.entity), nil
  return { sources = { nearest } }
end

-- An entity's size in tiles, turned with it.
local function tile_size(name, direction)
  local proto = prototypes.entity[name]
  if direction % 8 == 4 then
    return proto.tile_height, proto.tile_width
  end
  return proto.tile_width, proto.tile_height
end

-- A build's entities read from the game: from an area of the map, or from a blueprint string. Positions are
-- moved so the build's top-left tile corner is 0,0, keeping each entity on the tile grid.
OPS.capture = function(request)
  local found = {}
  if request.area ~= nil then
    local surface = request.surface and game.surfaces[request.surface] or body_of(request).surface
    for _, e in pairs(surface.find_entities_filtered{ area = request.area, force = request.force or "player" }) do
      if e.type ~= "character" and not link.hidden(e) then
        local recipe = nil
        if e.type == "assembling-machine" then
          local r = e.get_recipe()
          recipe = r and r.name or nil
        end
        found[#found + 1] = { name = e.name, position = e.position, direction = e.direction, recipe = recipe }
      end
    end
  elseif request.blueprint ~= nil then
    local inventory = game.create_inventory(1)
    local stack = inventory[1]
    stack.set_stack{ name = "blueprint" }
    local result = stack.import_stack(request.blueprint)
    if result ~= 0 or not stack.is_blueprint_setup() then
      inventory.destroy()
      error("the blueprint string could not be read as a blueprint (import result " .. result .. ")")
    end
    for _, e in pairs(stack.get_blueprint_entities() or {}) do
      found[#found + 1] = { name = e.name, position = e.position, direction = e.direction or 0, recipe = e.recipe }
    end
    inventory.destroy()
    -- A blueprint's positions are relative to its centre: move them back onto the tile grid the first entity needs.
    if found[1] ~= nil then
      local w, hgt = tile_size(found[1].name, found[1].direction)
      local sx = ((w % 2 == 1) and 0.5 or 0) - (found[1].position.x % 1)
      local sy = ((hgt % 2 == 1) and 0.5 or 0) - (found[1].position.y % 1)
      for _, e in ipairs(found) do
        e.position = { x = e.position.x + sx, y = e.position.y + sy }
      end
    end
  else
    error("capture needs an area or a blueprint")
  end
  if found[1] == nil then
    error("nothing to capture")
  end
  local left, top = math.huge, math.huge
  for _, e in ipairs(found) do
    local w, hgt = tile_size(e.name, e.direction)
    left = math.min(left, e.position.x - w / 2)
    top = math.min(top, e.position.y - hgt / 2)
  end
  left, top = math.floor(left + 0.01), math.floor(top + 0.01)
  for _, e in ipairs(found) do
    e.position = { x = e.position.x - left, y = e.position.y - top }
  end
  table.sort(found, function(a, b) return a.position.y < b.position.y or (a.position.y == b.position.y and a.position.x < b.position.x) end)
  return { entities = found }
end

-- How the entities of a placed build are doing, found by name and position.
OPS.status = function(request)
  local surface = game.surfaces[request.surface]
  if surface == nil then
    error("no surface named " .. tostring(request.surface))
  end
  local out = {}
  for i, e in ipairs(request.entities) do
    local found = surface.find_entity(e.name, e.position) or surface.find_entity("entity-ghost", e.position)
    if found == nil or link.hidden(found) then
      out[i] = { name = e.name, gone = true }
    else
      local d = { name = found.name, status = found.status and link.STATUS_NAMES[found.status] or nil }
      local ok, finished = pcall(function() return found.products_finished end)
      if ok then
        d.products_finished = finished
      end
      local okf, fluids = pcall(function() return found.get_fluid_contents() end)
      if okf and next(fluids) ~= nil then
        d.fluids = fluids
      end
      out[i] = d
    end
  end
  return { tick = game.tick, entities = out }
end

OPS.task = function(request)
  if request.task == nil then
    return describe(storage.tasks, 3)
  end
  local task = storage.tasks[request.task]
  if task == nil then
    error("no task " .. tostring(request.task))
  end
  return { id = task.id, kind = task.kind, status = task.status, seconds = math.floor(((task.finished_tick or game.tick) - task.started_tick) / 60), detail = describe(task.detail, 2) }
end

OPS.cancel = function(request)
  local task = storage.tasks[request.task]
  if task == nil then
    error("no task " .. tostring(request.task))
  end
  if task.actor ~= nil and task.actor.valid then
    link.let_go(task.actor)
  end
  if task.kind == "wait" and task.status == "running" then
    link.end_wait(task)
  end
  finish(task, "cancelled")
  return { id = task.id, status = task.status }
end

link.OPS, link.STEP = OPS, STEP
link.describe, link.resolve, link.object_name, link.remember = describe, resolve, object_name, remember
link.position_of, link.distance, link.item_for, link.data_changes = position_of, distance, item_for, data_changes
link.actor, link.body, link.new_task, link.finish = actor_of, body_of, new_task, finish

require("sight")(link)
require("own")(link)
require("actions")(link)
require("look")(link)
require("route")(link)

-- Wiring --------------------------------------------------------------------------------------

local function respond(event, id, body)
  local ok, text = pcall(helpers.table_to_json, body)
  if not ok then
    text = helpers.table_to_json({ ok = false, error = "the answer could not be written as JSON: " .. tostring(text) })
  end
  local parts = math.max(1, math.ceil(#text / MAX_CHUNK))
  for i = 1, parts do
    local slice = text:sub((i - 1) * MAX_CHUNK + 1, i * MAX_CHUNK)
    helpers.send_udp(event.source_port, PROTOCOL .. " " .. id .. " " .. i .. " " .. parts .. "\n" .. slice, event.player_index)
  end
end

-- What went wrong, for the answer. A refusal the mod words itself stands alone; anything else keeps its trace.
local function traceback(err)
  local own_words = string.match(tostring(err), "^__live%-link__/[%w-]+%.lua:%d+: (.*)$")
  if own_words ~= nil and not string.find(own_words, "attempt to ", 1, true) then
    return own_words
  end
  if debug ~= nil and debug.traceback ~= nil then
    return debug.traceback(tostring(err), 2)
  end
  return tostring(err)
end

local function on_packet(event)
  local request = helpers.json_to_table(event.payload)
  if type(request) ~= "table" or request.id == nil then
    return
  end
  local id = tostring(request.id)
  local op = OPS[request.op]
  if op == nil then
    respond(event, id, { ok = false, error = "no op named " .. tostring(request.op) })
    return
  end
  link.on_request()
  local allowed, refusal = pcall(link.gate, request)
  if not allowed then
    respond(event, id, { ok = false, error = refusal })
    return
  end
  local ok, result = xpcall(op, traceback, request)
  if ok then
    respond(event, id, { ok = true, result = result })
  else
    respond(event, id, { ok = false, error = result })
  end
end

local function init_storage()
  storage.tasks = storage.tasks or {}
  storage.next_task = storage.next_task or 0
  storage.path_requests = storage.path_requests or {}
  storage.watched = storage.watched or {}
  storage.event_names = storage.event_names or {}
  storage.events = storage.events or {}
end

script.on_init(init_storage)
script.on_configuration_changed(init_storage)
script.on_load(register_watched)

script.on_event(defines.events.on_tick, function()
  link.tick()
  helpers.recv_udp()
  step_tasks()
end)

script.on_event(defines.events.on_udp_packet_received, on_packet)

script.on_event(defines.events.on_script_path_request_finished, function(event)
  local id = storage.path_requests[event.id]
  if id == nil then
    return
  end
  storage.path_requests[event.id] = nil
  local task = storage.tasks[id]
  if task == nil or task.status ~= "running" or task.asked == nil or task.asked.id ~= event.id then
    return
  end
  if event.path == nil then
    -- A busy pathfinder is asked again; the task's own time limit ends that.
    local asked = task.asked
    if event.try_again_later and asked.body.valid then
      link.ask_path(task, asked.body, asked.goal, asked.radius)
      task.asked.tick = asked.tick
    else
      finish(task, "failed", "no path")
    end
    return
  end
  task.route = {}
  for i, waypoint in ipairs(event.path) do
    task.route[i] = waypoint.position
  end
end)
