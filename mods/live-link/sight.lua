-- What the map shows. Structures of others are drawn on it as they were when last looked at, their units only while
-- somebody looks. The game keeps no such list for a script, so the mod does (storage.seen, by chunk): what the
-- character sees, what a radar sees around itself, and each sector a radar scans. While a fair run is on, whatever
-- reads the world is held to that, and to ground that is on the map at all.

return function(link)
  local object_name = link.object_name
  local SIGHT_CHUNKS = 3
  local LASTING = { "unit-spawner", "turret" }

  local function key_of(surface, cx, cy)
    return surface.index .. ":" .. cx .. "," .. cy
  end

  local function chunk_of(position)
    return math.floor((position.x or position[1]) / 32), math.floor((position.y or position[2]) / 32)
  end

  -- Whether a place is on the map: drawn, or seen and waiting to be drawn.
  link.on_map = function(force, surface, position)
    local cx, cy = chunk_of(position)
    return force.is_chunk_charted(surface, { cx, cy }) or force.is_chunk_requested_for_charting(surface, { cx, cy })
  end

  -- Writes down what of others stands in an area of chunks, both ends included, in place of what was seen there before.
  link.see = function(force, surface, left, top, right, bottom)
    storage.seen = storage.seen or {}
    for cx = left, right do
      for cy = top, bottom do
        storage.seen[key_of(surface, cx, cy)] = nil
      end
    end
    for _, entity in pairs(surface.find_entities_filtered{ type = LASTING, area = { { left * 32, top * 32 }, { (right + 1) * 32, (bottom + 1) * 32 } } }) do
      local cx, cy = chunk_of(entity.position)
      -- The search also answers what stands outside and reaches in: that is written down with its own chunk.
      if entity.force ~= force and cx >= left and cx <= right and cy >= top and cy <= bottom then
        local key = key_of(surface, cx, cy)
        storage.seen[key] = storage.seen[key] or {}
        table.insert(storage.seen[key], { name = entity.name, type = entity.type, position = entity.position, force_name = entity.force.name, seen_tick = game.tick })
      end
    end
  end

  link.see_around = function(force, surface, position)
    local cx, cy = chunk_of(position)
    link.see(force, surface, cx - SIGHT_CHUNKS, cy - SIGHT_CHUNKS, cx + SIGHT_CHUNKS, cy + SIGHT_CHUNKS)
  end

  -- The chunks somebody looks from: the character's, and those of radars with power. Worked out once a tick.
  local eyes = { tick = -1 }
  local function eyes_of(force, surface)
    if eyes.tick ~= game.tick or eyes.surface ~= surface or eyes.force ~= force then
      eyes = { tick = game.tick, surface = surface, force = force }
      local from = surface.find_entities_filtered{ type = "radar", force = force }
      local character = link.own()
      if character ~= nil and character.surface == surface then
        eyes[1] = { chunk_of(character.position) }
      end
      for _, radar in pairs(from) do
        if radar.status == defines.entity_status.working or radar.status == defines.entity_status.low_power then
          eyes[#eyes + 1] = { chunk_of(radar.position) }
        end
      end
    end
    return eyes
  end

  -- Whether somebody looks at a place now.
  link.in_sight = function(force, surface, position)
    local cx, cy = chunk_of(position)
    if force.is_chunk_visible(surface, { cx, cy }) then
      return true
    end
    for _, eye in ipairs(eyes_of(force, surface)) do
      if math.abs(eye[1] - cx) <= SIGHT_CHUNKS and math.abs(eye[2] - cy) <= SIGHT_CHUNKS then
        return true
      end
    end
    return false
  end

  -- Every ten seconds, what the radars see around themselves.
  link.watch_from_radars = function()
    local character = link.own()
    if character == nil then
      return
    end
    for _, eye in ipairs(eyes_of(character.force, character.surface)) do
      link.see(character.force, character.surface, eye[1] - SIGHT_CHUNKS, eye[2] - SIGHT_CHUNKS, eye[1] + SIGHT_CHUNKS, eye[2] + SIGHT_CHUNKS)
    end
  end

  link.on(defines.events.on_sector_scanned, function(event)
    local at = event.chunk_position
    link.see(event.radar.force, event.radar.surface, at.x, at.y, at.x, at.y)
  end)

  link.on(defines.events.on_chunk_charted, function(event)
    local character = link.own()
    if character ~= nil and event.force == character.force then
      local at = event.position
      link.see(event.force, game.surfaces[event.surface_index], at.x, at.y, at.x, at.y)
    end
  end)

  -- The force a fair run is played by, or nil when none is on: then nothing is hidden.
  local function fair_force()
    if not link.fair() then
      return nil
    end
    local character = link.own()
    return character and character.force or game.forces.player
  end

  -- Whether a place is off the map for whoever plays a fair run.
  link.off_map = function(surface, position)
    local force = fair_force()
    return force ~= nil and not link.on_map(force, surface, position)
  end

  -- Whether an entity is one the map does not show: off it, or somebody else's where nobody looks.
  link.hidden = function(entity)
    local force = fair_force()
    if force == nil or not entity.valid then
      return false
    end
    local whose = entity.force_index
    if whose == force.index then
      return false
    end
    local surface, position = entity.surface, entity.position
    if not link.on_map(force, surface, position) then
      return true
    end
    return whose ~= game.forces.neutral.index and not link.in_sight(force, surface, position)
  end

  local function among(value, asked)
    if asked == nil then
      return true
    end
    if type(asked) ~= "table" then
      return value == asked
    end
    for _, one in pairs(asked) do
      if one == value then
        return true
      end
    end
    return false
  end

  -- What was last seen of others where nobody looks now, in a box and of these names, types and forces. Nothing outside a fair run.
  link.remembered = function(surface, box, asked)
    local force, out = fair_force(), {}
    if force == nil then
      return out
    end
    for cx = math.floor(box.left / 32), math.floor(box.right / 32) do
      for cy = math.floor(box.top / 32), math.floor(box.bottom / 32) do
        local there = (storage.seen or {})[key_of(surface, cx, cy)]
        if there ~= nil and not link.in_sight(force, surface, { x = cx * 32, y = cy * 32 }) then
          for _, one in ipairs(there) do
            if among(one.name, asked.name) and among(one.type, asked.type) and among(one.force_name, asked.force) then
              out[#out + 1] = one
            end
          end
        end
      end
    end
    return out
  end

  -- Whether all of a box is on the map and looked at, for whoever plays a fair run.
  link.looked_at = function(surface, box)
    local force = fair_force()
    if force == nil then
      return true
    end
    for cx = math.floor(box.left / 32), math.floor(box.right / 32) do
      for cy = math.floor(box.top / 32), math.floor(box.bottom / 32) do
        local at = { x = cx * 32, y = cy * 32 }
        if not link.on_map(force, surface, at) or not link.in_sight(force, surface, at) then
          return false
        end
      end
    end
    return true
  end

  -- The ground an entity takes at a place, turned by quarter turns.
  local function box_of(name, position, direction)
    local box = prototypes.entity[name].collision_box
    local left, top, right, bottom = box.left_top.x, box.left_top.y, box.right_bottom.x, box.right_bottom.y
    for _ = 1, math.floor((direction or 0) / 4) do
      left, top, right, bottom = -bottom, left, -top, right
    end
    return { left = position.x + left, top = position.y + top, right = position.x + right, bottom = position.y + bottom }
  end

  -- Whether an entity can stand at a place, as the map shows it to whoever plays a fair run: what was last seen there is in
  -- the way, what has come since where nobody looks is not.
  link.can_place = function(surface, force, name, position, direction, check)
    local free = surface.can_place_entity{ name = name, position = position, direction = direction, force = force, build_check_type = defines.build_check_type[check] }
    if fair_force() == nil then
      return free
    end
    local box = box_of(name, position, direction)
    for _, corner in ipairs({ { box.left, box.top }, { box.right, box.top }, { box.left, box.bottom }, { box.right, box.bottom } }) do
      if link.off_map(surface, corner) then
        return false
      end
    end
    if free then
      for _, one in ipairs(link.remembered(surface, { left = box.left - 8, top = box.top - 8, right = box.right + 8, bottom = box.bottom + 8 }, {})) do
        local its = box_of(one.name, one.position)
        if its.left < box.right and its.right > box.left and its.top < box.bottom and its.bottom > box.top then
          return false
        end
      end
      return true
    end
    local area, layers = { { box.left, box.top }, { box.right, box.bottom } }, prototypes.entity[name].collision_mask.layers
    local unseen = false
    for _, entity in pairs(surface.find_entities_filtered{ area = area, collision_mask = layers }) do
      if not link.hidden(entity) then
        return false
      end
      unseen = true
    end
    return unseen and surface.count_tiles_filtered{ area = area, collision_mask = layers, limit = 1 } == 0
  end

  -- Reading by name ---------------------------------------------------------------------------

  -- Methods of a surface that answer with entities or tiles: those the map does not show are left out.
  local FINDS = {
    find_entities = true, find_entities_filtered = true, find_entity = true, find_enemy_units = true, find_units = true,
    find_nearest_enemy = true, find_nearest_enemy_entity_with_owner = true, find_tiles_filtered = true, get_entities_with_force = true,
  }
  local COUNTS = { count_entities_filtered = "find_entities_filtered", count_tiles_filtered = "find_tiles_filtered" }
  -- Those that tell of one place, given first or as position.
  local PLACES = { get_tile = true, can_place_entity = true, get_pollution = true }
  -- Those that tell of the map's settings, which the game shows.
  local OPEN = { get_map_exchange_string = true, get_starting_area_radius = true }
  -- What a player can learn of another force.
  local OF_OTHERS = { get_evolution_factor = true, get_evolution_factor_by_time = true, get_evolution_factor_by_pollution = true, get_evolution_factor_by_killing_spawners = true, is_enemy = true, is_friend = true, get_friend = true, get_cease_fire = true }

  -- Whether a value is an entity, a group of units or a tile the map does not show.
  link.unseen = function(value)
    local class = object_name(value)
    if class == "LuaEntity" then
      return link.hidden(value)
    elseif class == "LuaCommandable" then
      local force = fair_force()
      return force ~= nil and value.valid and value.force ~= force and not link.in_sight(force, value.surface, value.position)
    elseif class == "LuaTile" then
      return value.valid and link.off_map(value.surface, value.position)
    end
    return false
  end

  local function shown(value)
    if link.unseen(value) then
      return nil
    end
    if type(value) ~= "table" or object_name(value) ~= nil then
      return value
    end
    local out = {}
    for k, one in pairs(value) do
      if type(k) ~= "number" then
        out[k] = one
      elseif not link.unseen(one) then
        out[#out + 1] = one
      end
    end
    return out
  end

  local function refuse(what)
    error("refused: the run " .. storage.run.name .. " is played fairly, and " .. what, 0)
  end

  -- Fails where a fair run asks for something the map does not show.
  link.must_see = function(value)
    if link.unseen(value) then
      refuse("that is not on the map as it was last seen")
    end
  end

  -- Calls a reading method for a fair run, answering no more than the map shows.
  link.call_by_map = function(object, method, args, count)
    link.must_see(object)
    local class = object_name(object)
    local function run(name)
      return object[name](table.unpack(args, 1, count))
    end
    -- What a filter finds and the map shows, up to the filter's limit: the game would count what is hidden towards it.
    local function filtered(name)
      local filter = {}
      for k, one in pairs(args[1] or {}) do
        filter[k] = one
      end
      filter.limit = nil
      local found = shown(object[name](filter))
      for i = #found, (args[1] and args[1].limit or #found) + 1, -1 do
        found[i] = nil
      end
      return found
    end
    if class == "LuaSurface" then
      if COUNTS[method] then
        return table.pack(#filtered(COUNTS[method]))
      elseif method == "find_entities_filtered" or method == "find_tiles_filtered" then
        return table.pack(filtered(method))
      elseif PLACES[method] then
        local at = args[1]
        if type(at) == "number" then
          at = { x = args[1], y = args[2] }
        elseif at.position ~= nil then
          at = at.position
        end
        if link.off_map(object, at) or (method == "can_place_entity" and not link.in_sight(fair_force(), object, at)) then
          refuse("nobody looks at that place")
        end
        return table.pack(run(method))
      elseif not FINDS[method] and not OPEN[method] then
        refuse(method .. " tells of ground whether it is on the map or not")
      end
    elseif class == "LuaForce" and object ~= fair_force() and not OF_OTHERS[method] then
      refuse(method .. " tells of another force what no player sees")
    end
    local answers = table.pack(run(method))
    for i = 1, answers.n do
      answers[i] = shown(answers[i])
    end
    return answers
  end

  -- Whether an event tells of something the map does not show.
  link.unseen_event = function(event)
    if fair_force() == nil then
      return false
    end
    for _, value in pairs(event) do
      if link.unseen(value) then
        return true
      end
    end
    local surface = event.surface_index and game.surfaces[event.surface_index] or event.surface
    local at = event.position and object_name(surface) == "LuaSurface" and event.position
    if at and event.name == defines.events.on_chunk_generated then
      at = { x = at.x * 32, y = at.y * 32 }
    end
    return at and link.off_map(surface, at) or false
  end
end
