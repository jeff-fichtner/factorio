-- The panel at the top left, for one player only. Each task shows its bigger goal, the step, what it needs, where that is and why.
return function(steps, book)
  local M = {}
  local NAME = "guide-panel"
  local WIDTH = 330

  local ACCENT = { 0.98, 0.66, 0.22 }
  local QUIET = { 0.68, 0.68, 0.68 }
  local HAVE = "[color=0.4,0.9,0.4]"
  local CRAFT = "[color=1,0.85,0.35]"
  local LACK = "[color=1,0.55,0.4]"

  -- How much shows, one after the other with the key.
  M.FULL, M.TITLES, M.HIDDEN = 1, 2, 3

  local function label(parent, caption, font, color)
    local made = parent.add{ type = "label", caption = caption }
    made.style.font = font
    made.style.single_line = false
    made.style.maximal_width = WIDTH
    if color then
      made.style.font_color = color
    end
    return made
  end

  -- Whether the player can craft so many of an item by hand, right now, from what is in the bag.
  local function can_craft(player, item, count)
    local recipe = book.recipe(item)
    return recipe ~= nil and player.force.recipes[recipe.name].enabled and player.get_craftable_count(recipe.name) * recipe.yield >= count
  end

  -- "3/8" of each thing a task needs: green once it is in the bag, yellow while what is short can be crafted from the bag. For the silo,
  -- chests count too.
  local function needs_line(player, task, stock)
    local parts = { "" }
    for i, need in ipairs(task.needs) do
      local held = player.get_item_count(need[1])
      if task.stock and stock[need[1]] then
        held = held + stock[need[1]].n
      end
      parts[#parts + 1] = (i > 1 and "   " or "") .. book.icon(need[1]) .. " " .. (held >= need[2] and HAVE or can_craft(player, need[1], need[2] - held) and CRAFT or LACK) .. steps.whole(math.min(held, need[2])) .. "/" .. steps.whole(need[2]) .. "[/color]"
    end
    return parts
  end

  -- Where a task is, seen from the player; just what is there when the player is on another planet than the factory.
  local function where_line(player, task, surface)
    if player.physical_surface ~= surface then
      return task.place
    end
    local way = steps.way(player.physical_position, task.at)
    return { "", task.place, way and ": " .. way .. " of you." or ": right here." }
  end

  function M.close(player)
    local frame = player.gui.left[NAME]
    if frame then
      frame.destroy()
    end
  end

  -- What a drawn panel has parts for: a panel drawn for other tasks has none for these.
  local function shape(view, tasks)
    local parts = { view }
    for _, task in ipairs(tasks) do
      parts[#parts + 1] = task.key .. (task.needs and " needs" or "") .. (task.at and " at" or "")
    end
    return table.concat(parts, "|")
  end

  -- Draws the tasks anew. What is counted live is filled in by refresh.
  local function draw(player, view, tasks)
    M.close(player)
    local frame = player.gui.left.add{ type = "frame", name = NAME, direction = "vertical", tags = { shape = shape(view, tasks) } }
    for i, task in ipairs(tasks) do
      if i > 1 then
        frame.add{ type = "line" }
      end
      local box = frame.add{ type = "flow", name = "task" .. i, direction = "vertical" }
      box.style.vertical_spacing = 0
      if view == M.FULL then
        label(box, task.purpose, "default-small-semibold", ACCENT)
      end
      label(box, task.title, i == 1 and "default-large-bold" or "default-bold")
      if view == M.FULL then
        if task.detail then
          label(box, task.detail, "default")
        end
        if task.needs then
          local needs = label(box, "", "default-semibold")
          needs.name = "needs"
          needs.tooltip = "Green: you carry it. Yellow: you can craft the rest by hand from what you carry. Red: something is missing."
        end
        if task.at then
          local where = label(box, "", "default")
          where.name = "where"
          where.tags = { guide_task = i }
          where.tooltip = "Click to look at it on the map."
        end
        if task.why then
          label(box, task.why, "default-small", QUIET)
        end
      end
    end
  end

  -- Puts the tasks on the player's screen: drawn again only when changed is true or other tasks are on it, with the counts and the way
  -- there brought up to date.
  function M.show(player, view, tasks, stock, surface, changed)
    if view == M.HIDDEN or #tasks == 0 then
      M.close(player)
      return
    end
    local frame = player.gui.left[NAME]
    if changed or frame == nil or frame.tags.shape ~= shape(view, tasks) then
      draw(player, view, tasks)
      frame = player.gui.left[NAME]
    end
    if view ~= M.FULL then
      return
    end
    for i, task in ipairs(tasks) do
      local box = frame["task" .. i]
      if box.needs then
        box.needs.caption = needs_line(player, task, stock)
      end
      if box.where then
        box.where.caption = where_line(player, task, surface)
      end
    end
  end

  return M
end
