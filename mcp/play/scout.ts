import { Link } from "../src/link.ts";
import { OwnGame } from "../src/own-game.ts";

/** Compares maps before a run is begun, as a player does in the map generator's preview: node play/scout.ts <data folder> <port> <first seed> <count> */

const [data, port, first, count] = process.argv.slice(2);
const install = process.env.FACTORIO_INSTALL;
if (install === undefined || data === undefined || port === undefined || first === undefined || count === undefined) {
  throw new Error("FACTORIO_INSTALL and the four arguments are needed");
}
const link = new Link(Number(port));
const game = new OwnGame({ install, data, port: Number(port), window: false }, link);

const LOOK = `
local s = game.surfaces[1]
s.request_to_generate_chunks({0,0}, 11)
s.force_generate_chunk_requests()
local out = {}
for _, name in ipairs{"iron-ore","copper-ore","coal","stone","crude-oil"} do
  local cells = {}
  for _, e in pairs(s.find_entities_filtered{ name = name, position = {0,0}, radius = 350 }) do
    local k = math.floor(e.position.x/8) .. "," .. math.floor(e.position.y/8)
    local c = cells[k]
    if c == nil then c = { x = math.floor(e.position.x/8), y = math.floor(e.position.y/8), n = 0, amount = 0, sx = 0, sy = 0 } cells[k] = c end
    c.n, c.amount, c.sx, c.sy = c.n + 1, c.amount + e.amount, c.sx + e.position.x, c.sy + e.position.y
  end
  local patches = {}
  local reach = name == "crude-oil" and 3 or 1
  for _, c in pairs(cells) do
    if not c.seen then
      c.seen = true
      local p, stack = { n = 0, amount = 0, sx = 0, sy = 0 }, { c }
      while #stack > 0 do
        local t = table.remove(stack)
        p.n, p.amount, p.sx, p.sy = p.n + t.n, p.amount + t.amount, p.sx + t.sx, p.sy + t.sy
        for dx = -reach, reach do for dy = -reach, reach do
          local o = cells[(t.x+dx) .. "," .. (t.y+dy)]
          if o ~= nil and not o.seen then o.seen = true stack[#stack+1] = o end
        end end
      end
      local x, y = math.floor(p.sx/p.n), math.floor(p.sy/p.n)
      patches[#patches+1] = { x = x, y = y, d = math.floor(math.sqrt(x*x+y*y)), n = p.n, k = math.floor(p.amount/1000) }
    end
  end
  table.sort(patches, function(a,b) return a.d < b.d end)
  local text = {}
  for i = 1, math.min(3, #patches) do local p = patches[i] text[i] = p.x .. "," .. p.y .. " d" .. p.d .. " n" .. p.n .. " " .. p.k .. "k" end
  out[name] = table.concat(text, " | ")
end
local w = nil
for _, r in ipairs{40, 80, 160, 320} do
  local tiles = s.find_tiles_filtered{ position = {0,0}, radius = r, collision_mask = "water_tile" }
  for _, t in pairs(tiles) do local d = math.sqrt(t.position.x^2 + t.position.y^2) if w == nil or d < w.d then w = { d = d, x = t.position.x, y = t.position.y } end end
  if w ~= nil then break end
end
out.water = w and (w.x .. "," .. w.y .. " d" .. math.floor(w.d)) or "none"
local nests, near = 0, nil
for _, e in pairs(s.find_entities_filtered{ type = "unit-spawner", position = {0,0}, radius = 350 }) do
  nests = nests + 1
  local d = math.sqrt(e.position.x^2 + e.position.y^2)
  if near == nil or d < near.d then near = { d = d, x = e.position.x, y = e.position.y } end
end
out.nests = nests .. (near and (" nearest " .. math.floor(near.x) .. "," .. math.floor(near.y) .. " d" .. math.floor(near.d)) or "")
return out`;

for (let seed = Number(first); seed < Number(first) + Number(count); seed++) {
  await game.create({ name: `scout-${seed}`, seed }, false);
  console.log(seed, JSON.stringify(await link.request("lua", { code: LOOK, depth: 4 }, 60_000)));
  await game.stop({ discard: true });
}
link.close();
