-- What a player sees at a glance: their own state, what is around them, and one thing up close.

return function(link)
  local OPS = link.OPS
  local describe, distance, position_of = link.describe, link.distance, link.position_of

  local STATUS_NAMES, SILO_NAMES = {}, {}
  for name, value in pairs(defines.entity_status) do
    STATUS_NAMES[value] = name
  end
  for name, value in pairs(defines.rocket_silo_status) do
    SILO_NAMES[value] = name
  end
  link.STATUS_NAMES = STATUS_NAMES

  link.silo_status = function(silo)
    return SILO_NAMES[silo.rocket_silo_status]
  end

  -- The character entity of what acts: itself, or a player's.
  local function character_of(body)
    if link.object_name(body) == "LuaPlayer" then
      return body.character
    end
    return body
  end

  -- Reads a value that only some entities have.
  local function maybe(read)
    local ok, value = pcall(read)
    if ok then
      return value
    end
    return nil
  end

  local function some(list)
    if next(list) == nil then
      return nil
    end
    return list
  end

  link.inspect = function(body, entity)
    local out = describe(entity, 1)
    out.status = entity.status and STATUS_NAMES[entity.status] or nil
    out.max_health = entity.max_health
    if out.max_health == 0 then
      out.max_health = nil
    end
    out.in_reach = body.can_reach_entity(entity)
    out.distance = distance(body.position, entity.position)
    out.size = { entity.tile_width, entity.tile_height }
    if entity.type == "entity-ghost" then
      out.ghost_of = entity.ghost_name
    end
    if entity.prototype.crafting_categories ~= nil and entity.type ~= "character" then
      local recipe = maybe(entity.get_recipe)
      out.recipe = recipe and recipe.name or nil
      out.products_finished = maybe(function() return entity.products_finished end)
      out.crafting_progress = maybe(function() return entity.crafting_progress end)
    end
    local held = {}
    for _, entry in ipairs(link.inventories(entity)) do
      if not entry.inventory.is_empty() then
        held[entry.name] = link.counts(entry.inventory)
      end
    end
    out.holds = some(held)
    local fluids = maybe(entity.get_fluid_contents)
    out.fluids = fluids and some(fluids) or nil
    if entity.prototype.electric_energy_source_prototype ~= nil then
      out.on_electric_network = entity.is_connected_to_electric_network()
    end
    if entity.type == "inserter" then
      out.takes_from = { position = entity.pickup_position, entity = entity.pickup_target and entity.pickup_target.name or nil }
      out.puts_into = { position = entity.drop_position, entity = entity.drop_target and entity.drop_target.name or nil }
    elseif entity.type == "mining-drill" then
      out.puts_into = { position = entity.drop_position, entity = entity.drop_target and entity.drop_target.name or nil }
      out.mining = entity.mining_target and { name = entity.mining_target.name, amount = entity.mining_target.amount } or nil
    elseif entity.type == "rocket-silo" then
      out.rocket = { status = link.silo_status(entity), parts = entity.rocket_parts, of = entity.prototype.rocket_parts_required }
    elseif entity.type == "lab" then
      out.researching = entity.force.current_research and entity.force.current_research.name or nil
    end
    if entity.filter_slot_count > 0 then
      local filters = {}
      for i = 1, entity.filter_slot_count do
        local filter = entity.get_filter(i)
        if filter ~= nil then
          filters[#filters + 1] = type(filter) == "table" and filter.name or filter
        end
      end
      out.filters = some(filters)
    end
    if entity.type == "splitter" then
      out.input_priority, out.output_priority = entity.splitter_input_priority, entity.splitter_output_priority
    end
    return out
  end

  OPS.inspect = function(request)
    local body = link.body(request)
    local entity
    if request.entity ~= nil then
      entity = link.entity_of(request.entity)
    else
      -- What a player's cursor would pick there: a building before the ore under it, never a character.
      for _, found in pairs(body.surface.find_entities_filtered{ position = position_of(request.position) }) do
        if found.type ~= "character" and (entity == nil or entity.type == "resource") then
          entity = found
        end
      end
      if entity == nil then
        local tile = body.surface.get_tile(position_of(request.position))
        return { nothing_there = true, tile = tile.name }
      end
    end
    return link.inspect(body, entity)
  end

  -- Smoke, flames and leavings: nothing a player can use, listed only when asked for by type.
  local PASSING = {
    ["smoke-with-trigger"] = true, fire = true, explosion = true, ["particle-source"] = true, projectile = true,
    beam = true, stream = true, corpse = true, ["rail-remnants"] = true, ["highlight-box"] = true, sticker = true,
  }

  -- Entities near a place, nearest first. Ore is summed up by kind: a patch is thousands of entities.
  OPS.find = function(request)
    local body = link.body(request)
    local surface = body.surface
    local center = request.near and position_of(request.near) or body.position
    local radius, limit = request.radius or 32, request.limit or 20
    local filter = { position = center, radius = radius, name = request.name, type = request.type, force = request.force }
    if request.ghost_name ~= nil then
      filter.name, filter.ghost_name = nil, request.ghost_name
    end
    local resources, others = {}, {}
    local me = character_of(body)
    for _, entity in pairs(surface.find_entities_filtered(filter)) do
      if entity.type == "resource" then
        local kind = resources[entity.name]
        local far = distance(center, entity.position)
        if kind == nil then
          kind = { name = entity.name, tiles = 0, amount = 0, far = math.huge, left = math.huge, top = math.huge, right = -math.huge, bottom = -math.huge }
          resources[entity.name] = kind
        end
        kind.tiles, kind.amount = kind.tiles + 1, kind.amount + entity.amount
        kind.left, kind.right = math.min(kind.left, entity.position.x), math.max(kind.right, entity.position.x)
        kind.top, kind.bottom = math.min(kind.top, entity.position.y), math.max(kind.bottom, entity.position.y)
        if far < kind.far then
          kind.far, kind.entity = far, entity
        end
      elseif entity ~= me and (request.type ~= nil or not PASSING[entity.type]) then
        others[#others + 1] = { entity = entity, far = distance(center, entity.position) }
      end
    end
    table.sort(others, function(a, b) return a.far < b.far end)
    local out = { center = center, radius = radius, count = #others, entities = {}, resources = {} }
    for i = 1, math.min(limit, #others) do
      local d = describe(others[i].entity, 1)
      d.distance = others[i].far
      d.status = others[i].entity.status and STATUS_NAMES[others[i].entity.status] or nil
      d["$object"], d.valid = nil, nil
      if d.type == "entity-ghost" then
        d.ghost_of = others[i].entity.ghost_name
      end
      out.entities[i] = d
    end
    for name, kind in pairs(resources) do
      out.resources[name] = {
        tiles = kind.tiles, amount = kind.amount, nearest = { position = kind.entity.position, distance = kind.far, ["$handle"] = link.remember(kind.entity) },
        area = { left_top = { x = kind.left, y = kind.top }, right_bottom = { x = kind.right, y = kind.bottom } },
      }
    end
    return out
  end

  OPS.state = function(request)
    local body = link.body(request)
    local surface, force = body.surface, body.force
    local out = {
      tick = game.tick, seconds = math.floor(game.tick / 60), speed = game.speed, position = body.position, surface = surface.name,
      daytime = surface.daytime, players_connected = #game.connected_players, health = nil, inventory = {}, wearing = {},
      research = { current = force.current_research and force.current_research.name or nil, progress = force.research_progress },
      evolution = game.forces.enemy.get_evolution_factor(surface), rockets_launched = force.rockets_launched,
      deaths = storage.deaths or 0,
    }
    if storage.own_died ~= nil then
      out.dead = "back at spawn at tick " .. storage.own_died.tick + 600
    end
    local main = body.get_main_inventory()
    if main ~= nil then
      out.inventory = link.counts(main)
      out.empty_slots = main.count_empty_stacks()
    end
    for _, name in ipairs{ "guns", "ammo", "armor" } do
      local inventory = body.get_inventory(defines.inventory["character_" .. name])
      out.wearing[name] = inventory and link.counts(inventory) or nil
    end
    local character = character_of(body)
    if character ~= nil then
      out.health, out.max_health = character.health, character.max_health
      out.vehicle = character.vehicle and describe(character.vehicle, 1) or nil
    end
    local queue = {}
    for i, item in pairs(body.crafting_queue_size > 0 and body.crafting_queue or {}) do
      queue[i] = { recipe = item.recipe, count = item.count }
    end
    out.crafting = queue
    local enemy = surface.find_nearest_enemy{ position = body.position, max_distance = 60, force = force }
    if enemy ~= nil then
      out.nearest_enemy = { name = enemy.name, position = enemy.position, distance = distance(enemy.position, body.position) }
    end
    return out
  end
end
