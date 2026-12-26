-- What the game's prototypes say: recipes, machines and technologies. The same for every save, so it is worked out once per session
-- and never saved.
return function(play)
  local M = {}
  local MINUTE = 60

  local function category_of(recipe)
    local list = recipe.categories
    return list and list[1] or "crafting"
  end

  local function amount_of(product)
    return (product.amount or ((product.amount_min or 1) + (product.amount_max or 1)) / 2) * (product.probability or 1)
  end

  -- Units a minute a drill of mining speed 1 digs of each resource, from a well at its full yield.
  local resources = {}
  for name, entity in pairs(prototypes.get_entity_filtered{ { filter = "type", type = "resource" } }) do
    local mined, units = entity.mineable_properties, 0
    for _, product in pairs(mined.products or {}) do
      units = units + amount_of(product)
    end
    resources[name] = units * MINUTE / mined.mining_time
  end

  local unlockers = {}
  for name, technology in pairs(prototypes.technology) do
    for _, effect in pairs(technology.effects) do
      if effect.type == "unlock-recipe" then
        unlockers[effect.recipe] = unlockers[effect.recipe] or {}
        table.insert(unlockers[effect.recipe], name)
      end
    end
  end

  local kept = {}
  -- The recipe meant for an item: { name, energy, ingredients, yield, category, enabled, unlockers }, or nil when nothing crafts it.
  function M.recipe(item)
    if kept[item] == nil then
      local recipe = prototypes.recipe[play.recipes[item] or item]
      local found = false
      if recipe ~= nil and not resources[item] and item ~= "water" then
        found = { name = recipe.name, energy = recipe.energy, ingredients = {}, category = category_of(recipe), enabled = recipe.enabled, unlockers = unlockers[recipe.name] or {}, yield = 1 }
        for _, one in ipairs(recipe.ingredients) do
          found.ingredients[#found.ingredients + 1] = { name = one.name, amount = one.amount, type = one.type }
        end
        for i, one in ipairs(recipe.products) do
          if one.name == item then
            found.yield = recipe.get_product_amount(i)
          end
        end
      end
      kept[item] = found
    end
    return kept[item] or nil
  end

  -- What any recipe takes and gives, by its own name.
  function M.exact(name)
    local recipe = prototypes.recipe[name]
    return { ingredients = recipe.ingredients, products = recipe.products, energy = recipe.energy }
  end

  function M.is_resource(item)
    return resources[item] ~= nil
  end

  function M.is_fluid(item)
    return prototypes.fluid[item] ~= nil
  end

  function M.electric(machine)
    return prototypes.entity[machine].electric_energy_source_prototype ~= nil
  end

  -- Crafts a minute of one machine.
  function M.crafts(machine, energy)
    return prototypes.entity[machine].get_crafting_speed() * MINUTE / energy
  end

  -- Units a minute one drill digs; of a well, at its full yield.
  function M.digs(drill, resource)
    return prototypes.entity[drill].mining_speed * resources[resource]
  end

  -- How much a well gives, as a share of its full yield. Ore is dug at full speed to its last piece.
  function M.yield(entity)
    local prototype = entity.prototype
    return prototype.infinite_resource and entity.amount / prototype.normal_resource_amount or 1
  end

  -- Watts of one steam engine.
  function M.engine_power()
    return prototypes.entity["steam-engine"].get_max_power_output() * MINUTE
  end

  function M.technology(name)
    local technology = prototypes.technology[name]
    if technology == nil then
      error("guide: the game has no technology named " .. name)
    end
    return technology
  end

  -- The game's own name of an item, a fluid, a building or a technology.
  function M.name(thing)
    local prototype = prototypes.item[thing] or prototypes.fluid[thing] or prototypes.entity[thing]
    return prototype and prototype.localised_name or thing
  end

  function M.icon(thing)
    if prototypes.item[thing] then
      return "[item=" .. thing .. "]"
    elseif prototypes.fluid[thing] then
      return "[fluid=" .. thing .. "]"
    elseif prototypes.entity[thing] then
      return "[entity=" .. thing .. "]"
    end
    return ""
  end

  local raws = {}
  -- What one of an item takes out of the ground, all told: { [resource] = amount }.
  function M.raw(item)
    if raws[item] == nil then
      local sum = {}
      raws[item] = sum
      local recipe = M.recipe(item)
      if resources[item] then
        sum[item] = 1
      end
      for _, one in ipairs(recipe and recipe.ingredients or {}) do
        for resource, amount in pairs(M.raw(one.name)) do
          sum[resource] = (sum[resource] or 0) + amount * one.amount / recipe.yield
        end
      end
    end
    return raws[item]
  end

  -- Every item and fluid that goes into the science packs, the silo and the rocket.
  local wanted = {}
  local function want(item)
    if wanted[item] then
      return
    end
    wanted[item] = true
    local recipe = M.recipe(item)
    for _, one in ipairs(recipe and recipe.ingredients or {}) do
      want(one.name)
    end
  end
  for _, pack in ipairs(play.packs) do
    want(pack.name)
  end
  for _, basic in ipairs(play.basics) do
    want(basic.item)
  end
  want(play.silo)
  want(play.rocket_part)
  want("firearm-magazine")
  M.wanted = wanted

  return M
end
