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
      link.must_see(entity)
    else
      if link.off_map(body.surface, position_of(request.position)) then
        error("that place is not on the map yet")
      end
      -- What a player's cursor would pick there: a building before the ore under it, never a character.
      for _, found in pairs(body.surface.find_entities_filtered{ position = position_of(request.position) }) do
        if found.type ~= "character" and not link.hidden(found) and (entity == nil or entity.type == "resource") then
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
  -- In a fair run, structures of others where nobody looks are those last seen there, with the tick of it and no handle.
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
      if link.hidden(entity) then
        -- A player would not know of it.
      elseif entity.type == "resource" then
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
    -- A ghost is always one's own.
    local remembered = request.ghost_name == nil and link.remembered(surface, { left = center.x - radius, right = center.x + radius, top = center.y - radius, bottom = center.y + radius }, request) or {}
    for _, seen in ipairs(remembered) do
      if distance(center, seen.position) <= radius then
        others[#others + 1] = { seen = seen, far = distance(center, seen.position) }
      end
    end
    table.sort(others, function(a, b) return a.far < b.far end)
    local out = { center = center, radius = radius, count = #others, entities = {}, resources = {} }
    for i = 1, math.min(limit, #others) do
      local seen = others[i].seen
      if seen ~= nil then
        out.entities[i] = { name = seen.name, type = seen.type, position = seen.position, force_name = seen.force_name, seen_tick = seen.seen_tick, distance = others[i].far }
      else
        local d = describe(others[i].entity, 1)
        d.distance = others[i].far
        d.status = others[i].entity.status and STATUS_NAMES[others[i].entity.status] or nil
        d["$object"], d.valid = nil, nil
        if d.type == "entity-ghost" then
          d.ghost_of = others[i].entity.ghost_name
        end
        out.entities[i] = d
      end
    end
    for name, kind in pairs(resources) do
      out.resources[name] = {
        tiles = kind.tiles, amount = kind.amount, nearest = { position = kind.entity.position, distance = kind.far, ["$handle"] = link.remember(kind.entity) },
        area = { left_top = { x = kind.left, y = kind.top }, right_bottom = { x = kind.right, y = kind.bottom } },
      }
    end
    return out
  end

  -- Every building of the force in an area, or anywhere, in short: what a player sees by walking the factory with the
  -- details view on. What each holds is by item, all its inventories together.
  OPS.survey = function(request)
    local body = link.body(request)
    local filter = { force = body.force, name = request.name, type = request.type, area = request.area }
    local me = character_of(body)
    local out = {}
    for _, entity in pairs(body.surface.find_entities_filtered(filter)) do
      if entity ~= me and entity.type ~= "character-corpse" then
        local held = {}
        for _, entry in ipairs(link.inventories(entity)) do
          for name, count in pairs(link.counts(entry.inventory)) do
            held[name] = (held[name] or 0) + count
          end
        end
        local crafts = entity.prototype.crafting_categories ~= nil
        local recipe = crafts and maybe(entity.get_recipe) or nil
        local fluids = maybe(entity.get_fluid_contents)
        out[#out + 1] = {
          ["$handle"] = link.remember(entity), name = entity.name, type = entity.type, x = entity.position.x, y = entity.position.y, direction = entity.direction,
          status = entity.status and STATUS_NAMES[entity.status] or nil, recipe = recipe and recipe.name or nil,
          made = crafts and maybe(function() return entity.products_finished end) or nil,
          holds = some(held), fluids = fluids and some(fluids) or nil,
          health = entity.health and entity.health < entity.max_health and entity.health or nil,
        }
      end
    end
    return { tick = game.tick, entities = out }
  end

  -- What a tile is drawn as on the map, by what matters for building there.
  local ORES = { ["iron-ore"] = "i", ["copper-ore"] = "c", coal = "k", stone = "s", ["crude-oil"] = "O", ["uranium-ore"] = "u" }

  -- An area of the map as rows of characters, a tile each: ore by its letter (r where it has none), water ~, cliffs #, trees t, rocks o, own
  -- buildings B, anything of others X, free ground a dot. Where the map is not drawn yet, a question mark.
  OPS.terrain = function(request)
    local body = link.body(request)
    local surface, force = body.surface, body.force
    local left, top = math.floor(request.area.left_top.x), math.floor(request.area.left_top.y)
    local width, height = math.ceil(request.area.right_bottom.x) - left, math.ceil(request.area.right_bottom.y) - top
    if width * height > 250000 then
      error("an area of at most 250000 tiles, not " .. width * height)
    end
    local area = { { left, top }, { left + width, top + height } }
    local grid = {}
    for y = 1, height do
      grid[y] = {}
      for x = 1, width do
        grid[y][x] = "."
      end
    end
    local function draw(x, y, letter)
      local row = grid[math.floor(y) - top + 1]
      if row ~= nil and row[math.floor(x) - left + 1] ~= nil then
        row[math.floor(x) - left + 1] = letter
      end
    end
    for _, tile in pairs(surface.find_tiles_filtered{ area = area, collision_mask = "water_tile" }) do
      draw(tile.position.x, tile.position.y, "~")
    end
    local ore = {}
    for _, entity in pairs(surface.find_entities_filtered{ area = area }) do
      local letter
      if link.hidden(entity) then
        letter = nil
      elseif entity.type == "resource" then
        letter = ORES[entity.name] or "r"
        if link.on_map(force, surface, entity.position) then
          ore[entity.name] = (ore[entity.name] or 0) + entity.amount
        end
      elseif entity.type == "tree" then
        letter = "t"
      elseif entity.type == "cliff" then
        letter = "#"
      elseif entity.type == "simple-entity" then
        letter = "o"
      elseif entity.force == force and entity.type ~= "character" then
        letter = "B"
      elseif entity.force.name ~= "neutral" and entity.type ~= "character" then
        letter = "X"
      end
      if letter == nil then
        -- Nothing to draw.
      elseif entity.type == "resource" then
        -- What stands on ore hides it, whichever of the two is found first.
        local row = grid[math.floor(entity.position.y) - top + 1]
        if row ~= nil and row[math.floor(entity.position.x) - left + 1] == "." then
          draw(entity.position.x, entity.position.y, letter)
        end
      elseif letter == "t" then
        draw(entity.position.x, entity.position.y, letter)
      else
        local box = entity.bounding_box
        for y = math.floor(box.left_top.y), math.ceil(box.right_bottom.y) - 1 do
          for x = math.floor(box.left_top.x), math.ceil(box.right_bottom.x) - 1 do
            draw(x, y, letter)
          end
        end
      end
    end
    for _, seen in ipairs(link.remembered(surface, { left = left, right = left + width, top = top, bottom = top + height }, {})) do
      local box = prototypes.entity[seen.name].collision_box
      for y = math.floor(seen.position.y + box.left_top.y), math.ceil(seen.position.y + box.right_bottom.y) - 1 do
        for x = math.floor(seen.position.x + box.left_top.x), math.ceil(seen.position.x + box.right_bottom.x) - 1 do
          draw(x, y, "X")
        end
      end
    end
    local rows = {}
    for y = 1, height do
      for x = 1, width do
        if (x == 1 or (left + x - 1) % 32 == 0) and not link.on_map(force, surface, { x = left + x - 1, y = top + y - 1 }) then
          for blank = x, math.min(width, x + 31 - (left + x - 1) % 32) do
            grid[y][blank] = "?"
          end
        end
      end
      rows[y] = table.concat(grid[y])
    end
    return { left = left, top = top, rows = rows, ore = some(ore) }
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
