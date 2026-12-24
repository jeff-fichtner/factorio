-- Chooses what to do now. Plain facts in (look.lua), a list of tasks out, the one to do first at the front. Nothing here reads the
-- running game, so a situation can be made up and judged (the mod's remote call "judge").
--
-- A task is { key, kind, purpose, title, detail, why, needs, at, place }: purpose is the bigger goal, needs is what to have in the bag
-- ({ item, count } each, counted live by the panel), at is where, and place says what is there. Texts are localised strings.
return function(play, book)
  local M = {}

  local DIRECTIONS = { [0] = "north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west" }

  local function whole(n)
    local text = tostring(math.floor(n + 0.5))
    local grouped = text:reverse():gsub("(%d%d%d)", "%1,"):reverse()
    return (grouped:gsub("^,", ""))
  end
  M.whole = whole

  -- 361,204 as "361k", 8,512,000 as "8.5M".
  local function rough(n)
    if n >= 1000000 then
      return string.format("%.1fM", n / 1000000)
    elseif n >= 10000 then
      return whole(n / 1000) .. "k"
    end
    return whole(n)
  end

  local function eighth(from, to)
    return math.floor((math.atan2(to.x - from.x, -(to.y - from.y)) / (2 * math.pi) * 8 + 8.5) % 8)
  end

  local function distance(a, b)
    return math.sqrt((a.x - b.x) ^ 2 + (a.y - b.y) ^ 2)
  end

  -- "120 tiles north-east"; nil when it is right here.
  function M.way(from, to)
    local far = distance(from, to)
    if far < 12 then
      return nil
    end
    return whole(far / 5) * 5 .. " tiles " .. DIRECTIONS[eighth(from, to)]
  end

  local function at_level(steps, value)
    local best = steps[1][2]
    for _, step in ipairs(steps) do
      if value >= step[1] then
        best = step[2]
      end
    end
    return best
  end

  local function name(thing)
    return { "", book.icon(thing), " ", book.name(thing) }
  end

  local function technology_name(tech)
    return { "", "[technology=" .. tech .. "]", " ", book.technology(tech).localised_name }
  end

  -- Everything below works on one look at the factory.
  local facts, demand, trail
  -- The research that is judged: the one that runs, or the one to pick when none does.
  local aim
  -- Steps that come right after the one found: what else a thing takes before it can be made.
  local later

  local function merge(into, group)
    for _, field in ipairs({ "n", "working", "slow", "nopower", "nofuel", "starved", "full", "dry", "other" }) do
      into[field] = (into[field] or 0) + group[field]
    end
    into.at, into.missing = into.at or {}, into.missing or {}
    for state, at in pairs(group.at) do
      into.at[state] = into.at[state] or at
    end
    for item, n in pairs(group.missing) do
      into.missing[item] = (into.missing[item] or 0) + n
    end
    into.blocked = into.blocked or group.blocked
    if into.machine == nil or group.n > (into.most or 0) then
      into.machine, into.most = group.machine, group.n
    end
  end

  -- What makes an item now: every machine whose recipe gives it, or every drill on it. nil when nothing does.
  local producing
  local function producers(item)
    if producing == nil then
      producing = {}
      for recipe, group in pairs(facts.recipes) do
        local exact = book.exact(recipe)
        for _, product in ipairs(exact.products) do
          local all = producing[product.name] or { capacity = 0 }
          producing[product.name] = all
          merge(all, group)
          all.capacity = all.capacity + group.capacity * (product.amount or ((product.amount_min or 1) + (product.amount_max or 1)) / 2)
        end
      end
      for resource, group in pairs(facts.drills) do
        producing[resource] = producing[resource] or { capacity = 0 }
        merge(producing[resource], group)
        producing[resource].capacity = producing[resource].capacity + group.capacity
      end
      if facts.pumps > 0 then
        producing.water = { n = facts.pumps, capacity = math.huge, working = facts.pumps, slow = 0, nopower = 0, nofuel = 0, starved = 0, full = 0, dry = 0, other = 0, at = { working = facts.pump_at }, missing = {} }
      end
    end
    return producing[item]
  end

  local function somewhere(group)
    local at = group.at
    return at.starved or at.full or at.working or at.slow or at.nopower or at.nofuel or at.dry or at.other
  end

  local function unlocked(recipe)
    if recipe.enabled then
      return true
    end
    for _, technology in ipairs(recipe.unlockers) do
      if facts.done[technology] then
        return true
      end
    end
    return false
  end

  local function has_machine(machine)
    local recipe = book.recipe(machine)
    return recipe ~= nil and unlocked(recipe)
  end

  local function best_machine(category)
    for _, machine in ipairs(play.machines[category] or {}) do
      if has_machine(machine) then
        return machine
      end
    end
  end

  local function best_drill(resource)
    if resource == "crude-oil" then
      return has_machine(play.pumpjack) and play.pumpjack or nil
    end
    for _, drill in ipairs(play.drills) do
      if has_machine(drill) then
        return drill
      end
    end
  end

  local function assembles()
    return best_machine("crafting") ~= nil
  end

  -- How much of each item a minute the packs in use take, at the pace of the furthest of them.
  local function demands(packs, pace, next_pack)
    demand = {}
    local ahead = {}
    local function add(item, rate, depth)
      demand[item] = (demand[item] or 0) + rate
      local recipe = depth < 12 and book.recipe(item)
      for _, one in ipairs(recipe and recipe.ingredients or {}) do
        add(one.name, rate * one.amount / recipe.yield, depth + 1)
      end
    end
    for _, pack in ipairs(packs) do
      add(pack, pace, 0)
    end
    local now = demand
    if next_pack then
      demand = ahead
      add(next_pack, pace, 0)
    end
    demand = now
    for item, rate in pairs(ahead) do
      demand[item] = demand[item] or rate
    end
    for item, rate in pairs(demand) do
      demand[item] = rate * play.spare
    end
    for _, basic in ipairs(play.basics) do
      demand[basic.item] = math.max(demand[basic.item] or 0, basic.rate)
    end
  end

  local function wanted(item)
    return demand[item] or 10
  end

  -- "Gear wheels, for Automation science packs": what the step is for, along the chain that led to it.
  local function reason(item)
    local parts = {}
    for i = #trail, 1, -1 do
      if trail[i] ~= item and #parts < 2 then
        parts[#parts + 1] = trail[i]
      end
    end
    if #parts == 0 then
      return nil
    elseif #parts == 1 then
      return { "", "For ", book.name(parts[1]), "." }
    end
    return { "", "For ", book.name(parts[1]), ", for ", book.name(parts[2]), "." }
  end

  local function step(kind, item, fields)
    fields.key = kind .. ":" .. item
    fields.item = item
    fields.chain = fields.chain or reason(item)
    return fields
  end

  local setup, make_it, supply, research

  local function in_trail(item)
    for _, above in ipairs(trail) do
      if above == item then
        return true
      end
    end
    return false
  end

  -- Runs a function with the item added to the chain of what is being looked into.
  local function along(item, run, ...)
    trail[#trail + 1] = item
    local result = run(item, ...)
    trail[#trail] = nil
    return result
  end

  -- The technologies on the way to one that is not done, the cheapest first; the first that can be researched now.
  local function first_open(tech, seen)
    seen = seen or {}
    if facts.done[tech] or seen[tech] then
      return nil
    end
    seen[tech] = true
    local before = {}
    for needed in pairs(book.technology(tech).prerequisites) do
      before[#before + 1] = needed
    end
    local function cost(t)
      local prototype = book.technology(t)
      return prototype.research_trigger and 0 or prototype.research_unit_count
    end
    table.sort(before, function(a, b)
      local ca, cb = cost(a), cost(b)
      return ca ~= cb and ca < cb or ca == cb and a < b
    end)
    for _, needed in ipairs(before) do
      local open = first_open(needed, seen)
      if open then
        return open
      end
    end
    return tech
  end

  -- Where the path to the rocket stands: { what to research next, its goal, why it is there, the milestone }.
  local function next_on_path()
    for _, milestone in ipairs(play.path) do
      if not facts.done[milestone[1]] then
        local open = first_open(milestone[1])
        return { tech = open, purpose = milestone[2], why = milestone[3], milestone = milestone[1] }
      end
    end
  end

  local on_path
  -- Whether a technology is one the path goes through.
  local function leads_to_rocket(tech)
    if on_path == nil then
      on_path = {}
      local function add(t)
        if not on_path[t] then
          on_path[t] = true
          for needed in pairs(book.technology(t).prerequisites) do
            add(needed)
          end
        end
      end
      for _, milestone in ipairs(play.path) do
        add(milestone[1])
      end
    end
    return on_path[tech] == true
  end

  -- The step to get a recipe that is locked: of the technologies that open it, one on the way to the rocket, else the cheapest.
  local function unlock(recipe)
    local best, best_cost
    for _, tech in ipairs(recipe.unlockers) do
      local prototype = book.technology(tech)
      local cost = (prototype.research_trigger and 0 or prototype.research_unit_count) + (leads_to_rocket(tech) and 0 or 1000000)
      if best == nil or cost < best_cost or cost == best_cost and tech < best then
        best, best_cost = tech, cost
      end
    end
    return best and research(best)
  end

  local function units_of(tech)
    local prototype = book.technology(tech)
    local icons = {}
    for _, one in ipairs(prototype.research_unit_ingredients) do
      icons[#icons + 1] = "[item=" .. one.name .. "]"
    end
    return whole(prototype.research_unit_count) .. " × " .. table.concat(icons)
  end

  -- What a recipe takes for so many of an item, as things to have in the bag.
  local function parts_for(item, count)
    local recipe, needs = book.recipe(item), {}
    for _, one in ipairs(recipe.ingredients) do
      needs[#needs + 1] = { one.name, math.ceil(one.amount * count / recipe.yield) }
    end
    return needs
  end

  -- What makes the game grant a technology that no lab researches: craft something, or find it.
  local function trigger_step(tech)
    local trigger = book.technology(tech).research_trigger
    local opens = { "", "It opens ", technology_name(tech), "." }
    if trigger.type == "craft-item" then
      local item = type(trigger.item) == "table" and trigger.item.name or trigger.item
      local made, count = facts.total[item] or 0, trigger.count or 1
      local recipe = book.recipe(item)
      if best_machine(recipe.category) == nil or recipe.category ~= "crafting" and producers(item) == nil then
        local s = supply(item)
        if s then
          return s
        end
      end
      if count == 1 then
        return step("craft", item, { title = { "", "Craft a ", name(item) }, detail = opens, needs = parts_for(item, 1) })
      end
      return step("craft", item, {
        title = { "", "Make ", whole(count), " × ", name(item) },
        detail = { "", whole(math.min(made, count)), " of ", whole(count), " made. ", opens },
        at = producers(item) and somewhere(producers(item)), place = book.name(item),
      })
    elseif trigger.type == "mine-entity" then
      local entity = trigger.entities and trigger.entities[1] or trigger.entity
      entity = type(entity) == "table" and entity.name or entity
      return supply(entity) or step("mine", entity, { title = { "", "Mine ", name(entity) }, detail = opens })
    end
    return step("trigger", tech, { title = { "", "Do what ", technology_name(tech), " asks" }, detail = "The research screen says how." })
  end

  -- The step to get a technology that is not researched yet.
  function research(tech)
    local open = first_open(tech)
    if open == nil then
      return nil
    end
    if book.technology(open).research_trigger then
      return trigger_step(open)
    end
    for _, queued in ipairs(facts.queue) do
      if queued == open then
        return nil
      end
    end
    return step("research", open, { title = { "", "Research ", technology_name(open) }, detail = { "", units_of(open), ". Press T for the research screen." } })
  end

  -- Water, ore, oil -------------------------------------------------------------------------------

  local function worked(patch)
    local group = facts.drills[patch.name]
    for key in pairs(group and group.chunks or {}) do
      if patch.chunks[key] then
        return true
      end
    end
    return false
  end

  -- The best patch to open: near, and big enough to be worth the way.
  local function free_patch(resource)
    local best, score
    for _, patch in ipairs(facts.patches) do
      if patch.name == resource and not worked(patch) then
        local far = distance(facts.middle, patch)
        local worth = resource == "crude-oil" and patch.amount / 3 or patch.amount / 100000
        local this = far + 60 / math.max(math.min(worth, 1), 0.05)
        if score == nil or this < score then
          best, score = patch, this
        end
      end
    end
    return best
  end

  local function darkest()
    local most, where = 0, nil
    for i = 0, 7 do
      local n = facts.dark[i] or 0
      if n > most then
        most, where = n, i
      end
    end
    return where
  end

  local function scout(resource)
    if not facts.surveyed then
      return nil
    end
    local where = darkest()
    local detail = { "", "There is none left to open on your map. Walk or drive round, some " .. whole(play.scout_tiles) .. " tiles out",
      where and ", first to the " .. DIRECTIONS[where] .. ", where the map is emptiest" or "", ".",
      facts.radars == 0 and facts.done["radar"] and " A radar fills in the map while you build." or "" }
    local at
    if where then
      local angle = where / 8 * 2 * math.pi
      at = { x = facts.middle.x + math.sin(angle) * play.scout_tiles, y = facts.middle.y - math.cos(angle) * play.scout_tiles }
    end
    return step("scout", resource, { title = { "", "Go and find ", name(resource) }, detail = detail, at = at, place = "The unknown side" })
  end

  local function what_is_there(patch)
    if patch.name == "crude-oil" then
      return { "", book.name("crude-oil"), ", ", whole(patch.amount), patch.amount == 1 and " well" or " wells" }
    end
    return { "", book.name(patch.name), ", ", rough(patch.amount) }
  end

  local function dig(resource, more)
    local drill = best_drill(resource)
    if drill == nil then
      return research(resource == "crude-oil" and "oil-gathering" or "electric-mining-drill")
    end
    local patch, group = free_patch(resource), producers(resource)
    local adding = more ~= nil and group ~= nil
    local wells
    if resource == "crude-oil" then
      -- A well takes one pumpjack, so more of them go on the wells that are left, here or on another field.
      wells = -(group and group.n or 0)
      for _, one in ipairs(facts.patches) do
        wells = wells + (one.name == resource and worked(one) and one.amount or 0)
      end
      if not adding or wells < 1 then
        adding, wells = false, patch and patch.amount
      end
    end
    if not adding and patch == nil then
      return scout(resource)
    end
    local each = book.digs(drill, resource)
    if resource == "crude-oil" and more == nil then
      more = math.huge
    end
    local count = math.max(1, math.min(play.at_once, math.ceil((more or wanted(resource)) / each)))
    local fields = { needs = { { drill, count } } }
    if resource == "crude-oil" then
      count = math.max(1, math.min(count, wells))
      fields.needs[1][2] = count
      fields.detail = "One on each well, with power, and a pipe to where the refinery goes."
    elseif drill == "burner-mining-drill" then
      fields.detail = "Coal in each, and a furnace or a chest where it drops."
      if resource == "coal" then
        fields.detail = "Two facing each other feed themselves; or a chest where it drops."
      end
    else
      fields.detail = { "", "Each digs ", whole(each), " a minute. Power, and a belt or a furnace where they drop." }
    end
    if adding then
      fields.title = { "", "Add ", whole(count), " × ", name(drill), " on ", book.name(resource) }
      fields.at, fields.place = somewhere(group), { "", "Your ", book.name(resource) }
      return step("add", resource, fields)
    end
    fields.title = { "", "Put ", whole(count), " × ", name(drill), " on ", book.name(resource) }
    fields.at, fields.place = patch, what_is_there(patch)
    return step("setup", resource, fields)
  end

  -- Power -----------------------------------------------------------------------------------------

  local function steam()
    if not facts.done["steam-power"] then
      return research("steam-power")
    end
    local needs = {}
    for _, machine in ipairs({ "offshore-pump", "boiler", "steam-engine" }) do
      needs[#needs + 1] = { machine, play.steam[machine] }
    end
    return step("setup", "steam-engine", {
      title = { "", "Set up steam power" }, detail = "Pump, boiler, two engines in a row, coal in the boiler.",
      needs = needs, at = facts.water, place = "Water",
    })
  end

  local function no_power()
    return facts.power.engines == 0 and facts.power.solar == 0
  end

  local function fuel(what, group_at, n)
    return step("fuel", what, {
      title = { "", "Put coal in ", whole(n), " × ", name(what) }, detail = "They stand still without it. Coal by belt or inserter keeps them going.",
      at = group_at, place = { "", "A cold ", book.name(what) },
    })
  end

  -- Coal for what has run cold: from where it is made, or a step to make it.
  local function coal_for(what, at, n)
    if producers("coal") == nil and (facts.stock.coal == nil or facts.stock.coal.n < 50) then
      return along(what, function()
        return dig("coal")
      end)
    end
    return fuel(what, at, n)
  end

  -- What to do about power that is short for everything at once.
  local function power_step()
    local power = facts.power
    if power.engines == 0 then
      return nil
    end
    local slow, running = facts.labs.slow or 0, facts.labs.working
    for _, groups in ipairs({ facts.recipes, facts.drills }) do
      for _, group in pairs(groups) do
        if book.electric(group.machine) then
          slow, running = slow + group.slow, running + group.working
        end
      end
    end
    local short = slow > 0 and slow * 4 >= running
    if power.nopower > 0 and (short or power.nopower * 2 >= power.engines) then
      return step("plug", "steam-engine", {
        title = { "", "Wire up ", whole(power.nopower), " × ", name("steam-engine") }, detail = "They stand on no power line and give nothing.",
        needs = { { "small-electric-pole", 1 } }, at = power.nopower_at, place = "One of them",
      })
    end
    if power.cold > 0 and (short or power.cold * 2 >= power.boilers) then
      return coal_for("boiler", power.cold_at, power.cold)
    end
    if short and power.starved * 3 >= power.engines then
      return step("steam", "steam-engine", {
        title = { "", "Get steam to ", whole(power.starved), " × ", name("steam-engine") }, detail = "They run dry. One boiler, with coal and water, feeds two engines.",
        at = power.starved_at, place = "One of them",
      })
    end
    if not short and power.output < power.capacity * play.power.full then
      return nil
    end
    local engine = book.engine_power()
    local pairs_more = math.max(1, math.min(play.at_once / 2, math.ceil(power.capacity * 0.3 / engine / 2)))
    return step("add", "steam-engine", {
      title = { "", "Add ", whole(pairs_more), " × ", name("boiler"), " and ", whole(pairs_more * 2), " × ", name("steam-engine") },
      detail = { "", "Your engines give ", string.format("%.1f", power.output / 1000000), " of ", string.format("%.1f", power.capacity / 1000000), " MW", short and ", and machines run slow." or ", and more is coming." },
      needs = { { "boiler", pairs_more }, { "steam-engine", pairs_more * 2 } }, at = power.at, place = "Your engines",
    })
  end

  -- Making things ---------------------------------------------------------------------------------

  -- "60 iron plate, 30 copper plate" a minute for this many machines.
  local function takes(recipe, crafts)
    local parts = { "" }
    for i, one in ipairs(recipe.ingredients) do
      parts[#parts + 1] = (i > 1 and ", " or "") .. book.icon(one.name) .. " " .. whole(one.amount * crafts)
    end
    return parts
  end

  -- Machines wanted for a rate, and what they are.
  local function machines_for(item, recipe, machine, rate)
    local each = book.crafts(machine, recipe.energy) * recipe.yield
    return math.max(1, math.min(play.at_once, math.ceil(rate / each))), each
  end

  -- The step to make an item nothing makes yet: the deepest thing missing first.
  function setup(item)
    if in_trail(item) then
      return nil
    end
    if book.is_resource(item) then
      return dig(item)
    elseif item == "water" then
      return step("setup", "offshore-pump", { title = { "", "Put a ", name("offshore-pump"), " on water" }, needs = { { "offshore-pump", 1 } }, detail = "With a pipe to where it is used.", at = facts.water, place = "Water" })
    end
    local recipe = book.recipe(item)
    if recipe == nil then
      return nil
    end
    return along(item, function()
      if not unlocked(recipe) then
        return unlock(recipe)
      end
      local first
      for _, one in ipairs(recipe.ingredients) do
        if producers(one.name) == nil then
          local deeper = setup(one.name)
          if deeper and first then
            later[#later + 1] = deeper
          end
          first = first or deeper
        end
      end
      if first then
        later[#later + 1] = make_it(item, recipe)
        return first
      end
      return make_it(item, recipe)
    end)
  end

  function make_it(item, recipe)
      local machine = best_machine(recipe.category)
      if machine == nil then
        if recipe.category == "crafting" then
          return nil
        end
        local first = (play.machines[recipe.category] or {})[1]
        local own = first and book.recipe(first)
        return own and unlock(own)
      end
      local count, each = machines_for(item, recipe, machine, wanted(item))
      local crafts = count * book.crafts(machine, recipe.energy)
      local source
      for _, one in ipairs(recipe.ingredients) do
        local group = producers(one.name)
        if group and not source then
          source = { at = somewhere(group), name = one.name }
        end
      end
      local needs = { { machine, count } }
      if recipe.category ~= "chemistry" and recipe.category ~= "oil-processing" then
        needs[2] = { has_machine("inserter") and "inserter" or "burner-inserter", count * 2 }
      end
      return step("setup", item, {
        title = { "", "Set up ", name(item), ": ", whole(count), " × ", book.name(machine) },
        detail = { "", "A minute: ", takes(recipe, crafts), " → ", book.icon(item), " ", whole(count * each) },
        needs = needs, at = source and source.at, place = source and { "", "Your ", book.name(source.name) },
      })
  end

  local function add_machines(item, group, want)
    if book.is_resource(item) then
      return dig(item, math.max(want - group.capacity, group.capacity * 0.3))
    elseif item == "water" then
      return nil
    end
    local recipe = book.recipe(item)
    local machine = recipe and best_machine(recipe.category)
    if machine == nil or not unlocked(recipe) then
      return nil
    end
    local count = machines_for(item, recipe, machine, math.max(want - group.capacity, group.capacity * 0.3))
    return step("add", item, {
      title = { "", "Add ", whole(count), " × ", name(machine), " making ", name(item) },
      detail = { "", "The ", whole(group.n), " you have can make ", whole(group.capacity), " a minute, and ", whole(want), " are wanted. More takes ", takes(recipe, count * book.crafts(machine, recipe.energy)), " a minute." },
      needs = { { machine, count } }, at = somewhere(group), place = { "", "Your ", book.name(item) },
    })
  end

  -- Something is made and waits, and what needs it goes without.
  local function bring(item, to, to_at, from_at, chest)
    return step("bring", item, {
      title = { "", "Get ", name(item), " to ", to },
      detail = chest and { "", whole(chest.n), " lie in chests, and it goes without. A belt or an inserter keeps it coming." }
        or "It is made and waits, and does not arrive. Look for a gap in the belt, the pipe or the inserters.",
      at = to_at, place = "Where it is short", from = from_at,
    })
  end

  -- What to do so that an item keeps coming, or nil when nothing is wrong with it. short is true when something already goes without it,
  -- and false when it is enough that it runs, however little it gives.
  function supply(item, short)
    if in_trail(item) then
      return nil
    end
    local group = producers(item)
    if group == nil then
      return setup(item)
    end
    return along(item, function()
      if group.nofuel * 3 >= group.n then
        return coal_for(group.machine, group.at.nofuel, group.nofuel)
      end
      if group.nopower * 3 >= group.n then
        if no_power() then
          return steam()
        end
        return step("plug", item, {
          title = { "", "Get power to ", whole(group.nopower), " × ", name(group.machine) }, detail = { "", "It is for ", book.name(item), ", and has no electricity." },
          needs = { { facts.done["electric-energy-distribution-1"] and "medium-electric-pole" or "small-electric-pole", 1 } }, at = group.at.nopower, place = "One of them",
        })
      end
      if group.starved > 0 and group.starved >= group.working + group.slow then
        local worst, most
        for one, n in pairs(group.missing) do
          if most == nil or n > most or n == most and one < worst then
            worst, most = one, n
          end
        end
        if worst then
          local stock = facts.stock[worst]
          if stock and stock.n >= math.max(20, wanted(worst)) then
            return bring(worst, name(group.machine), group.at.starved, stock.at, stock)
          end
          local deeper = supply(worst, true)
          if deeper then
            return deeper
          end
          local source = producers(worst)
          if source and source.full > source.working then
            return bring(worst, name(group.machine), group.at.starved, source.at.full)
          end
          return nil
        end
      end
      if group.full > group.working + group.slow then
        if group.blocked and group.blocked ~= item and short then
          return step("stuck", group.blocked, {
            title = { "", "Use up ", name(group.blocked) }, detail = { "", "It fills ", whole(group.full), " ", book.name(group.machine), ", so they make no ", book.name(item), ". Crack it, burn it as solid fuel, or store it in a tank." },
            at = group.at.full, place = "One that is full",
          })
        end
        return nil
      end
      local want = wanted(item)
      if short ~= false and group.capacity < want * 0.8 or short and group.capacity < want * 1.3 and group.starved == 0 then
        return add_machines(item, group, want)
      end
      return nil
    end)
  end

  -- Packs in the bag do nothing until they are in a lab.
  local function put_in_lab(item, count)
    return step("put", item, {
      title = { "", "Put ", whole(count), " × ", name(item), " in the ", name("lab") }, detail = "You carry them.", needs = { { item, count } }, at = facts.labs.at, place = "Your lab",
    })
  end

  -- A step to make things by hand, while no machine can.
  local function hand(item, count)
    -- The plates it takes have to come from somewhere first.
    local function raw(one, amount, depth)
      local own = book.recipe(one)
      if (facts.bag[one] or 0) >= amount then
        return nil
      elseif own == nil or own.category == "smelting" then
        return supply(one)
      end
      for _, part in ipairs(depth < 8 and own.ingredients or {}) do
        local s = raw(part.name, amount * part.amount / own.yield, depth + 1)
        if s then
          return s
        end
      end
    end
    local first = along(item, function()
      return raw(item, count, 0)
    end)
    if first then
      return first
    end
    return step("craft", item, { title = { "", "Craft ", whole(count), " × ", name(item), " by hand" }, detail = "Then put them in the lab.", needs = parts_for(item, count), at = facts.labs.at, place = "Your lab" })
  end

  -- The lists -------------------------------------------------------------------------------------

  local function pack_rank(packs)
    local rank = 1
    for i, pack in ipairs(play.packs) do
      for _, one in ipairs(packs) do
        if one == pack.name then
          rank = math.max(rank, i)
        end
      end
    end
    return rank
  end

  -- Puts steps on a list, each once, with the bigger goal and the reason. What follows a step comes after it.
  local function collect(kind, list, purpose)
    local function put(s, why)
      for _, there in ipairs(list) do
        if there.key == s.key then
          return
        end
      end
      s.kind, s.purpose, s.why = kind, s.purpose or purpose, s.chain or why
      list[#list + 1] = s
    end
    return function(s, why, goal)
      local after = later
      later = {}
      if s == nil then
        return
      end
      s.purpose = s.purpose or goal
      put(s, why)
      for _, one in ipairs(after) do
        one.purpose = goal
        put(one, why)
      end
    end
  end

  -- Before machines can make machines: the plates and what they are made with.
  local function basics(add)
    if assembles() then
      return
    end
    for _, basic in ipairs(play.basics) do
      local group = producers(basic.item)
      if group == nil or group.capacity < basic.rate * 0.5 or group.nofuel * 2 >= group.n then
        add(supply(basic.item), basic.why, play.basics_purpose)
      end
    end
  end

  local function science(list)
    local ahead = next_on_path()
    local current = facts.research
    local purpose = ahead and ahead.purpose or "Research"
    local add = collect("science", list, purpose)
    if current == nil then
      if ahead == nil then
        return true
      end
      add(research(ahead.tech), ahead.why or { "", "Nothing is being researched. It leads to ", technology_name(ahead.milestone), "." })
      -- The rest is judged as if it had been picked already.
      local prototype = book.technology(ahead.tech)
      current = { name = ahead.tech, count = prototype.research_trigger and 0 or prototype.research_unit_count, progress = 0, packs = {} }
      for i, one in ipairs(prototype.research_trigger and {} or prototype.research_unit_ingredients) do
        current.packs[i] = { name = one.name, amount = one.amount }
      end
    end
    aim = current
    local stage = play.packs[pack_rank((function()
      local names = {}
      for i, pack in ipairs(current.packs) do
        names[i] = pack.name
      end
      return names
    end)())]
    local left = math.max(0, math.ceil(current.count * (1 - current.progress)))
    local for_it = { "", technology_name(current.name), " waits for it: ", whole(left), " of ", whole(current.count), " to go." }
    if leads_to_rocket(current.name) then
      for _, milestone in ipairs(play.path) do
        if not facts.done[milestone[1]] then
          -- The goal of the milestone this research leads to, not of another that is open as well.
          local seen = {}
          local function leads(t)
            if t == current.name then
              return true
            end
            if seen[t] or facts.done[t] then
              return false
            end
            seen[t] = true
            for needed in pairs(book.technology(t).prerequisites) do
              if leads(needed) then
                return true
              end
            end
            return false
          end
          if leads(milestone[1]) then
            purpose = milestone[2]
            break
          end
        end
      end
    else
      purpose = "Your research"
    end
    add = collect("science", list, purpose)

    if facts.labs.n == 0 then
      basics(add)
    end

    if #current.packs == 0 then
      return false
    end
    local labs = facts.labs
    if no_power() then
      add(steam(), "Labs run on it.")
      return false
    end
    if labs.n == 0 then
      add(step("setup", "lab", { title = { "", "Build ", whole(stage.labs), " × ", name("lab") }, detail = "With power, and an inserter for the packs.", needs = { { "lab", stage.labs } }, at = facts.power.at, place = "Your engines" }), for_it)
      if not assembles() then
        for _, pack in ipairs(current.packs) do
          local short = left * pack.amount - (facts.bag[pack.name] or 0)
          if short > 0 then
            add(hand(pack.name, short), for_it)
          end
        end
      end
      return false
    end
    if (labs.nopower or 0) * 2 >= labs.n then
      add(step("plug", "lab", { title = { "", "Get power to ", whole(labs.nopower), " × ", name("lab") }, detail = "They have no electricity.", needs = { { "small-electric-pole", 1 } }, at = labs.at, place = "One of them" }), for_it)
    end
    add(power_step(), "Everything slows down with it.")

    local flows = facts.research ~= nil and #list == 0
    for _, pack in ipairs(current.packs) do
      local without = labs.n - (labs.with[pack.name] or 0)
      if without * 4 > labs.n then
        flows = false
        local need = left * pack.amount
        local stock, carried = facts.stock[pack.name], facts.bag[pack.name] or 0
        local short = need - (labs.packs[pack.name] or 0)
        local s
        if carried > 0 and carried >= math.min(short, 10) then
          add(put_in_lab(pack.name, math.ceil(math.min(carried, math.max(short, 1)))), for_it)
        end
        if stock and stock.n >= math.min(need, 10) then
          add(bring(pack.name, name("lab"), labs.at, stock.at, stock), for_it)
        end
        if stock and stock.n >= math.min(need, play.stock_lasts * stage.pace) then
          s = nil
        elseif not assembles() then
          s = short > carried and hand(pack.name, math.max(1, short - carried)) or nil
        else
          s = supply(pack.name, true)
          local group = producers(pack.name)
          if s == nil and group and group.full > 0 and stock == nil then
            s = bring(pack.name, name("lab"), labs.at, group.at.full)
          end
        end
        add(s, for_it)
      end
    end
    if flows and labs.n < stage.labs * 0.75 and assembles() then
      add(step("add", "lab", {
        title = { "", "Build ", whole(stage.labs - labs.n), " more × ", name("lab") },
        detail = { "", "You have ", whole(labs.n), ". ", whole(stage.labs), " keep up with the packs." }, needs = { { "lab", stage.labs - labs.n } }, at = labs.at, place = "Your labs",
      }), for_it)
      flows = false
    end
    if labs.n > 0 then
      basics(add)
    end
    return flows
  end

  local function safety(list, urgent)
    local rules = play.safety
    if not facts.enemies then
      return
    end
    local add = collect("safety", list, rules.purpose)
    -- A turret left where a nest was guards nothing.
    local function guards(turret)
      for _, cell in pairs(facts.cells) do
        if distance({ x = (cell[1] + 0.5) * 32, y = (cell[2] + 0.5) * 32 }, turret) < rules.cover * 1.5 then
          return true
        end
      end
      return false
    end
    local empty, empty_at = 0, nil
    for _, turret in ipairs(facts.turrets) do
      if turret.name == "gun-turret" and not turret.loaded and guards(turret) then
        empty, empty_at = empty + 1, empty_at or turret
      end
    end
    local magazines = empty > 0 and step("load", "gun-turret", {
      title = { "", "Put magazines in ", whole(empty), " × ", name("gun-turret") }, detail = { "", whole(rules.magazines), " each. An empty turret is lost, and what stands behind it." },
      needs = { { "firearm-magazine", empty * rules.magazines } }, at = empty_at, place = "One of them",
    })
    -- A turret lost where a nest is being cleared is no attack on the factory.
    local losses = {}
    for _, loss in ipairs(facts.losses) do
      if not loss.turret or guards(loss) then
        losses[#losses + 1] = loss
      end
    end
    if #losses > 0 then
      local last = losses[#losses]
      local now = collect("now", urgent, "You are under attack")
      if magazines and empty * 3 >= #facts.turrets then
        now(magazines, "Biters are taking your buildings.")
      else
        now(has_machine("gun-turret") and step("defend", "gun-turret", {
          title = "Fight off the biters", detail = { "", whole(#losses), " lost in the last ", whole(rules.lost_minutes), " minutes, the last a ", book.name(last.name), ". Turrets there, with magazines in them, stop the next ones." },
          needs = { { "gun-turret", 4 }, { "firearm-magazine", 4 * rules.magazines } }, at = last, place = "Where it was lost",
        }) or research("gun-turret"), "What they take has to be built again.")
      end
    end
    add(magazines or nil, "They stand there with nothing to shoot.")

    -- Nests that smoke reaches or that stand near, by the side of the factory they are on.
    local threats = {}
    for _, nest in ipairs(facts.nests) do
      if nest.far and (nest.smoke or nest.far < rules.near) then
        threats[#threats + 1] = { nest = nest, edge = nest.edge, far = nest.far }
      end
    end
    table.sort(threats, function(a, b)
      return a.far < b.far
    end)
    for _, rule in ipairs(rules.research) do
      if (#threats > 0 or #facts.nests > 0) and facts.evolution >= rule[1] and not facts.done[rule[2]] then
        add(research(rule[2]), rule[3])
        break
      end
    end
    if has_machine("gun-turret") then
      local enough = at_level(rules.turrets, facts.evolution)
      local sides = {}
      for _, threat in ipairs(threats) do
        local side = eighth(facts.middle, threat.nest)
        if not sides[side] then
          sides[side] = true
          local there = 0
          for _, turret in ipairs(facts.turrets) do
            if turret.loaded and distance(turret, threat.edge) < rules.cover then
              there = there + 1
            end
          end
          if there < enough then
            add(step("guard", DIRECTIONS[side], {
              title = { "", "Put ", whole(enough - there), " × ", name("gun-turret"), " on the ", DIRECTIONS[side], " side" },
              detail = { "", threat.nest.smoke and "Your smoke reaches a nest " or "There is a nest ", whole(threat.far), " tiles from there. ", whole(there), " loaded turrets guard that side." },
              needs = { { "gun-turret", enough - there }, { "firearm-magazine", (enough - there) * rules.magazines } }, at = threat.edge, place = "Your edge on that side",
            }), "Biters come from there next.")
          end
        end
      end
      local nearest = threats[1]
      if nearest and nearest.far < rules.clear.reach and facts.evolution < rules.clear.evolution then
        local nest = nearest.nest
        add(step("clear", "nest", {
          title = { "", "Clear the nest ", whole(nearest.far), " tiles off" },
          detail = { "", whole(nest.spawners), nest.spawners == 1 and " spawner, " or " spawners, ", whole(nest.worms), nest.worms == 1 and " worm. " or " worms. ", "Set turrets down just out of its reach, load them, and move them forward." },
          needs = { { "gun-turret", at_level(rules.clear.turrets, facts.evolution) }, { "firearm-magazine", at_level(rules.clear.magazines, facts.evolution) } }, at = nest, place = "The nest",
        }), facts.evolution < 0.2 and "The biters are still small. No nest in your smoke, no attacks." or "No nest in your smoke, no attacks.")
      end
    end
  end

  -- What the way to the rocket still takes out of the ground: the research that is left, the silo and the rocket.
  local function still_takes()
    local sum = {}
    local function add(item, amount)
      for resource, each in pairs(book.raw(item)) do
        sum[resource] = (sum[resource] or 0) + each * amount
      end
    end
    local seen = {}
    local function count(tech)
      if facts.done[tech] or seen[tech] then
        return
      end
      seen[tech] = true
      local prototype = book.technology(tech)
      if not prototype.research_trigger then
        local units = prototype.research_unit_count
        if facts.research and facts.research.name == tech then
          units = units * (1 - facts.research.progress)
        end
        for _, one in ipairs(prototype.research_unit_ingredients) do
          add(one.name, one.amount * units)
        end
      end
      for needed in pairs(prototype.prerequisites) do
        count(needed)
      end
    end
    for _, milestone in ipairs(play.path) do
      count(milestone[1])
    end
    if facts.silo == nil then
      add(play.silo, 1)
    end
    add(play.rocket_part, 100 - (facts.silo and facts.silo.parts or 0))
    return sum
  end

  -- Ore that runs out while there is time to open the next.
  local function reserves(list)
    local add = collect("supply", list, play.supply_purpose)
    if not assembles() then
      return
    end
    for _, thing in ipairs(play.find_early) do
      if facts.done[thing.after] and producers(thing.item) == nil and free_patch(thing.item) == nil then
        add(scout(thing.item), thing.why)
      end
    end
    if facts.rockets > 0 then
      return
    end
    local takes_yet, far_enough = still_takes(), facts.done[play.open_next_after]
    local short = {}
    for _, resource in ipairs(play.patches) do
      local left, rate = 0, facts.made[resource] or 0
      local any = false
      for _, patch in ipairs(facts.patches) do
        if patch.name == resource and worked(patch) then
          left, any = left + patch.amount, true
        end
      end
      local need = (takes_yet[resource] or 0) * play.waste
      if any and (far_enough and left < need or rate > 0 and left / rate < play.patch_hours * 60) then
        short[#short + 1] = { resource = resource, left = left, need = need, rate = rate }
      end
    end
    table.sort(short, function(a, b)
      return a.left / a.need < b.left / b.need
    end)
    for _, one in ipairs(short) do
      local s = dig(one.resource)
      if s then
        s.key = "next:" .. one.resource
      end
      local hours = one.rate > 0 and one.left / one.rate / 60
      add(s, { "", "What you dig now holds ", rough(one.left), hours and hours < 48 and ", " .. (hours < 1 and whole(hours * 60) .. " minutes" or string.format("%.1f hours", hours)) .. " at this pace" or "", ". The rocket still takes some ", rough(one.need), "." })
    end
  end

  -- What can be set up already for something not unlocked yet: the parts of it whose recipes are there.
  local function ahead_of(item, seen)
    if seen[item] then
      return nil
    end
    seen[item] = true
    local recipe = book.recipe(item)
    if recipe == nil then
      return nil
    end
    return along(item, function()
      for _, one in ipairs(recipe.ingredients) do
        if producers(one.name) == nil then
          local s
          if book.is_resource(one.name) then
            local patch = free_patch(one.name)
            if patch == nil then
              s = scout(one.name)
            elseif best_drill(one.name) then
              s = dig(one.name)
            end
          else
            local own = book.recipe(one.name)
            s = ahead_of(one.name, seen)
            if s == nil and own and unlocked(own) and best_machine(own.category) then
              local ready = true
              for _, part in ipairs(own.ingredients) do
                ready = ready and producers(part.name) ~= nil
              end
              s = ready and setup(one.name) or nil
            end
          end
          if s then
            return s
          end
        end
      end
    end)
  end

  local function silo(add)
    local parts = book.recipe(play.rocket_part)
    local carried, chest = facts.bag[play.silo] or 0, facts.stock[play.silo]
    if facts.silo == nil and (carried > 0 or chest) then
      add(step("place", play.silo, {
        title = { "", "Put down the ", name(play.silo) }, detail = "It takes 9 × 9 tiles, power, and inserters for what goes in.", needs = { { play.silo, 1 } },
        at = carried == 0 and chest.at or nil, place = "The chest it is in",
      }), "The rocket is made in it.")
      return
    end
    if facts.silo == nil then
      local recipe, needs, short = book.recipe(play.silo), {}, nil
      for _, one in ipairs(recipe.ingredients) do
        needs[#needs + 1] = { one.name, one.amount }
        local held = facts.stock[one.name]
        if short == nil and (held and held.n or 0) + (facts.bag[one.name] or 0) < one.amount then
          short = supply(one.name)
        end
      end
      add(short, short and { "", "For the ", book.name(play.silo), "." })
      add(step("craft", play.silo, { title = { "", "Build the ", name(play.silo) }, detail = "This is what it takes:", needs = needs, stock = true }), "It is researched. The rocket is made in it.")
      return
    end
    local state = facts.silo
    if state.ready then
      add(step("launch", play.silo, { title = "Launch the rocket", detail = "Open the silo and press the button.", at = state.at, place = "The silo" }), "This is the end of the story.")
      return
    end
    local why = { "", "The silo has made ", whole(state.parts), " of 100 parts." }
    if state.state == "nopower" then
      add(step("plug", play.silo, { title = { "", "Get power to the ", name(play.silo) }, detail = "It has no electricity.", at = state.at, place = "The silo" }), why)
    end
    for _, one in ipairs(parts.ingredients) do
      if state.missing[one.name] then
        local held = facts.stock[one.name]
        add(held and held.n >= one.amount and bring(one.name, name(play.silo), state.at, held.at, held) or supply(one.name, true) or bring(one.name, name(play.silo), state.at), why)
      end
    end
  end

  local function rocket(list)
    local add = collect("rocket", list, play.rocket_purpose)
    if facts.rockets > 0 then
      return
    end
    local current = aim
    local in_use = {}
    for _, pack in ipairs(current and current.packs or {}) do
      in_use[pack.name] = true
    end
    if facts.done[play.silo] then
      silo(add)
    end
    -- The research that comes next, when what runs or waits in the queue does not lead there.
    local ahead = next_on_path()
    if facts.research ~= nil and ahead then
      local leads = false
      for _, queued in ipairs(facts.queue) do
        leads = leads or leads_to_rocket(queued)
      end
      if not leads then
        local s = research(ahead.tech)
        if s and s.key:find("^research:") then
          add(s, ahead.why or { "", "What runs now does not lead to the rocket. This leads to ", technology_name(ahead.milestone), "." }, ahead.purpose)
        end
      end
    end
    if not assembles() then
      return
    end
    -- The next pack nothing makes yet, or one that stands still.
    for _, pack in ipairs(play.packs) do
      if not in_use[pack.name] and not facts.done[play.silo] then
        local recipe = book.recipe(pack.name)
        local s
        if unlocked(recipe) then
          s = supply(pack.name, false)
        else
          s = ahead_of(pack.name, {})
        end
        if s then
          add(s, nil, pack.purpose)
          return
        elseif producers(pack.name) == nil then
          return
        end
      end
    end
    local recipe = book.recipe(play.rocket_part)
    for _, one in ipairs(recipe.ingredients) do
      if producers(one.name) == nil then
        local own = book.recipe(one.name)
        add(unlocked(own) and setup(one.name) or ahead_of(one.name, {}))
        return
      end
    end
  end

  -- Which pace and packs the numbers are worked out for: those of the research at hand and of the next pack after them.
  local function size_up()
    local rank, packs = 1, {}
    for i, pack in ipairs(play.packs) do
      if producers(pack.name) ~= nil then
        rank = math.max(rank, i)
      end
      for _, one in ipairs(facts.research and facts.research.packs or {}) do
        if one.name == pack.name then
          rank = math.max(rank, i)
        end
      end
    end
    for i = 1, rank do
      packs[i] = play.packs[i].name
    end
    demands(packs, play.packs[rank].pace, play.packs[rank + 1] and play.packs[rank + 1].name)
  end

  -- Everything worth doing, by kind, each kind's own first thing first.
  function M.lists(seen)
    facts, producing, trail, aim, later = seen, nil, {}, nil, {}
    size_up()
    local lists = { now = {}, science = {}, safety = {}, supply = {}, rocket = {} }
    local flows = science(lists.science)
    safety(lists.safety, lists.now)
    reserves(lists.supply)
    rocket(lists.rocket)
    return lists, flows
  end

  -- The few to show: in the playbook's order, each kind that has something to say in it before any has a second one.
  function M.choose(seen, few)
    local lists = M.lists(seen)
    local keys, places, picked = {}, {}, 0
    -- The first of each kind, then the second of each, until the panel is full.
    local depth, deepest = 1, 1
    while picked < few and depth <= deepest do
      for _, kind in ipairs(play.order) do
        local task = lists[kind][depth]
        deepest = math.max(deepest, #lists[kind])
        if task and picked < few and not keys[task.key] then
          keys[task.key] = true
          places[kind] = places[kind] or {}
          table.insert(places[kind], task)
          picked = picked + 1
        end
      end
      depth = depth + 1
    end
    local shown = {}
    for _, kind in ipairs(play.order) do
      for _, task in ipairs(places[kind] or {}) do
        shown[#shown + 1] = task
      end
    end
    return shown
  end

  return M
end
