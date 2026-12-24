-- What a player does with their hands, for the character that acts (link.body): in reach, from its own
-- inventory, at the game's own speeds. Where the game has a player-only way (repairing, throwing), a
-- character without a player does the same thing at the same cost, range and rate.

return function(link)
  local OPS, STEP = link.OPS, link.STEP
  local describe, resolve, position_of = link.describe, link.resolve, link.position_of
  local distance, finish, new_task = link.distance, link.finish, link.new_task

  local function entity_of(value, what)
    local entity = resolve(value)
    if link.object_name(entity) == "LuaEntity" then
      if not entity.valid then
        error("the " .. (what or "entity") .. " is gone")
      end
      return entity
    end
    error((what or "entity") .. " must be a handle to an entity (see find)")
  end

  local function in_reach(body, entity)
    if not body.can_reach_entity(entity) then
      error(entity.name .. " at " .. entity.position.x .. "," .. entity.position.y .. " is out of reach: " ..
        string.format("%.1f", distance(body.position, entity.position)) .. " tiles away, reach is " .. body.reach_distance)
    end
  end

  -- The inventories of an entity by the game's names for them, without the prefix of the kind of machine:
  -- fuel, burnt_result, input, output, modules, ammo, trunk, chest, ...
  local function inventories(entity)
    local out = {}
    for i = 1, entity.get_max_inventory_index() or 0 do
      local inventory = entity.get_inventory(i)
      if inventory ~= nil then
        local name = entity.get_inventory_name(i) or tostring(i)
        out[#out + 1] = { index = i, name = name, inventory = inventory }
      end
    end
    return out
  end

  local function inventory_named(entity, slot)
    local names = {}
    for _, entry in ipairs(inventories(entity)) do
      if entry.name == slot or string.sub(entry.name, -#slot - 1) == "_" .. slot then
        return entry.inventory
      end
      names[#names + 1] = entry.name
    end
    error(entity.name .. " has no inventory " .. slot .. "; it has: " .. table.concat(names, ", "))
  end

  local function counts(inventory)
    local out = {}
    for _, item in pairs(inventory.get_contents()) do
      out[item.name] = (out[item.name] or 0) + item.count
    end
    return out
  end

  -- Moves up to count of an item from one inventory into a target that takes stacks, whole stacks where it can,
  -- so ammunition, damage and equipment go along.
  local function move(from, target, name, count)
    local moved = 0
    for i = 1, #from do
      local stack = from[i]
      if moved >= count then
        break
      end
      if stack.valid_for_read and stack.name == name then
        local want = math.min(stack.count, count - moved)
        local given
        if want == stack.count then
          given = target.insert(stack)
        else
          given = target.insert{ name = name, count = want, quality = stack.quality }
        end
        if given > 0 then
          stack.count = stack.count - given
          moved = moved + given
        end
        if given < want then
          break
        end
      end
    end
    return moved
  end

  link.inventories, link.inventory_named, link.move, link.counts, link.in_reach, link.entity_of = inventories, inventory_named, move, counts, in_reach, entity_of

  local CARRIED = { "character_main", "character_ammo", "character_guns" }

  OPS.put = function(request)
    local body, entity = link.body(request), entity_of(request.entity)
    in_reach(body, entity)
    local target = request.slot ~= nil and inventory_named(entity, request.slot) or entity
    local put, refused = {}, {}
    for name, count in pairs(request.items) do
      if prototypes.item[name] == nil then
        error("no item named " .. name)
      end
      if body.get_item_count(name) < count then
        error("not enough in the inventory: " .. body.get_item_count(name) .. " " .. name .. ", not " .. count)
      end
    end
    for name, count in pairs(request.items) do
      local moved = 0
      for _, inventory_name in ipairs(CARRIED) do
        local from = body.get_inventory(defines.inventory[inventory_name])
        if from ~= nil and moved < count then
          moved = moved + move(from, target, name, count - moved)
        end
      end
      put[name] = moved
      if moved < count then
        refused[name] = count - moved
      end
    end
    return { put = put, not_taken = refused, entity = entity.name }
  end

  OPS.take = function(request)
    local body, entity = link.body(request), entity_of(request.entity)
    in_reach(body, entity)
    local sources = {}
    if request.slot ~= nil then
      sources[1] = inventory_named(entity, request.slot)
    elseif request.items ~= nil then
      for _, entry in ipairs(inventories(entity)) do
        sources[#sources + 1] = entry.inventory
      end
    else
      -- With nothing named: what a machine made, or everything a chest, wreck or corpse holds.
      sources[1] = entity.get_output_inventory()
      sources[#sources + 1] = entity.get_burnt_result_inventory()
      if #sources == 0 then
        for _, entry in ipairs(inventories(entity)) do
          sources[#sources + 1] = entry.inventory
        end
      end
    end
    local taken, left = {}, {}
    local function take(from, name, count)
      local moved = move(from, body, name, count)
      if moved > 0 then
        taken[name] = (taken[name] or 0) + moved
      end
      return moved
    end
    if request.items ~= nil then
      for name, count in pairs(request.items) do
        local moved = 0
        for _, from in ipairs(sources) do
          moved = moved + take(from, name, count - moved)
        end
        if moved < count then
          left[name] = count - moved
        end
      end
    else
      for _, from in ipairs(sources) do
        for name, count in pairs(counts(from)) do
          local moved = take(from, name, count)
          if moved < count then
            left[name] = (left[name] or 0) + count - moved
          end
        end
      end
    end
    return { taken = taken, not_taken = left, entity = entity.name }
  end

  -- Settings a player has in a building's window ---------------------------------------------

  local function known_recipe(force, name)
    local recipe = force.recipes[name]
    if recipe == nil then
      error("no recipe named " .. name)
    end
    if not recipe.enabled then
      error("the recipe " .. name .. " is not researched yet")
    end
    return recipe
  end

  link.known_recipe = known_recipe

  -- Items a change pushes out of a building go to the character, and what does not fit falls at its feet.
  local function give_back(body, items)
    for _, item in pairs(items or {}) do
      local given = body.insert{ name = item.name, count = item.count, quality = item.quality }
      if given < item.count then
        body.surface.spill_item_stack{ position = body.position, stack = { name = item.name, count = item.count - given, quality = item.quality } }
      end
    end
  end

  link.give_back = give_back

  link.set_recipe = function(body, entity, name)
    local recipe = known_recipe(entity.force, name)
    local categories = entity.prototype.crafting_categories
    if categories == nil then
      error(entity.name .. " takes no recipe")
    end
    local makes = false
    for category in pairs(categories) do
      makes = makes or recipe.has_category(category)
    end
    if not makes then
      error(entity.name .. " cannot make " .. name .. ": it makes " .. table.concat(recipe.categories, "/") .. " recipes elsewhere")
    end
    give_back(body, entity.set_recipe(name))
  end

  local SETTINGS = {}

  SETTINGS.recipe = function(body, entity, value)
    link.set_recipe(body, entity, value)
  end

  SETTINGS.filters = function(_, entity, value)
    if entity.type == "splitter" then
      entity.splitter_filter = value[1]
      return
    end
    local slots = entity.filter_slot_count
    if slots == 0 then
      error(entity.name .. " has no filters")
    end
    if #value > slots then
      error(entity.name .. " has " .. slots .. " filter slots")
    end
    if entity.type == "inserter" then
      entity.use_filters = #value > 0
    end
    for i = 1, slots do
      entity.set_filter(i, value[i])
    end
  end

  SETTINGS.filter_mode = function(_, entity, value)
    entity.inserter_filter_mode = value
  end

  SETTINGS.stack_size = function(_, entity, value)
    entity.inserter_stack_size_override = value
  end

  SETTINGS.input_priority = function(_, entity, value)
    entity.splitter_input_priority = value
  end

  SETTINGS.output_priority = function(_, entity, value)
    entity.splitter_output_priority = value
  end

  -- Slots of a chest that take items: the red bar. 0 leaves all of them open.
  SETTINGS.open_slots = function(_, entity, value)
    local inventory = entity.get_inventory(defines.inventory.chest)
    if inventory == nil or not inventory.supports_bar() then
      error(entity.name .. " has no slot limit")
    end
    if value == 0 then
      inventory.set_bar()
    else
      inventory.set_bar(value + 1)
    end
  end

  SETTINGS.requests = function(_, entity, value)
    local point = entity.get_requester_point()
    if point == nil then
      error(entity.name .. " makes no logistic requests")
    end
    local section = point.get_section(1) or point.add_section()
    for i = 1, section.filters_count do
      section.clear_slot(i)
    end
    local i = 0
    for name, count in pairs(value) do
      i = i + 1
      section.set_slot(i, { value = { type = "item", name = name, quality = "normal", comparator = "=" }, min = count })
    end
  end

  OPS.configure = function(request)
    local body, entity = link.body(request), entity_of(request.entity)
    in_reach(body, entity)
    if request.copy_from ~= nil then
      local source = entity_of(request.copy_from, "copy_from")
      if source.force ~= entity.force then
        error("copy_from belongs to someone else")
      end
      give_back(body, entity.copy_settings(source))
    end
    for name, value in pairs(request.settings or {}) do
      if SETTINGS[name] == nil then
        error("no setting " .. name)
      end
      SETTINGS[name](body, entity, value)
    end
    return link.inspect(body, entity)
  end

  OPS.rotate = function(request)
    local body, entity = link.body(request), entity_of(request.entity)
    in_reach(body, entity)
    if request.direction == nil then
      if not entity.rotate{ reverse = request.reverse or false } then
        error(entity.name .. " does not turn")
      end
    else
      for _ = 1, 8 do
        if entity.direction == request.direction then
          break
        end
        if not entity.rotate() then
          error(entity.name .. " does not turn")
        end
      end
      if entity.direction ~= request.direction then
        error(entity.name .. " cannot face " .. request.direction)
      end
    end
    return { entity = entity.name, direction = entity.direction }
  end

  -- Things on the ground --------------------------------------------------------------------

  OPS.pick_up = function(request)
    local task = new_task("pick_up", link.actor(request))
    task.before = task.actor.get_item_count()
    task.last_gain = game.tick
    task.had = task.before
    return { task = task.id }
  end

  -- Holds the pick-up key where it stands, until a second passes with nothing more to pick up.
  STEP.pick_up = function(task, body)
    body.picking_state = true
    local have = body.get_item_count()
    if have ~= task.had then
      task.had, task.last_gain = have, game.tick
    elseif game.tick - task.last_gain > 60 then
      body.picking_state = false
      finish(task, "done", { gained = have - task.before })
    end
  end

  -- Wearing and wielding --------------------------------------------------------------------

  local function main_stack(body, name)
    local stack = body.get_main_inventory().find_item_stack(name)
    if stack == nil then
      error("no " .. name .. " in the main inventory" .. (body.get_item_count(name) > 0 and ": it is worn or loaded already" or ""))
    end
    return stack
  end

  local function swap_into(body, stack, inventory, slot)
    if slot == nil then
      local _, empty = inventory.find_empty_stack(stack.name)
      slot = empty or 1
    end
    if inventory[slot] == nil then
      error("no slot " .. slot)
    end
    if not inventory[slot].swap_stack(stack) then
      error(stack.name .. " does not go in slot " .. slot)
    end
    return slot
  end

  OPS.equip = function(request)
    local body = link.actor(request)
    if request.gun ~= nil then
      local guns = body.get_inventory(defines.inventory.character_guns)
      if request.gun > #guns or not guns[request.gun].valid_for_read then
        error("no gun in slot " .. request.gun)
      end
      body.selected_gun_index = request.gun
    end
    if request.item ~= nil then
      local stack = main_stack(body, request.item)
      local proto = stack.prototype
      if proto.type == "armor" then
        swap_into(body, stack, body.get_inventory(defines.inventory.character_armor), 1)
      elseif proto.type == "gun" then
        swap_into(body, stack, body.get_inventory(defines.inventory.character_guns), request.slot)
      elseif proto.type == "ammo" then
        swap_into(body, stack, body.get_inventory(defines.inventory.character_ammo), request.slot)
      elseif proto.place_as_equipment_result ~= nil then
        local target = body
        if request.vehicle ~= nil then
          target = entity_of(request.vehicle, "vehicle")
          in_reach(body, target)
        end
        if target.grid == nil then
          error("nothing worn has an equipment grid")
        end
        if target.grid.put{ name = proto.place_as_equipment_result.name } == nil then
          error("no room in the equipment grid for " .. request.item)
        end
        stack.count = stack.count - 1
      else
        error(request.item .. " is not armour, a gun, ammunition or equipment")
      end
    end
    local grid = body.grid
    return {
      armor = counts(body.get_inventory(defines.inventory.character_armor)), guns = counts(body.get_inventory(defines.inventory.character_guns)),
      ammo = counts(body.get_inventory(defines.inventory.character_ammo)), selected_gun = body.selected_gun_index,
      equipment = grid and grid.get_contents() or nil,
    }
  end

  -- Capsules --------------------------------------------------------------------------------

  -- The projectile a thrown capsule makes: the first one its action delivers.
  local function projectile_of(action)
    for _, part in pairs(action or {}) do
      for _, delivery in pairs(part.action_delivery or {}) do
        if delivery.type == "projectile" then
          return delivery.projectile, delivery.starting_speed
        end
      end
    end
    return nil
  end

  OPS.use_item = function(request)
    local body = link.actor(request)
    local stack = main_stack(body, request.item)
    local action = stack.prototype.capsule_action
    if action == nil then
      error(request.item .. " is not used by hand: it is not a capsule")
    end
    local attack = action.attack_parameters
    storage.used = storage.used or {}
    if game.tick - (storage.used[request.item] or -1000) < attack.cooldown then
      error(request.item .. " cannot be used again yet: once every " .. attack.cooldown .. " ticks")
    end
    if action.type == "use-on-self" then
      local healed = 0
      for _, part in pairs(attack.ammo_type.action) do
        for _, delivery in pairs(part.action_delivery or {}) do
          for _, effect in pairs(delivery.target_effects or {}) do
            if effect.type == "damage" and effect.damage.amount < 0 then
              healed = healed - effect.damage.amount
            end
          end
        end
      end
      if healed == 0 then
        error(request.item .. " does nothing this can do for a character")
      end
      body.health = math.min(body.max_health, body.health + healed)
      stack.count = stack.count - 1
      storage.used[request.item] = game.tick
      return { used = request.item, health = body.health }
    end
    if action.type ~= "throw" and action.type ~= "destroy-cliffs" then
      error(request.item .. " works through a remote (" .. action.type .. "), which this does not do")
    end
    if request.position == nil then
      error("throwing " .. request.item .. " needs a position")
    end
    local at = position_of(request.position)
    if distance(body.position, at) > attack.range then
      error("too far to throw: " .. string.format("%.1f", distance(body.position, at)) .. " tiles, the range is " .. attack.range)
    end
    local projectile, speed = projectile_of(attack.ammo_type.action)
    if projectile == nil then
      error(request.item .. " throws nothing this knows how to throw")
    end
    body.surface.create_entity{ name = projectile, position = body.position, target = at, source = body, speed = speed, force = body.force, cause = body }
    stack.count = stack.count - 1
    storage.used[request.item] = game.tick
    return { used = request.item, at = at, left = body.get_item_count(request.item) }
  end

  -- Fighting -------------------------------------------------------------------------------

  local function gun_range(body)
    local index = body.selected_gun_index
    local gun = body.get_inventory(defines.inventory.character_guns)[index]
    local ammo = body.get_inventory(defines.inventory.character_ammo)[index]
    if not gun.valid_for_read then
      return nil, "no gun in slot " .. index
    end
    if not ammo.valid_for_read then
      return nil, "no ammunition in slot " .. index
    end
    return gun.prototype.attack_parameters.range
  end

  OPS.fight = function(request)
    local body = link.actor(request)
    local range, why = gun_range(body)
    if range == nil then
      error(why)
    end
    local task = new_task("fight", body)
    task.radius = request.radius or 30
    task.center = request.position and position_of(request.position) or body.position
    task.stop_health = request.stop_health or 80
    task.hold = request.hold or false
    task.quiet = 0
    return { task = task.id }
  end

  local function stand_down(body)
    body.walking_state = { walking = false, direction = defines.direction.north }
    if body.valid then
      body.shooting_state = { state = defines.shooting.not_shooting, position = body.position }
    end
  end

  -- The nearest enemy the map shows.
  local function nearest_seen(surface, force, position, radius)
    local found = surface.find_nearest_enemy{ position = position, max_distance = radius, force = force }
    if found == nil or not link.hidden(found) then
      return found
    end
    local best, near = nil, math.huge
    for _, entity in pairs(surface.find_entities_filtered{ position = position, radius = radius, force = "enemy", is_military_target = true }) do
      local d = distance(entity.position, position)
      if d < near and not link.hidden(entity) then
        best, near = entity, d
      end
    end
    return best
  end

  STEP.fight = function(task, body)
    if body.health < task.stop_health then
      stand_down(body)
      finish(task, "stopped", { reason = "hurt", health = body.health, position = body.position })
      return
    end
    if task.target == nil or not task.target.valid or game.tick % 15 == 0 then
      local found = nearest_seen(body.surface, body.force, body.position, task.radius)
      if found == nil or distance(found.position, task.center) > task.radius then
        -- None near the character: the nearest to the middle of the area is walked to.
        found = nearest_seen(body.surface, body.force, task.center, task.radius)
      end
      if found ~= task.target then
        task.route, task.asked = nil, nil
      end
      task.target = found
    end
    local target = task.target
    if target == nil then
      stand_down(body)
      task.quiet = task.quiet + 1
      if task.quiet > 60 then
        finish(task, "done", { reason = "no enemy left within " .. task.radius, health = body.health })
      end
      return
    end
    task.quiet = 0
    local range, why = gun_range(body)
    if range == nil then
      stand_down(body)
      finish(task, "stopped", { reason = why, health = body.health, enemy = target.name, position = target.position })
      return
    end
    if distance(body.position, target.position) <= range - 1 then
      body.walking_state = { walking = false, direction = defines.direction.north }
      body.shooting_state = { state = defines.shooting.shooting_enemies, position = target.position }
      return
    end
    body.shooting_state = { state = defines.shooting.not_shooting, position = target.position }
    if task.hold then
      return
    end
    if task.route == nil then
      if task.asked == nil then
        link.ask_path(task, body, target.position, range - 3)
      elseif game.tick - task.asked.tick > 600 then
        finish(task, "failed", { reason = "no way to " .. target.name, position = target.position })
      end
      return
    end
    if link.follow(task, body) ~= "walking" then
      task.route, task.asked = nil, nil
    end
  end

  -- Leaves nothing pressed when a task is stopped.
  link.let_go = function(body)
    body.walking_state = { walking = false, direction = defines.direction.north }
    body.mining_state = { mining = false }
    body.picking_state = false
    body.shooting_state = { state = defines.shooting.not_shooting, position = body.position }
    if body.vehicle ~= nil then
      body.riding_state = { acceleration = defines.riding.acceleration.nothing, direction = defines.riding.direction.straight }
    end
  end

  -- Repairing -------------------------------------------------------------------------------

  OPS.repair = function(request)
    local body, entity = link.actor(request), entity_of(request.entity)
    in_reach(body, entity)
    if entity.health == nil then
      error(entity.name .. " has no health to repair")
    end
    if entity.health >= entity.max_health then
      return { done = true, health = entity.health }
    end
    local found = nil
    for name in pairs(prototypes.get_item_filtered{ { filter = "type", type = "repair-tool" } }) do
      if body.get_item_count(name) > 0 then
        found = name
      end
    end
    if found == nil then
      error("no repair pack in the inventory")
    end
    -- One pair of hands: a new repair takes over from the one under way.
    for _, other in pairs(storage.tasks) do
      if other.kind == "repair" and other.status == "running" and other.actor == body then
        finish(other, "cancelled")
      end
    end
    local task = new_task("repair", body)
    task.entity, task.tool = entity, found
    return { task = task.id }
  end

  STEP.repair = function(task, body)
    local entity = task.entity
    if not entity.valid then
      finish(task, "failed", "it is gone")
      return
    end
    if entity.health >= entity.max_health then
      finish(task, "done", { health = entity.health, packs_left = body.get_item_count(task.tool) })
      return
    end
    if not body.can_reach_entity(entity) then
      finish(task, "failed", { reason = "out of reach", health = entity.health })
      return
    end
    local stack = body.get_main_inventory().find_item_stack(task.tool)
    if stack == nil then
      finish(task, "stopped", { reason = "out of repair packs", health = entity.health })
      return
    end
    -- As measured on a player repairing: speed times the building's modifier each tick, for one durability.
    entity.health = math.min(entity.max_health, entity.health + stack.prototype.speed * entity.prototype.repair_speed_modifier)
    stack.drain_durability(1)
  end

  -- Driving --------------------------------------------------------------------------------

  OPS.enter = function(request)
    local body, vehicle = link.actor(request), entity_of(request.vehicle, "vehicle")
    if body.vehicle ~= nil then
      error("already in a " .. body.vehicle.name)
    end
    local far = body.prototype.enter_vehicle_distance
    local box = vehicle.bounding_box
    local dx = math.max(box.left_top.x - body.position.x, 0, body.position.x - box.right_bottom.x)
    local dy = math.max(box.left_top.y - body.position.y, 0, body.position.y - box.right_bottom.y)
    if math.sqrt(dx * dx + dy * dy) > far then
      error("too far from the " .. vehicle.name .. " to get in: within " .. far .. " tiles")
    end
    if vehicle.get_driver() ~= nil then
      error("someone is driving the " .. vehicle.name)
    end
    vehicle.set_driver(body)
    if body.vehicle == nil then
      error("the " .. vehicle.name .. " cannot be driven")
    end
    return { driving = vehicle.name, position = vehicle.position }
  end

  OPS.leave = function(request)
    local body = link.actor(request)
    if body.vehicle == nil then
      error("not in a vehicle")
    end
    if math.abs(body.vehicle.speed or 0) > 0.05 then
      error("the " .. body.vehicle.name .. " is still moving: drive somewhere and stop first")
    end
    body.driving = false
    return { position = body.position }
  end

  OPS.drive = function(request)
    local body = link.actor(request)
    local vehicle = body.vehicle
    if vehicle == nil or (vehicle.type ~= "car") then
      error("not in a car or tank: enter one first")
    end
    if vehicle.burner ~= nil and vehicle.burner.remaining_burning_fuel <= 0 and vehicle.get_fuel_inventory().is_empty() then
      error("the " .. vehicle.name .. " has no fuel")
    end
    local task = new_task("drive", body)
    task.goal = position_of(request.position)
    -- Half of how close counts as arrived is the path's to miss by, half the driver's.
    task.radius = (request.radius or 4) / 2
    link.ask_path(task, vehicle, task.goal, task.radius)
    return { task = task.id }
  end

  local RIDE = defines.riding

  STEP.drive = function(task, body)
    local vehicle = body.vehicle
    if vehicle == nil then
      finish(task, "failed", "no longer in the vehicle")
      return
    end
    local function ride(acceleration, direction)
      body.riding_state = { acceleration = RIDE.acceleration[acceleration], direction = RIDE.direction[direction] }
    end
    if task.route == nil then
      ride("braking", "straight")
      if game.tick - task.asked.tick > 600 then
        finish(task, "failed", "no path found within 10 seconds")
      end
      return
    end
    local here, speed = vehicle.position, vehicle.speed
    -- Aim a little ahead, so corners are cut as a driver would.
    while task.next < #task.route and distance(here, task.route[task.next]) < 4 do
      task.next = task.next + 1
    end
    local last = task.route[#task.route]
    if task.next == #task.route and distance(here, last) <= task.radius then
      ride("braking", "straight")
      if math.abs(speed) < 0.02 then
        ride("nothing", "straight")
        finish(task, "done", { position = here })
      end
      return
    end
    if task.reverse_until ~= nil then
      if game.tick < task.reverse_until then
        ride("reversing", task.reverse_side)
        return
      end
      task.reverse_until = nil
      task.still = 0
    end
    if math.abs(speed) < 0.01 then
      task.still = (task.still or 0) + 1
      if task.still > 60 then
        task.bumps = (task.bumps or 0) + 1
        if task.bumps > 8 then
          ride("nothing", "straight")
          finish(task, "failed", { reason = "stuck", position = here, fuel = vehicle.get_fuel_inventory() and counts(vehicle.get_fuel_inventory()) })
          return
        end
        task.reverse_until = game.tick + 45
        task.reverse_side = task.bumps % 2 == 0 and "left" or "right"
        return
      end
    else
      task.still = 0
    end
    local aim = task.route[task.next]
    local wanted = math.atan2(aim.x - here.x, here.y - aim.y) / (2 * math.pi)
    local off = (wanted - vehicle.orientation + 0.5) % 1 - 0.5
    local side = "straight"
    if off > 0.01 then
      side = "right"
    elseif off < -0.01 then
      side = "left"
    end
    -- Braking distance grows with the square of the speed; sharp corners are taken slowly.
    local to_go = distance(here, last)
    local top = math.max(0.12, math.min(0.6, to_go / 40))
    if math.abs(off) > 0.08 then
      top = 0.12
    end
    if speed > top then
      ride("braking", side)
    else
      ride("accelerating", side)
    end
  end

  -- Research and the rocket ----------------------------------------------------------------

  local function technology(force, name)
    local tech = force.technologies[name]
    if tech == nil then
      error("no technology named " .. tostring(name))
    end
    return tech
  end

  local function describe_technology(tech)
    local proto = tech.prototype
    local ingredients = {}
    for _, item in pairs(tech.research_unit_ingredients) do
      ingredients[item.name] = item.amount
    end
    local unlocks = {}
    for _, effect in pairs(proto.effects) do
      if effect.type == "unlock-recipe" then
        unlocks[#unlocks + 1] = effect.recipe
      end
    end
    local trigger = proto.research_trigger
    return {
      name = tech.name, level = tech.upgrade and tech.level or nil, unlocks = unlocks,
      units = trigger == nil and tech.research_unit_count or nil, unit_seconds = trigger == nil and tech.research_unit_energy / 60 or nil,
      ingredients = trigger == nil and ingredients or nil, trigger = trigger,
      progress = tech.saved_progress > 0 and tech.saved_progress or nil,
    }
  end

  local function within_reach(tech)
    if tech.researched or not tech.enabled then
      return false
    end
    for _, before in pairs(tech.prerequisites) do
      if not before.researched then
        return false
      end
    end
    return true
  end

  OPS.research = function(request)
    local force = link.body(request).force
    if request.action == "add" then
      local tech = technology(force, request.technology)
      if tech.researched then
        error(tech.name .. " is researched already")
      end
      if tech.prototype.research_trigger ~= nil then
        error(tech.name .. " is not researched in labs: it comes from " .. helpers.table_to_json(tech.prototype.research_trigger))
      end
      if not force.add_research(tech.name) then
        local missing = {}
        for name, before in pairs(tech.prerequisites) do
          if not before.researched then
            missing[#missing + 1] = name
          end
        end
        error(tech.name .. " was not queued: " .. (#missing > 0 and "it needs " .. table.concat(missing, ", ") or "the queue is full or it is queued already"))
      end
    elseif request.action == "cancel" then
      if request.technology == nil then
        force.research_queue = {}
      else
        local queue = {}
        for _, tech in pairs(force.research_queue) do
          if tech.name ~= technology(force, request.technology).name then
            queue[#queue + 1] = tech.name
          end
        end
        force.research_queue = queue
      end
    elseif request.action == "show" then
      return { technology = describe_technology(technology(force, request.technology)), researched = technology(force, request.technology).researched }
    end
    local queue, available = {}, {}
    for _, tech in pairs(force.research_queue) do
      queue[#queue + 1] = tech.name
    end
    if request.action == "list" then
      for _, tech in pairs(force.technologies) do
        if within_reach(tech) then
          available[#available + 1] = describe_technology(tech)
        end
      end
    end
    return {
      current = force.current_research and force.current_research.name or nil, progress = force.research_progress, queue = queue,
      available = request.action == "list" and available or nil,
    }
  end

  OPS.launch_rocket = function(request)
    local body, silo = link.body(request), entity_of(request.entity, "silo")
    in_reach(body, silo)
    if silo.type ~= "rocket-silo" then
      error(silo.name .. " is not a rocket silo")
    end
    if not silo.launch_rocket() then
      error("the rocket cannot launch: " .. link.silo_status(silo) .. ", " .. silo.rocket_parts .. " parts of " .. silo.prototype.rocket_parts_required)
    end
    return { launched = true, status = link.silo_status(silo) }
  end
end
