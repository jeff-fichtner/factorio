-- Belts, pipes and poles along a route, inserters between two things, and blueprints built by hand.
-- Planning changes nothing: it answers what to place where, and the building is done one entity at a
-- time by the build and revive operations, in reach and from the inventory.

return function(link)
  local OPS = link.OPS
  local describe, position_of, distance = link.describe, link.position_of, link.distance

  local NORTH, EAST, SOUTH, WEST = defines.direction.north, defines.direction.east, defines.direction.south, defines.direction.west
  local STEPS = { { x = 0, y = -1, d = NORTH }, { x = 1, y = 0, d = EAST }, { x = 0, y = 1, d = SOUTH }, { x = -1, y = 0, d = WEST } }
  local OPPOSITE = { [NORTH] = SOUTH, [EAST] = WEST, [SOUTH] = NORTH, [WEST] = EAST }

  local MAX_VISITED = 40000

  local function tile_of(v)
    local p = position_of(v)
    return { x = math.floor(p.x or p[1]), y = math.floor(p.y or p[2]) }
  end

  local function center(tile)
    return { x = tile.x + 0.5, y = tile.y + 0.5 }
  end

  -- Whether something of ours stands on a spot: the game would replace a belt with a belt without a word.
  local function taken(surface, force, at)
    for _, entity in pairs(surface.find_entities_filtered{ position = at, force = force }) do
      if entity.type ~= "character" then
        return true
      end
    end
    return false
  end

  -- A binary heap keyed by cost.
  local function push(heap, node)
    local i = #heap + 1
    heap[i] = node
    while i > 1 do
      local up = math.floor(i / 2)
      if heap[up].f <= heap[i].f then
        break
      end
      heap[up], heap[i] = heap[i], heap[up]
      i = up
    end
  end

  local function pop(heap)
    local top, last = heap[1], #heap
    heap[1] = heap[last]
    heap[last] = nil
    local i, n = 1, last - 1
    while true do
      local l, r, least = 2 * i, 2 * i + 1, i
      if l <= n and heap[l].f < heap[least].f then
        least = l
      end
      if r <= n and heap[r].f < heap[least].f then
        least = r
      end
      if least == i then
        return top
      end
      heap[least], heap[i] = heap[i], heap[least]
      i = least
    end
  end

  -- The cheapest line of tiles from one to another for a belt or pipe, going under what is in the way.
  local function plan_line(surface, force, proto, under, from, to, end_direction)
    local is_pipe = proto.type == "pipe"
    local free = {}
    local function can_place(x, y)
      local key = x .. "," .. y
      if free[key] == nil then
        local at = { x = x + 0.5, y = y + 0.5 }
        local ok = not link.off_map(surface, at) and surface.can_place_entity{ name = proto.name, position = at, force = force, build_check_type = defines.build_check_type.manual }
          and not taken(surface, force, at)
        -- A pipe joins whatever fluid it touches: keep it off its neighbours, but for the two ends.
        if ok and is_pipe and not (x == from.x and y == from.y) and not (x == to.x and y == to.y) then
          for _, step in ipairs(STEPS) do
            for _, near in pairs(surface.find_entities_filtered{ position = { at.x + step.x, at.y + step.y }, force = force }) do
              if near.type ~= "character" and #near.prototype.fluidbox_prototypes > 0 then
                ok = false
              end
            end
          end
        end
        free[key] = ok
      end
      return free[key]
    end
    if not can_place(from.x, from.y) then
      error("the first tile " .. from.x .. "," .. from.y .. " is not free")
    end
    if not can_place(to.x, to.y) then
      error("the last tile " .. to.x .. "," .. to.y .. " is not free")
    end
    local reach = under and under.max_underground_distance or 0
    -- The underground piece of the same kind on a tile, lying along a direction's line, or false.
    local pieces = {}
    local function piece_at(x, y, d)
      local key = x .. "," .. y .. "," .. d % 8
      if pieces[key] == nil then
        local found = surface.find_entities_filtered{ name = under.name, position = { x + 0.5, y + 0.5 }, force = force, limit = 1 }[1]
        pieces[key] = found ~= nil and found.direction % 8 == d % 8 and found or false
      end
      return pieces[key]
    end
    -- Whether a piece goes underground towards a direction.
    local function goes(piece, d)
      if is_pipe then
        return piece.direction == OPPOSITE[d]
      end
      return (piece.belt_to_ground_type == "input") == (piece.direction == d)
    end
    -- How far off the nearest piece on one side is, if it goes underground back this way.
    local function facing(x, y, step)
      for far = 1, reach do
        local piece = piece_at(x + step.x * far, y + step.y * far, step.d)
        if piece then
          return goes(piece, OPPOSITE[step.d]) and far or nil
        end
      end
      return nil
    end
    -- An underground joins the nearest piece that faces it. One set between two that are joined parts them.
    local function parts_a_pair(x, y, step)
      local ahead = facing(x, y, step)
      local behind = ahead and facing(x, y, { x = -step.x, y = -step.y, d = OPPOSITE[step.d] })
      return behind ~= nil and behind ~= false and ahead + behind <= reach
    end
    local best, heap, visited = {}, {}, 0
    local function guess(x, y)
      return math.abs(x - to.x) + math.abs(y - to.y)
    end
    local function visit(x, y, d, g, parent, hop)
      -- after_hop: an underground's end is spoken for, so the next step goes straight on.
      local key = x .. "," .. y .. "," .. d .. (hop and "h" or "")
      if best[key] == nil or g < best[key] - 1e-9 then
        best[key] = g
        push(heap, { x = x, y = y, d = d, g = g, f = g + guess(x, y), parent = parent, hop = hop, key = key })
      end
    end
    for _, step in ipairs(STEPS) do
      visit(from.x, from.y, step.d, 0, nil, nil)
    end
    while #heap > 0 do
      local node = pop(heap)
      if node.g <= best[node.key] + 1e-9 then
        visited = visited + 1
        if visited > MAX_VISITED then
          return nil, "too far or too winding: gave up after " .. MAX_VISITED .. " tiles"
        end
        if node.x == to.x and node.y == to.y and (end_direction == nil or is_pipe or node.d == end_direction or not node.hop) then
          return node
        end
        for _, step in ipairs(STEPS) do
          local straight = step.d == node.d
          if OPPOSITE[step.d] ~= node.d and (straight or not node.hop) then
            local x, y = node.x + step.x, node.y + step.y
            if can_place(x, y) then
              visit(x, y, step.d, node.g + (straight and 1 or 1.2), node, nil)
            end
            -- An underground goes in where the line stands now, so that tile must not be one's end already.
            if straight and not node.hop and reach > 0 and not parts_a_pair(node.x, node.y, step) then
              for far = 2, reach do
                local ux, uy = node.x + step.x * far, node.y + step.y * far
                if piece_at(ux - step.x, uy - step.y, step.d) then
                  break
                end
                if can_place(ux, uy) and not parts_a_pair(ux, uy, step) then
                  visit(ux, uy, step.d, node.g + far + 4, node, far)
                end
              end
            end
          end
        end
      end
    end
    return nil, "no way through"
  end

  local function line_entities(node, proto, under, end_direction)
    local nodes = {}
    while node ~= nil do
      table.insert(nodes, 1, node)
      node = node.parent
    end
    local is_pipe = proto.type == "pipe"
    local out = {}
    for i, n in ipairs(nodes) do
      local after = nodes[i + 1]
      local position = center(n)
      -- A belt points to the next tile of the line; the last one goes on as it came, or as asked.
      local direction = after and after.d or end_direction or n.d
      if n.hop then
        out[i] = { name = under.name, position = position, direction = n.d, type = not is_pipe and "output" or nil }
      elseif after ~= nil and after.hop then
        out[i] = { name = under.name, position = position, direction = is_pipe and OPPOSITE[after.d] or after.d, type = not is_pipe and "input" or nil }
      else
        out[i] = { name = proto.name, position = position, direction = is_pipe and NORTH or direction }
      end
    end
    return out
  end

  -- Poles from one place to another, each within wire reach of the one before it.
  local function plan_poles(surface, force, proto, from, to)
    local wire, supply = proto.get_max_wire_distance(), proto.get_supply_area_distance()
    local size = proto.tile_width % 2 == 1 and 0.5 or 0
    local function place_near(at, within, of)
      local best, far = nil, math.huge
      local r = math.ceil(wire)
      for dx = -r, r do
        for dy = -r, r do
          local p = { x = math.floor(at.x) + dx + size, y = math.floor(at.y) + dy + size }
          local d = distance(p, of)
          if d < far and distance(p, at) <= within and not link.off_map(surface, p)
            and surface.can_place_entity{ name = proto.name, position = p, force = force, build_check_type = defines.build_check_type.manual }
            and not taken(surface, force, p) then
            best, far = p, d
          end
        end
      end
      return best, far
    end
    local out = {}
    local at, reach = from, wire
    -- A pole already standing at the start is where the wire comes from.
    local start = surface.find_entities_filtered{ position = from, radius = 1, type = "electric-pole", force = force, limit = 1 }[1]
    if start ~= nil then
      -- A wire is as long as the shorter-reaching of its two poles allows.
      at, reach = start.position, math.min(wire, start.prototype.get_max_wire_distance())
    else
      local first = place_near(from, supply + 1, from)
      if first == nil then
        error("no free tile for a pole at the start")
      end
      out[1] = { name = proto.name, position = first, direction = NORTH }
      at = first
    end
    while math.max(math.abs(at.x - to.x), math.abs(at.y - to.y)) > supply do
      local next_at, far = place_near(at, reach, to)
      if next_at == nil or far >= distance(at, to) - 0.1 then
        return nil, "no free tile for the next pole after " .. at.x .. "," .. at.y
      end
      out[#out + 1] = { name = proto.name, position = next_at, direction = NORTH }
      at, reach = next_at, wire
      if #out > 500 then
        return nil, "more than 500 poles"
      end
    end
    return out
  end

  local function with_items(entities)
    for _, e in ipairs(entities) do
      e.item = link.item_for(e.name)
    end
    return entities
  end

  OPS.route = function(request)
    local body = link.body(request)
    local surface, force = body.surface, body.force
    local item = prototypes.item[request.item]
    local proto = item and item.place_result
    if proto == nil then
      error(tostring(request.item) .. " is not an item that is placed")
    end
    if proto.type == "electric-pole" then
      local poles, why = plan_poles(surface, force, proto, position_of(request.from), position_of(request.to))
      if poles == nil then
        error(why)
      end
      return { entities = with_items(poles) }
    end
    local under = nil
    if proto.type == "transport-belt" then
      under = proto.related_underground_belt
    elseif proto.type == "pipe" then
      under = prototypes.entity["pipe-to-ground"]
    else
      error(request.item .. " is not a belt, a pipe or a pole")
    end
    if request.underground == false then
      under = nil
    end
    local node, why = plan_line(surface, force, proto, under, tile_of(request.from), tile_of(request.to), request.end_direction)
    if node == nil then
      error("no route for " .. request.item .. ": " .. why)
    end
    return { entities = with_items(line_entities(node, proto, under, request.end_direction)) }
  end

  -- Inserters --------------------------------------------------------------------------------

  local function turn(v, direction)
    local x, y = v.x or v[1], v.y or v[2]
    for _ = 1, direction / 4 do
      x, y = -y, x
    end
    return { x = x, y = y }
  end

  local function area_of(v)
    local object = link.resolve(v)
    if link.object_name(object) == "LuaEntity" then
      return object.bounding_box, object
    end
    local tile = tile_of(v)
    return { left_top = { x = tile.x, y = tile.y }, right_bottom = { x = tile.x + 1, y = tile.y + 1 } }, nil
  end

  local function inside(p, box)
    return p.x > box.left_top.x - 0.05 and p.x < box.right_bottom.x + 0.05 and p.y > box.left_top.y - 0.05 and p.y < box.right_bottom.y + 0.05
  end

  -- Where an inserter stands, and which way it faces, to take from one thing and put into another.
  OPS.plan_inserter = function(request)
    local body = link.body(request)
    local surface, force = body.surface, body.force
    local item = prototypes.item[request.item or "inserter"]
    local proto = item and item.place_result
    if proto == nil or proto.type ~= "inserter" then
      error(tostring(request.item) .. " is not an inserter")
    end
    local from, to = area_of(request.from), area_of(request.to)
    local reach = math.ceil(math.max(math.abs(proto.inserter_pickup_position.y or proto.inserter_pickup_position[2]), 1))
    local best, far = nil, math.huge
    local middle = { x = (from.left_top.x + from.right_bottom.x + to.left_top.x + to.right_bottom.x) / 4, y = (from.left_top.y + from.right_bottom.y + to.left_top.y + to.right_bottom.y) / 4 }
    for x = math.floor(from.left_top.x) - reach, math.ceil(from.right_bottom.x) + reach do
      for y = math.floor(from.left_top.y) - reach, math.ceil(from.right_bottom.y) + reach do
        local at = { x = x + 0.5, y = y + 0.5 }
        for _, step in ipairs(STEPS) do
          local pickup, drop = turn(proto.inserter_pickup_position, step.d), turn(proto.inserter_drop_position, step.d)
          if inside({ x = at.x + pickup.x, y = at.y + pickup.y }, from) and inside({ x = at.x + drop.x, y = at.y + drop.y }, to)
            and distance(at, middle) < far
            and surface.can_place_entity{ name = proto.name, position = at, direction = step.d, force = force, build_check_type = defines.build_check_type.manual }
            and not taken(surface, force, at) then
            best, far = { name = proto.name, position = at, direction = step.d, item = item.name }, distance(at, middle)
          end
        end
      end
    end
    if best == nil then
      error("no free tile where " .. item.name .. " reaches from one to the other: they must be " .. (2 * reach - 1) .. " tile(s) apart, in line")
    end
    return { entities = { best } }
  end

  -- Blueprints ------------------------------------------------------------------------------

  local function with_blueprint(text, use)
    local inventory = game.create_inventory(1)
    local ok, result = pcall(function()
      local stack = inventory[1]
      stack.set_stack{ name = "blueprint" }
      if text ~= nil then
        local read = stack.import_stack(text)
        if read ~= 0 or not stack.is_blueprint or not stack.is_blueprint_setup() then
          error("the string could not be read as one blueprint (import result " .. read .. ")")
        end
      end
      return use(stack)
    end)
    inventory.destroy()
    if not ok then
      error(result, 0)
    end
    return result
  end

  OPS.blueprint = function(request)
    local body = link.body(request)
    local surface, force = body.surface, body.force
    if request.action == "copy" then
      return with_blueprint(nil, function(stack)
        stack.create_blueprint{ surface = surface, force = force, area = request.area }
        if not stack.is_blueprint_setup() then
          error("nothing of ours in that area")
        end
        return { blueprint = stack.export_stack(), entities = stack.get_blueprint_entity_count() }
      end)
    end
    return with_blueprint(request.blueprint, function(stack)
      local needs = {}
      for _, item in pairs(stack.cost_to_build) do
        needs[item.name] = (needs[item.name] or 0) + item.count
      end
      if request.action == "read" then
        local entities = {}
        for i, e in pairs(stack.get_blueprint_entities() or {}) do
          entities[i] = { name = e.name, position = e.position, direction = e.direction, recipe = e.recipe }
        end
        return { needs = needs, entities = entities }
      end
      local at = position_of(request.position)
      if not link.on_map(force, surface, at) then
        error("that place is not on the map yet")
      end
      local ghosts = stack.build_blueprint{ surface = surface, force = force, position = at, direction = request.direction or NORTH, build_mode = request.over_trees and defines.build_mode.forced or defines.build_mode.normal }
      if #ghosts == 0 then
        error("nothing was placed: something is in the way (over_trees marks trees and rocks for removal and places the rest)")
      end
      local placed = {}
      for i, ghost in pairs(ghosts) do
        placed[i] = { name = ghost.type == "entity-ghost" and ghost.ghost_name or ghost.name, position = ghost.position }
      end
      return { placed = placed, of = stack.get_blueprint_entity_count(), needs = needs }
    end)
  end

  -- The ghosts near a place, nearest first, with the item each needs.
  OPS.ghosts = function(request)
    local body = link.body(request)
    local near = request.near and position_of(request.near) or body.position
    local out = {}
    for _, ghost in pairs(body.surface.find_entities_filtered{ type = "entity-ghost", position = near, radius = request.radius or 50, force = body.force }) do
      local item = ghost.ghost_prototype.items_to_place_this[1]
      out[#out + 1] = { ["$handle"] = link.remember(ghost), name = ghost.ghost_name, position = ghost.position, item = item.name, count = item.count, far = distance(near, ghost.position) }
    end
    table.sort(out, function(a, b) return a.far < b.far end)
    return { ghosts = out }
  end

  -- Builds a ghost by hand: the item is used up, and what the ghost asks for (modules, fuel) is put in as far
  -- as the inventory has it.
  OPS.revive = function(request)
    local body, ghost = link.body(request), link.entity_of(request.entity, "ghost")
    if ghost.type ~= "entity-ghost" then
      error(ghost.name .. " is not a ghost")
    end
    local item = ghost.ghost_prototype.items_to_place_this[1]
    if distance(body.position, ghost.position) > body.build_distance + 1 then
      error("the ghost of " .. ghost.ghost_name .. " is out of reach")
    end
    if body.get_item_count(item.name) < item.count then
      error("not enough in the inventory: short " .. item.count - body.get_item_count(item.name) .. " " .. item.name)
    end
    local name, position = ghost.ghost_name, ghost.position
    local collided, built, proxy = ghost.revive{ raise_revive = true }
    if built == nil then
      error(name .. " cannot be built at " .. position.x .. "," .. position.y .. ": something is in the way")
    end
    body.remove_item{ name = item.name, count = item.count }
    link.give_back(body, collided)
    local missing = {}
    if proxy ~= nil and proxy.valid then
      for _, wanted in pairs(proxy.item_requests) do
        local have = math.min(wanted.count, body.get_item_count(wanted.name))
        local put = have > 0 and built.insert{ name = wanted.name, count = have, quality = wanted.quality } or 0
        if put > 0 then
          body.remove_item{ name = wanted.name, count = put, quality = wanted.quality }
        end
        if put < wanted.count then
          missing[wanted.name] = (missing[wanted.name] or 0) + wanted.count - put
        end
      end
      proxy.destroy()
    end
    return { built = describe(built, 1), missing = missing }
  end
end
