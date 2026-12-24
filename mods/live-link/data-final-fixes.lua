-- The data stage: changes to prototypes, applied when the game starts, after every other mod's data.
-- They are kept in changes.lua in this mod's folder in the game, written by the factorio-live server
-- (never in the repo): return { { name = "...", code = "Lua run with data, mods and settings" }, ... },
-- applied in order. A change that fails stops the game's start with its name, as a broken mod does.
-- Those applied, names and code, are recorded in a mod-data prototype, which the running game reads.

local found, changes = pcall(require, "changes")
if not found then
  if not string.find(tostring(changes), "not found", 1, true) then
    error("Live Link: changes.lua could not be read: " .. tostring(changes))
  end
  changes = {}
end

local names, codes = {}, {}
for i, change in ipairs(changes) do
  local chunk, err = load(change.code, "=change " .. change.name, "t", _ENV)
  if chunk == nil then
    error("Live Link change " .. change.name .. ": " .. tostring(err))
  end
  local ran, failure = pcall(chunk)
  if not ran then
    error("Live Link change " .. change.name .. ": " .. tostring(failure))
  end
  names[i], codes[change.name] = change.name, change.code
end

data:extend{ { type = "mod-data", name = "live-link-changes", data = { names = names, codes = codes } } }
