-- Live Link: a program on this computer reads and changes the running game through the Lua UDP
-- socket the game opens with --enable-lua-udp <port>. Each request is one packet of JSON:
-- { "id": "...", "op": "...", ... }. Each answer is JSON, split into packets that start with
-- "LL1 <id> <part> <parts>\n". The mod refuses nothing: whatever the runtime API allows can be done.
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

-- What walks, mines and reaches: a character entity given by handle, else the player's character.
local function actor_of(request)
  if request.character ~= nil then
    local character = resolve(request.character)
    if object_name(character) ~= "LuaEntity" or character.type ~= "character" then
      error("character must be a handle to a character entity")
    end
    return character
  end
  local character = player_of(request).character
  if character == nil then
    error("the player has no character (an offline player's character is detached: pass it as character)")
  end
  return character
end

local function position_of(v)
  local object = resolve(v)
  if object_name(object) ~= nil then
    return object.position
  end
  return object
end

-- Events ------------------------------------------------------------------------------------

local function record_event(event)
  local name = storage.event_names[event.name]
  local list = storage.events
  list[#list + 1] = { event = name, tick = event.tick, data = describe(event, 2) }
  if #list > MAX_EVENTS then
    table.remove(list, 1)
    storage.events_dropped = (storage.events_dropped or 0) + 1
  end
end

local function register_watched()
  for name in pairs(storage.watched or {}) do
    script.on_event(defines.events[name], record_event)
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

STEP.walk = function(task, player)
  if task.path == nil then
    if game.tick - task.started_tick > 600 then
      finish(task, "failed", "no path found within 10 seconds")
    end
    return
  end
  local here = player.position
  local waypoint = task.path[task.next]
  while waypoint ~= nil and distance(here, waypoint) < 0.25 do
    task.next = task.next + 1
    waypoint = task.path[task.next]
  end
  if waypoint == nil then
    player.walking_state = { walking = false, direction = defines.direction.north }
    finish(task, "done", { position = here })
    return
  end
  if task.last ~= nil and distance(here, task.last) < 0.001 then
    task.stuck = (task.stuck or 0) + 1
    if task.stuck > 60 then
      player.walking_state = { walking = false, direction = defines.direction.north }
      finish(task, "failed", { reason = "stuck", position = here })
      return
    end
  else
    task.stuck = 0
  end
  task.last = here
  player.walking_state = { walking = true, direction = direction_to(here, waypoint) }
end

STEP.mine = function(task, player)
  local entity = task.entity
  if not entity.valid then
    finish(task, "done", { gained = player.get_item_count(task.product) - task.before })
    return
  end
  if task.count ~= nil and task.product ~= nil and player.get_item_count(task.product) - task.before >= task.count then
    player.mining_state = { mining = false }
    finish(task, "done", { gained = player.get_item_count(task.product) - task.before })
    return
  end
  if not player.can_reach_entity(entity) then
    finish(task, "failed", { reason = "out of reach", position = entity.position })
    return
  end
  -- Mining takes what is on top at the spot: a building standing on the ore would be mined instead.
  -- The selection itself is not compared, because in a game with a window the mouse moves it too.
  if entity.type == "resource" then
    for _, above in pairs(entity.surface.find_entities_filtered{ position = entity.position }) do
      if above ~= entity and above.type ~= "resource" and above.type ~= "character" and above.minable then
        player.mining_state = { mining = false }
        finish(task, "failed", { reason = "something else is on top of it", on_top = above.name })
        return
      end
    end
  end
  player.update_selected_entity(entity.position)
  player.mining_state = { mining = true, position = entity.position }
end

local function step_tasks()
  for id, task in pairs(storage.tasks) do
    if task.status == "running" then
      if not task.actor.valid then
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

OPS.ping = function()
  return { protocol = PROTOCOL, version = script.active_mods["live-link"], tick = game.tick, players = #game.players }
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
  return results(table.pack(fn(table.unpack(args, 1, request.arg_count or #args))), request.depth or 2)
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
    script.on_event(defines.events[name], record_event)
  end
  return { watched = storage.watched }
end

OPS.unwatch = function(request)
  for _, name in ipairs(request.events or {}) do
    storage.watched[name] = nil
    if not NOT_WATCHABLE[name] and defines.events[name] ~= nil then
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
  local player = player_of(request)
  local path = "live-link/" .. request.name .. ".png"
  game.take_screenshot{
    player = player,
    by_player = player,
    surface = request.surface or player.surface,
    position = request.position and position_of(request.position) or nil,
    resolution = request.resolution or { x = 1280, y = 720 },
    zoom = request.zoom or 1,
    path = path,
    show_gui = request.show_gui or false,
    show_entity_info = request.show_entity_info ~= false,
    daytime = request.daytime,
  }
  return { path = path }
end

OPS.walk_to = function(request)
  local character = actor_of(request)
  local task = new_task("walk", character)
  task.goal = position_of(request.position)
  task.next = 1
  task.path_request = character.surface.request_path{
    bounding_box = character.prototype.collision_box,
    collision_mask = character.prototype.collision_mask,
    start = character.position,
    goal = task.goal,
    force = character.force,
    radius = request.radius or 1,
    entity_to_ignore = character,
    pathfind_flags = { cache = false },
  }
  storage.path_requests[task.path_request] = task.id
  return { task = task.id }
end

OPS.mine = function(request)
  local player = actor_of(request)
  local entity = resolve(request.entity)
  if entity == nil and request.position ~= nil then
    -- What a player clicking there would mine: a building on top before the ore under it, never a character.
    for _, found in pairs(player.surface.find_entities_filtered{ position = position_of(request.position) }) do
      if found.type ~= "character" and found.minable and (entity == nil or entity.type == "resource") then
        entity = found
      end
    end
  end
  if entity == nil or not entity.valid then
    error("nothing to mine there")
  end
  local task = new_task("mine", player)
  task.entity = entity
  task.count = request.count
  local products = entity.prototype.mineable_properties.products
  task.product = products and products[1] and products[1].name or nil
  task.before = task.product and player.get_item_count(task.product) or 0
  return { task = task.id, entity = describe(entity, 1) }
end

OPS.craft = function(request)
  local player = player_of(request)
  return { started = player.begin_crafting{ recipe = request.recipe, count = request.count or 1 } }
end

OPS.build = function(request)
  local player = player_of(request)
  local item = prototypes.item[request.item]
  if item == nil then
    error("no item named " .. tostring(request.item))
  end
  local place = item.place_result
  if place == nil then
    error(request.item .. " places nothing")
  end
  local spec = { name = place.name, position = position_of(request.position), direction = request.direction or defines.direction.north }
  if request.ghost then
    local ghost = player.surface.create_entity{ name = "entity-ghost", inner_name = place.name, position = spec.position, direction = spec.direction, force = player.force, player = player }
    return { ghost = describe(ghost, 1) }
  end
  if player.get_item_count(request.item) < 1 then
    error("the player has no " .. request.item)
  end
  if not player.can_place_entity(spec) then
    error("the player cannot place " .. place.name .. " there (blocked or out of reach)")
  end
  local built = player.surface.create_entity{
    name = place.name, position = spec.position, direction = spec.direction, force = player.force, player = player,
    raise_built = true, fast_replace = true, spill = true,
  }
  if built == nil then
    error("the game refused to build " .. place.name)
  end
  player.remove_item{ name = request.item, count = 1 }
  return { built = describe(built, 1) }
end

OPS.task = function(request)
  if request.task == nil then
    return describe(storage.tasks, 3)
  end
  local task = storage.tasks[request.task]
  if task == nil then
    error("no task " .. tostring(request.task))
  end
  return { id = task.id, kind = task.kind, status = task.status, detail = describe(task.detail, 2) }
end

OPS.cancel = function(request)
  local task = storage.tasks[request.task]
  if task == nil then
    error("no task " .. tostring(request.task))
  end
  if task.actor.valid then
    task.actor.walking_state = { walking = false, direction = defines.direction.north }
    task.actor.mining_state = { mining = false }
  end
  finish(task, "cancelled")
  return { id = task.id, status = task.status }
end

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

local function traceback(err)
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
  if task == nil or task.status ~= "running" then
    return
  end
  if event.path == nil then
    finish(task, "failed", event.try_again_later and "the pathfinder was busy" or "no path")
    return
  end
  task.path = {}
  for i, waypoint in ipairs(event.path) do
    task.path[i] = waypoint.position
  end
end)
