-- The guide's judgment: what a good player has at each point, and what follows what. Everything counted (costs, rates, what
-- stands, what is short) comes from the game. The numbers marked "measured" are from a fair game to the rocket, step 7 of
-- plans/2026-12-live-mod.md.
return {
  -- The order of the science packs, and what a factory that uses each one has: labs (measured: 2 at 0h15, 8 at 2h14, 16 at
  -- 5h09) and units of research a minute. The pace sizes what is set up: a rocket takes some 6,000 units, so 30 a minute is
  -- three to four hours of research.
  packs = {
    { name = "automation-science-pack", labs = 2, pace = 20, purpose = "Red science, so research runs by itself" },
    { name = "logistic-science-pack", labs = 8, pace = 30, purpose = "Green science, the way to oil" },
    { name = "chemical-science-pack", labs = 12, pace = 30, purpose = "Blue science, the way to rocket parts" },
    { name = "production-science-pack", labs = 16, pace = 30, purpose = "Purple science, for the silo" },
    { name = "utility-science-pack", labs = 16, pace = 30, purpose = "Yellow science, for the silo" },
  },

  -- What the first machines should bring a minute before research runs by machine (measured: 6 iron, 2 copper and 2 stone burner
  -- drills in the first 9 minutes).
  basics = {
    { item = "iron-plate", rate = 60, why = "Everything is made of it." },
    { item = "copper-plate", rate = 15, why = "For circuits and red science." },
    { item = "stone", rate = 15, why = "For furnaces." },
    { item = "coal", rate = 15, why = "Drills, furnaces and the boiler burn it." },
  },
  basics_purpose = "The first plates, for machines that do the work",

  -- Research in the order to reach the silo, each with the bigger goal it serves; what a technology waits for comes before it.
  -- Those with a note are not needed for the silo and are here because of it.
  path = {
    { "automation", "Getting machines to do the work" },
    { "gun-turret", "Keeping the factory standing", "Biters come once your smoke reaches a nest." },
    { "electric-mining-drill", "Getting machines to do the work", "Drills that need no coal and dig twice as fast." },
    { "logistics", "Getting machines to do the work" },
    { "logistic-science-pack", "Getting to green science" },
    { "steel-processing", "Getting ready for oil" },
    { "radar", "Finding oil and the next iron", "It fills in the map while you build. The silo waits for it too." },
    { "military", "Keeping the factory standing", "It opens better bullets." },
    { "physical-projectile-damage-1", "Keeping the factory standing", "Turrets that hit harder." },
    { "automation-2", "Getting ready for oil" },
    { "advanced-material-processing", "Getting ready for oil" },
    { "oil-processing", "Getting ready for oil" },
    { "electric-energy-distribution-1", "Getting ready for oil", "Poles that reach a far oil field or ore patch. The silo waits for it too." },
    { "chemical-science-pack", "Getting to blue science" },
    { "weapon-shooting-speed-1", "Keeping the factory standing", "Turrets that shoot faster." },
    { "physical-projectile-damage-2", "Keeping the factory standing", "Medium biters shrug off weak bullets." },
    { "research-speed-1", "Getting to the rocket sooner", "Every research after it takes less time." },
    { "advanced-oil-processing", "Making the parts of the rocket" },
    { "low-density-structure", "Making the parts of the rocket" },
    { "production-science-pack", "Getting to purple science" },
    { "utility-science-pack", "Getting to yellow science" },
    { "rocket-fuel", "Making the parts of the rocket" },
    { "concrete", "Getting ready for the silo" },
    { "rocket-silo", "The rocket silo" },
  },

  -- What the silo and the rocket are made of beside the science.
  silo = "rocket-silo",
  rocket_part = "rocket-part",
  rocket_purpose = "Building the rocket",

  -- The recipe meant for an item where it is not the one of the same name.
  recipes = {
    ["petroleum-gas"] = "basic-oil-processing",
    ["light-oil"] = "advanced-oil-processing",
    ["heavy-oil"] = "advanced-oil-processing",
    ["solid-fuel"] = "solid-fuel-from-light-oil",
  },

  -- Which machine to suggest for a kind of recipe: the first one unlocked.
  machines = {
    ["crafting"] = { "assembling-machine-2", "assembling-machine-1" },
    ["advanced-crafting"] = { "assembling-machine-2", "assembling-machine-1" },
    ["crafting-with-fluid"] = { "assembling-machine-3", "assembling-machine-2" },
    ["smelting"] = { "steel-furnace", "stone-furnace" },
    ["chemistry"] = { "chemical-plant" },
    ["oil-processing"] = { "oil-refinery" },
    ["rocket-building"] = { "rocket-silo" },
  },
  drills = { "electric-mining-drill", "burner-mining-drill" },
  pumpjack = "pumpjack",
  steam = { ["offshore-pump"] = 1, ["boiler"] = 1, ["steam-engine"] = 2 },

  -- The most machines one step asks for, so that a step stays something to do now.
  at_once = 8,
  -- Demand on top of science, for buildings and ammunition.
  spare = 1.25,

  power = {
    -- Of all the engines can give, the share in use from which more is wanted.
    full = 0.9,
  },

  safety = {
    purpose = "Keeping the factory standing",
    -- A nest counts as a threat when smoke is on it, or this near to a building, in tiles.
    near = 110,
    -- How far from the factory's edge a turret still covers the side a nest is on, in tiles.
    cover = 45,
    -- Loaded turrets wanted on a side with a threat, by how far the biters have evolved.
    turrets = { { 0, 2 }, { 0.1, 4 }, { 0.25, 8 }, { 0.5, 12 } },
    magazines = 10,
    -- Buildings lost to biters in this many minutes make it the first thing to do.
    lost_minutes = 5,
    -- Clearing a nest (measured: ten turrets carried forward and some 100 magazines against small biters, 16 and 350 later).
    clear = { reach = 170, turrets = { { 0, 10 }, { 0.2, 16 } }, magazines = { { 0, 100 }, { 0.2, 350 } }, evolution = 0.5 },
    -- Research that has to be there before biters reach an evolution (medium ones come at 0.21).
    research = {
      { 0.02, "gun-turret", "Biters come once your smoke reaches a nest." },
      { 0.1, "physical-projectile-damage-1", "Turrets that hit harder." },
      { 0.15, "weapon-shooting-speed-1", "Turrets that shoot faster." },
      { 0.2, "physical-projectile-damage-2", "Medium biters shrug off weak bullets." },
      { 0.25, "military-2", "Piercing rounds, for medium biters." },
      { 0.3, "weapon-shooting-speed-2", "Turrets that shoot faster." },
    },
  },

  -- When the next patch is opened (measured: the second run's iron ran out at 23 h, ten hours before the next was dug; the third opened its
  -- next at 7 h, two hours after blue science): from this research on, when the ones in use hold less than the rocket still takes, with
  -- something on top for buildings, ammunition and what biters break; and at any time when they last fewer hours than this.
  open_next_after = "chemical-science-pack",
  waste = 1.3,
  patch_hours = 2,
  -- What to look for before it is needed, because the way there is long (measured: found at 1h19, six wells 436 tiles off).
  find_early = {
    { item = "crude-oil", after = "automation", why = "Blue science needs it, and it is seldom near the start." },
  },
  patches = { "iron-ore", "copper-ore", "coal", "stone" },
  supply_purpose = "Ore for the whole way to the rocket",
  -- The walk that looks for what is not on the map, in tiles from the factory (measured: 5 minutes, and it showed the oil).
  scout_tiles = 330,

  -- The order of the kinds: what burns, then what Jeff asked for, science, safety and the rocket. Ore and oil that take long to reach
  -- come before the rocket, which waits for them.
  order = { "now", "science", "safety", "supply", "rocket" },
  -- Packs in chests that last this many minutes are enough for now; below that, what makes them is looked into as well.
  stock_lasts = 3,

  look = {
    -- A new look at the factory starts this many ticks after the last one.
    every = 300,
    -- Buildings read in one tick, and how many of them a chest counts as.
    buildings = 12,
    -- Chunks opened in one tick.
    visits = 2,
    chest = 3,
    -- The ground looked over, in chunks each way from the factory; one chunk a tick, faster the first time.
    chunks = 20,
    first_chunks = 6,
    -- Ticks before the ore of a chunk is added up again.
    ore_again = 36000,
    -- Distances between nests and parts of the factory worked out in one tick.
    compare = 2000,
  },
}
