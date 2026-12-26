-- Reads the factory and the map, a little each tick, into plain facts for steps.lua. It reads what a player could see: the player's own
-- buildings, ground that is on the map, and nests the way the map draws them. It changes nothing in the game.
--
-- Two readings go on side by side. The sweep goes over the ground in a widening square round the factory, a chunk a tick, for ore, water,
-- nests and chunks with buildings. A round visits each chunk known to have buildings and reads those that make, power, store or defend
-- something, a few a tick. Nothing searches the whole map at once: on a grown factory that takes milliseconds.
return function(play, book)
  local M = {}
  local STATUS = defines.entity_status
  local CHUNK = 32

  local NO_POWER = { [STATUS.no_power] = true, [STATUS.not_plugged_in_electric_network] = true }
  local STARVED = {
    [STATUS.item_ingredient_shortage] = true, [STATUS.fluid_ingredient_shortage] = true, [STATUS.no_ingredients] = true,
    [STATUS.no_input_fluid] = true, [STATUS.low_input_fluid] = true, [STATUS.missing_required_fluid] = true, [STATUS.waiting_for_source_items] = true,
  }
  local FULL = {
    [STATUS.full_output] = true, [STATUS.waiting_for_space_in_destination] = true, [STATUS.not_enough_space_in_output] = true,
    [STATUS.full_burnt_result_output] = true,
  }

  local function key_of(cx, cy)
    return cx .. "," .. cy
  end

  local function chunk_of(position)
    return math.floor(position.x / CHUNK), math.floor(position.y / CHUNK)
  end

  -- What a building is doing, in the guide's words.
  local function doing(entity)
    local status = entity.status
    if status == STATUS.working or status == STATUS.normal then
      return "working"
    elseif status == STATUS.low_power then
      return "slow"
    elseif NO_POWER[status] then
      return "nopower"
    elseif status == STATUS.no_fuel then
      return "nofuel"
    elseif STARVED[status] then
      return "starved"
    elseif FULL[status] then
      return "full"
    elseif status == STATUS.no_minable_resources then
      return "dry"
    end
    return "other"
  end

  -- Counts a building in its group and keeps where the first one in each state stands.
  local function count(groups, key, entity, state)
    local group = groups[key]
    if group == nil then
      group = { n = 0, machine = entity.name, capacity = 0, at = {}, missing = {}, working = 0, slow = 0, nopower = 0, nofuel = 0, starved = 0, full = 0, dry = 0, other = 0 }
      groups[key] = group
    end
    group.n = group.n + 1
    group[state] = group[state] + 1
    if group.at[state] == nil then
      local position = entity.position
      group.at[state] = { x = position.x, y = position.y }
    end
    return group
  end

  local function stands(facts, entity)
    local cx, cy = chunk_of(entity.position)
    facts.cells[key_of(cx, cy)] = { cx, cy }
    return cx, cy
  end

  local function read_machine(facts, entity)
    stands(facts, entity)
    local recipe = entity.get_recipe()
    local name, crafts = recipe and recipe.name, entity.type == "furnace"
    if name == nil and crafts then
      local previous = entity.previous_recipe
      name = previous and (type(previous.name) == "string" and previous.name or previous.name.name)
    end
    if name == nil then
      facts.idle[entity.name] = (facts.idle[entity.name] or 0) + 1
      return
    end
    local state = doing(entity)
    local group = count(facts.recipes, name, entity, state)
    group.capacity = group.capacity + entity.crafting_speed * 60 / prototypes.recipe[name].energy
    if state == "starved" and group.starved <= 6 then
      for _, one in ipairs(prototypes.recipe[name].ingredients) do
        local there = one.type == "fluid" and entity.get_fluid_count(one.name) or entity.get_item_count(one.name)
        if there < one.amount then
          group.missing[one.name] = (group.missing[one.name] or 0) + 1
        end
      end
    elseif state == "full" and group.blocked == nil and #prototypes.recipe[name].products > 1 then
      -- With several products, one that nobody takes stops the others: the fullest one.
      local most = 0
      for _, one in ipairs(prototypes.recipe[name].products) do
        local there = one.type == "fluid" and entity.get_fluid_count(one.name) or entity.get_item_count(one.name)
        if there > most then
          most, group.blocked = there, one.name
        end
      end
    end
  end

  local function read_drill(facts, entity)
    local cx, cy = stands(facts, entity)
    local target, state = entity.mining_target, doing(entity)
    if target == nil then
      facts.dry = facts.dry + 1
      return
    end
    local group = count(facts.drills, target.name, entity, state)
    group.capacity = group.capacity + book.digs(entity.name, target.name) * book.yield(target)
    group.chunks = group.chunks or {}
    group.chunks[key_of(cx, cy)] = true
  end

  local function read_lab(facts, entity)
    stands(facts, entity)
    local labs, state = facts.labs, doing(entity)
    labs.n = labs.n + 1
    labs[state] = (labs[state] or 0) + 1
    if labs.at == nil or state == "nopower" and not labs.unplugged then
      local position = entity.position
      labs.at, labs.unplugged = { x = position.x, y = position.y }, state == "nopower"
    end
    for _, pack in pairs(entity.get_inventory(defines.inventory.lab_input).get_contents()) do
      labs.with[pack.name] = (labs.with[pack.name] or 0) + 1
      labs.packs[pack.name] = (labs.packs[pack.name] or 0) + pack.count
    end
  end

  local function read_utility(facts, entity)
    local kind, power = entity.type, facts.power
    -- A radar often stands alone far out, and is no part of the factory to guard.
    if kind ~= "radar" then
      stands(facts, entity)
    end
    local position = entity.position
    if kind == "generator" then
      power.engines = power.engines + 1
      power.capacity = power.capacity + entity.prototype.get_max_power_output() * 60
      power.output = power.output + entity.energy_generated_last_tick * 60
      power.at = power.at or { x = position.x, y = position.y }
      local state = doing(entity)
      if state == "nopower" or state == "starved" then
        power[state] = power[state] + 1
        power[state .. "_at"] = power[state .. "_at"] or { x = position.x, y = position.y }
      end
    elseif kind == "boiler" then
      power.boilers = power.boilers + 1
      if entity.status == STATUS.no_fuel then
        power.cold = power.cold + 1
        power.cold_at = power.cold_at or { x = position.x, y = position.y }
      end
    elseif kind == "solar-panel" then
      power.solar = power.solar + 1
    elseif kind == "offshore-pump" then
      facts.pumps = facts.pumps + 1
      facts.pump_at = facts.pump_at or { x = position.x, y = position.y }
    elseif kind == "radar" then
      facts.radars = facts.radars + 1
    elseif kind == "rocket-silo" then
      local silo = { parts = entity.rocket_parts, ready = entity.rocket_silo_status == defines.rocket_silo_status.rocket_ready, state = doing(entity), missing = {}, at = { x = position.x, y = position.y } }
      if silo.state == "starved" then
        for _, one in ipairs(prototypes.recipe[play.rocket_part].ingredients) do
          if entity.get_item_count(one.name) < one.amount then
            silo.missing[one.name] = 1
          end
        end
      end
      if facts.silo == nil or silo.parts > facts.silo.parts then
        facts.silo = silo
      end
    end
  end

  local function read_turret(facts, entity)
    local position, rounds = entity.position, 1
    if entity.type == "ammo-turret" then
      rounds = entity.get_inventory(defines.inventory.turret_ammo).get_item_count()
    elseif entity.type == "fluid-turret" then
      rounds = entity.get_fluid_count()
    end
    facts.turrets[#facts.turrets + 1] = { name = entity.name, x = position.x, y = position.y, loaded = rounds > 0 }
  end

  local function read_chest(facts, entity)
    local position
    for _, one in pairs(entity.get_inventory(defines.inventory.chest).get_contents()) do
      local stock = facts.stock[one.name]
      if stock == nil then
        stock = { n = 0, most = 0 }
        facts.stock[one.name] = stock
      end
      stock.n = stock.n + one.count
      if one.count > stock.most then
        position = position or entity.position
        stock.most, stock.at = one.count, { x = position.x, y = position.y }
      end
    end
  end

  local READERS = {
    ["assembling-machine"] = read_machine, ["furnace"] = read_machine, ["mining-drill"] = read_drill, ["lab"] = read_lab,
    ["boiler"] = read_utility, ["generator"] = read_utility, ["solar-panel"] = read_utility, ["offshore-pump"] = read_utility,
    ["rocket-silo"] = read_utility, ["radar"] = read_utility,
    ["ammo-turret"] = read_turret, ["electric-turret"] = read_turret, ["fluid-turret"] = read_turret,
    ["container"] = read_chest, ["logistic-container"] = read_chest,
  }
  M.kinds = {}
  for kind in pairs(READERS) do
    M.kinds[#M.kinds + 1] = kind
  end

  local function research_of(force)
    local current = force.current_research
    if current == nil then
      return nil
    end
    local research = { name = current.name, count = current.research_unit_count, seconds = current.research_unit_energy / 60, progress = force.research_progress, packs = {} }
    for _, one in ipairs(current.research_unit_ingredients) do
      research.packs[#research.packs + 1] = { name = one.name, amount = one.amount }
    end
    return research
  end

  -- What the player carries. One factory has one guide, so with several players it is the first one's bag.
  local function bag_of()
    local bag = {}
    for _, player in pairs(game.connected_players) do
      -- While the player looks at the map, the bag is still the character's.
      local inventory = (player.character or player).get_main_inventory()
      for _, one in pairs(inventory and inventory.get_contents() or {}) do
        bag[one.name] = (bag[one.name] or 0) + one.count
      end
      break
    end
    return bag
  end

  local function new_facts(force)
    return {
      recipes = {}, drills = {}, idle = {}, labs = { n = 0, working = 0, with = {}, packs = {} }, dry = 0, pumps = 0, radars = 0,
      power = { engines = 0, capacity = 0, output = 0, boilers = 0, cold = 0, solar = 0, nopower = 0, starved = 0 },
      turrets = {}, stock = {}, cells = {}, research = research_of(force),
    }
  end

  -- The ground -----------------------------------------------------------------------------------

  -- The nth chunk of a square spiral round 0,0: 0 is the middle, then ring after ring.
  local function spiral(n)
    if n == 0 then
      return 0, 0
    end
    local ring = math.ceil((math.sqrt(n + 1) - 1) / 2)
    local side = 2 * ring
    local along = n - (side - 1) * (side - 1)
    local step = along % side
    local which = math.floor(along / side)
    if which == 0 then
      return ring, -ring + 1 + step
    elseif which == 1 then
      return ring - 1 - step, ring
    elseif which == 2 then
      return -ring, ring - 1 - step
    end
    return -ring + 1 + step, -ring
  end
  M.spiral = spiral

  -- Whether the map draws an enemy at a place: its pixel there has the enemy's colour. A nest that settled where nobody has looked since is not drawn.
  local function drawn_red(chart, position)
    local x, y = math.floor(position.x) % CHUNK, math.floor(position.y) % CHUNK
    local low, high = string.byte(chart, (y * CHUNK + x) * 2 + 1, (y * CHUNK + x) * 2 + 2)
    local pixel = high * 256 + low
    local red, green, blue = math.floor(pixel / 2048), math.floor(pixel / 32) % 64 / 2, pixel % 32
    return red > 2 * green and red > 2 * blue
  end

  local function read_nests(force, surface, cx, cy, area)
    local nests = surface.find_entities_filtered{ area = area, type = { "unit-spawner", "turret" }, force = "enemy" }
    if #nests == 0 then
      return nil
    end
    -- Ground that waits to be drawn is drawn as it stands.
    local seen = force.is_chunk_visible(surface, { cx, cy }) or force.is_chunk_requested_for_charting(surface, { cx, cy })
    local chart = not seen and force.get_chunk_chart(surface, { cx, cy })
    local found = { spawners = 0, worms = 0, x = 0, y = 0 }
    for _, entity in pairs(nests) do
      local position = entity.position
      local ox, oy = chunk_of(position)
      if ox == cx and oy == cy and (seen or chart and drawn_red(chart, position)) then
        local kind = entity.type == "unit-spawner" and "spawners" or "worms"
        found[kind] = found[kind] + 1
        found.x, found.y = found.x + position.x, found.y + position.y
      end
    end
    local all = found.spawners + found.worms
    if all == 0 then
      return nil
    end
    found.x, found.y = found.x / all, found.y / all
    found.smoke = surface.get_pollution({ found.x, found.y }) > 0
    return found
  end

  -- Adds up the ore of a chunk from every eighth tile of it: a chunk holds up to 1,024.
  local SAMPLE = 8
  local function read_ore(surface, cx, cy, area)
    local ore
    for i, entity in pairs(surface.find_entities_filtered{ area = area, type = "resource" }) do
      local name = entity.name
      local well = name == "crude-oil"
      if well or i % SAMPLE == 1 then
        ore = ore or {}
        local sum = ore[name] or { n = 0, amount = 0, x = 0, y = 0 }
        local position = entity.position
        sum.n, sum.amount, sum.x, sum.y = sum.n + 1, sum.amount + (well and 1 or entity.amount * SAMPLE), sum.x + position.x, sum.y + position.y
        ore[name] = sum
      end
    end
    for _, sum in pairs(ore or {}) do
      sum.x, sum.y = sum.x / sum.n, sum.y / sum.n
    end
    return ore
  end

  local function area_of(cx, cy)
    return { { cx * CHUNK, cy * CHUNK }, { (cx + 1) * CHUNK, (cy + 1) * CHUNK } }
  end

  -- Remembers that a building stands in a chunk, so that rounds go there.
  function M.built(state, position)
    local cx, cy = chunk_of(position)
    state.built[key_of(cx, cy)] = { cx, cy }
  end

  local function sweep(state, force, surface)
    local land = state.land
    local dx, dy = spiral(land.next)
    local cx, cy = land.cx + dx, land.cy + dy
    local key = key_of(cx, cy)
    if force.is_chunk_charted(surface, { cx, cy }) or force.is_chunk_requested_for_charting(surface, { cx, cy }) then
      local area = area_of(cx, cy)
      if state.built[key] == nil and surface.count_entities_filtered{ area = area, type = M.kinds, force = force, limit = 1 } > 0 then
        state.built[key] = { cx, cy }
      end
      land.nests[key] = read_nests(force, surface, cx, cy, area)
      local known = land.ore[key]
      if known == nil or game.tick - known.tick > play.look.ore_again then
        land.ore[key] = { tick = game.tick, cx = cx, cy = cy, found = read_ore(surface, cx, cy, area) }
        land.changed = true
      end
      if land.water == nil and surface.count_tiles_filtered{ area = area, name = { "water", "deepwater" }, limit = 1 } > 0 then
        land.water = { x = cx * CHUNK + CHUNK / 2, y = cy * CHUNK + CHUNK / 2 }
      end
    else
      land.nests[key] = nil
      -- Unknown ground by eighths of the compass, 0 for north and on with the clock.
      local eighth = math.floor((math.atan2(dx, -dy) / (2 * math.pi) * 8 + 8.5) % 8)
      land.dark[eighth] = (land.dark[eighth] or 0) + 1
    end
    land.next = land.next + 1
    if land.next >= (2 * play.look.chunks + 1) ^ 2 then
      land.next, land.passes, land.known_dark, land.dark = 0, land.passes + 1, land.dark, {}
      return true
    end
    return false
  end

  -- Chunks of one ore that touch, as one patch.
  local function patches_of(land)
    local patches, taken = {}, {}
    for start, chunk in pairs(land.ore) do
      for name in pairs(chunk.found or {}) do
        if not taken[name .. start] then
          local patch, queue = { name = name, amount = 0, n = 0, x = 0, y = 0, chunks = {} }, { start }
          taken[name .. start] = true
          while #queue > 0 do
            local key = table.remove(queue)
            local here = land.ore[key]
            local sum = here.found[name]
            patch.amount, patch.n, patch.x, patch.y = patch.amount + sum.amount, patch.n + sum.n, patch.x + sum.x * sum.n, patch.y + sum.y * sum.n
            patch.chunks[key] = true
            for ax = -1, 1 do
              for ay = -1, 1 do
                local near = key_of(here.cx + ax, here.cy + ay)
                if land.ore[near] and land.ore[near].found and land.ore[near].found[name] and not taken[name .. near] then
                  taken[name .. near] = true
                  queue[#queue + 1] = near
                end
              end
            end
          end
          patch.x, patch.y = patch.x / patch.n, patch.y / patch.n
          patches[#patches + 1] = patch
        end
      end
    end
    return patches
  end

  -- The round ------------------------------------------------------------------------------------

  local function rates(facts, force, surface)
    local items, fluids = force.get_item_production_statistics(surface), force.get_fluid_production_statistics(surface)
    facts.made, facts.total = {}, {}
    for name in pairs(book.wanted) do
      local is_fluid = book.is_fluid(name)
      local flow = is_fluid and fluids or items
      if is_fluid or prototypes.item[name] then
        facts.made[name] = flow.get_flow_count{ name = name, category = "input", precision_index = defines.flow_precision_index.ten_minutes }
        facts.total[name] = flow.get_input_count(name)
      end
    end
  end

  local function done_of(force)
    local done = {}
    for name, technology in pairs(force.technologies) do
      if technology.researched then
        done[name] = true
      end
    end
    return done
  end

  -- The part of the factory nearest to each nest with spawners, so many comparisons a tick: both lists can be long. True when all are done.
  local function measure(round, land)
    local facts = round.facts
    if facts.nests == nil then
      facts.nests, round.measured, round.cells = {}, 0, {}
      for _, nest in pairs(land.nests) do
        facts.nests[#facts.nests + 1] = nest
      end
      for _, cell in pairs(facts.cells) do
        round.cells[#round.cells + 1] = cell
      end
    end
    local left = play.look.compare
    while left > 0 and round.measured < #facts.nests do
      round.measured = round.measured + 1
      local nest = facts.nests[round.measured]
      nest.edge, nest.far = nil, nil
      if nest.spawners > 0 then
        local least
        for _, cell in ipairs(round.cells) do
          local dx, dy = (cell[1] + 0.5) * CHUNK - nest.x, (cell[2] + 0.5) * CHUNK - nest.y
          local d = dx * dx + dy * dy
          if least == nil or d < least then
            least, nest.edge = d, cell
          end
        end
        if least then
          nest.edge, nest.far = { x = (nest.edge[1] + 0.5) * CHUNK, y = (nest.edge[2] + 0.5) * CHUNK }, math.sqrt(least)
        end
        left = left - #round.cells
      end
    end
    return round.measured == #facts.nests
  end

  local function finish(state, facts, force, surface)
    local land = state.land
    facts.queue = {}
    for i, technology in ipairs(force.research_queue) do
      facts.queue[i] = type(technology) == "string" and technology or technology.name
    end
    facts.evolution = game.forces.enemy.get_evolution_factor(surface)
    facts.enemies = not surface.peaceful_mode and not surface.no_enemies_mode
    facts.rockets = force.rockets_launched
    facts.bag = bag_of()
    facts.tick = game.tick
    facts.losses = {}
    for _, loss in ipairs(state.losses) do
      if game.tick - loss.tick <= play.safety.lost_minutes * 3600 then
        facts.losses[#facts.losses + 1] = loss
      end
    end
    if land.changed then
      land.patches, land.changed = patches_of(land), false
    end
    facts.patches, facts.water, facts.surveyed = land.patches or {}, land.water, land.passes > 0
    facts.dark = land.known_dark or land.dark
    -- The sweep goes round the middle of the factory. It starts anew only when that has moved well away.
    local n, sx, sy = 0, 0, 0
    for _, cell in pairs(facts.cells) do
      n, sx, sy = n + 1, sx + cell[1], sy + cell[2]
    end
    if n > 0 then
      facts.middle = { x = (sx / n + 0.5) * CHUNK, y = (sy / n + 0.5) * CHUNK }
      local cx, cy = math.floor(sx / n + 0.5), math.floor(sy / n + 0.5)
      if math.max(math.abs(cx - land.cx), math.abs(cy - land.cy)) > 4 then
        state.land = M.new_land(cx, cy)
        state.land.ore, state.land.patches, state.land.passes, state.land.nests, state.land.known_dark = land.ore, land.patches, land.passes, {}, land.known_dark
      end
    else
      facts.middle = { x = land.cx * CHUNK, y = land.cy * CHUNK }
    end
    return facts
  end

  function M.new_land(cx, cy)
    return { cx = cx, cy = cy, next = 0, passes = 0, ore = {}, nests = {}, dark = {} }
  end

  -- Reads the buildings of one chunk after the other until this tick's share is used up. True when the last one is done.
  local function read_on(state, force, surface)
    local round, budget, visits = state.round, play.look.buildings, play.look.visits
    while budget > 0 do
      if round.list == nil or round.i > #round.list then
        if round.list ~= nil and round.empty then
          state.built[round.chunks[round.at]] = nil
        end
        if round.at == #round.chunks then
          return true
        elseif visits == 0 then
          return false
        end
        visits, round.at = visits - 1, round.at + 1
        local chunk = state.built[round.chunks[round.at]]
        round.list, round.i, round.empty = surface.find_entities_filtered{ area = area_of(chunk[1], chunk[2]), type = M.kinds, force = force }, 1, true
      else
        local entity = round.list[round.i]
        round.i = round.i + 1
        if entity.valid then
          local cx, cy = chunk_of(entity.position)
          -- What reaches in from the next chunk is read with its own.
          if key_of(cx, cy) == round.chunks[round.at] then
            round.empty = false
            local kind = entity.type
            READERS[kind](round.facts, entity)
            budget = budget - ((kind == "container" or kind == "logistic-container") and play.look.chest or 1)
          end
        end
      end
    end
    return false
  end

  -- One tick's share of looking. Answers with the facts when a round is over. Rounds start once the ground has been gone over.
  function M.tick(state, force, surface)
    local land = state.land
    for _ = 1, land.passes == 0 and play.look.first_chunks or 1 do
      if sweep(state, force, surface) then
        break
      end
    end
    local round = state.round
    if round == nil then
      if land.passes == 0 or game.tick < state.look_at then
        return nil
      end
      state.look_at = game.tick + play.look.every
      round = { at = 0, facts = new_facts(force), chunks = {} }
      for key in pairs(state.built) do
        round.chunks[#round.chunks + 1] = key
      end
      state.round = round
    elseif round.facts.made then
      if measure(round, land) then
        state.round = nil
        return finish(state, round.facts, force, surface)
      end
    elseif round.done then
      -- A tick of its own: some 70 rates and 200 technologies.
      rates(round.facts, force, surface)
      round.facts.done = done_of(force)
    elseif read_on(state, force, surface) then
      round.done = true
    end
    return nil
  end

  -- The start of all looking: finds every chunk with a building, once, and goes round the middle of them, or round start while there are none.
  function M.new_state(force, surface, start)
    local state = { look_at = 0, losses = {}, built = {} }
    for _, entity in pairs(surface.find_entities_filtered{ type = M.kinds, force = force }) do
      M.built(state, entity.position)
    end
    local n, sx, sy = 0, 0, 0
    for _, cell in pairs(state.built) do
      n, sx, sy = n + 1, sx + cell[1], sy + cell[2]
    end
    local cx, cy = chunk_of(start)
    if n > 0 then
      cx, cy = math.floor(sx / n + 0.5), math.floor(sy / n + 0.5)
    end
    state.land = M.new_land(cx, cy)
    return state
  end

  return M
end
