-- Forever Enchant Export: read-only profession snapshot. No external network or gameplay actions.
local T = C_TradeSkillUI
local function call(fn, ...)
    if type(fn) ~= "function" then return nil end
    local ok, a, b = pcall(fn, ...)
    if ok then return a, b end
end
local function output(message)
    print("|cffe6bf7dForever Enchant Export:|r " .. message)
end
local function jsonString(s)
    s = tostring(s or "")
    return '"' .. s:gsub('[%z\1-\31\\"]', function(c)
        local escapes = {['"']='\\"', ['\\']='\\\\', ['\n']='\\n', ['\r']='\\r', ['\t']='\\t', ['\b']='\\b', ['\f']='\\f'}
        return escapes[c] or string.format("\\u%04x", string.byte(c))
    end) .. '"'
end
local function number(n)
    if type(n) == "number" and n == n and n < math.huge and n > -math.huge then return tostring(n) end
    return "null"
end
local function jsonArray(parts) return "[" .. table.concat(parts, ",") .. "]" end
local function characterName()
    local first, surname = call(UnitName, "player")
    if first and surname and surname ~= "" then return first .. " " .. surname end
    return call(GetUnitName, "player", true) or first or "Unknown character"
end
local function isEnchanting(p)
    if type(p) ~= "table" then return false end
    return p.professionID == 333 or p.parentProfessionID == 333
        or (type(p.professionName) == "string" and p.professionName:lower():find("enchanting", 1, true) ~= nil)
        or (type(p.parentProfessionName) == "string" and p.parentProfessionName:lower():find("enchanting", 1, true) ~= nil)
end
local function itemName(id)
    local name = C_Item and (call(C_Item.GetItemNameByID,id) or call(C_Item.GetItemInfo,id))
    if type(name) == "string" and name ~= "" then return name, false end
    if C_Item then call(C_Item.RequestLoadItemDataByID,id) end
    return "Item #" .. tostring(id), true
end
local function scan()
    if not T or not T.GetAllRecipeIDs or not T.GetRecipeInfo then
        return nil, "The Forever profession API is not available in this client."
    end
    if call(T.IsTradeSkillLinked) or call(T.IsTradeSkillGuild) then
        return nil, "Close the linked/guild profession window and open your own Enchanting profession."
    end
    local base = call(T.GetBaseProfessionInfo)
    local child = call(T.GetChildProfessionInfo)
    if not isEnchanting(base) and not isEnchanting(child) then
        return nil, "Open your own Enchanting profession first, then run /enchant-export."
    end
    local p = child and child.skillLevel and child.maxSkillLevel and child.maxSkillLevel > 0 and child or base
    local ids = call(T.GetAllRecipeIDs)
    if type(ids) ~= "table" or #ids == 0 then return nil, "The recipe list is empty or still loading. Wait a few seconds with Enchanting open and try again." end
    local lines, seen, unknownNames, missingSchematic, missingInfo = {}, {}, 0, 0, 0
    local basic = Enum and Enum.CraftingReagentType and Enum.CraftingReagentType.Basic or 1
    for _, id in ipairs(ids) do
        if not seen[id] then
            seen[id] = true
            local info = call(T.GetRecipeInfo, id)
            if info == nil then missingInfo = missingInfo + 1 end
            if type(info) == "table" and info.learned == true and not info.isDummyRecipe and type(info.name) == "string" then
                local category = call(T.GetCategoryInfo, info.categoryID)
                local cat = type(category) == "table" and category.name or "Other"
                local desc = call(T.GetRecipeDescription, id, {})
                local schem = call(T.GetRecipeSchematic, id, false)
                local mats = {}
                local materialJSON = "null"
                if type(schem) == "table" and type(schem.reagentSlotSchematics) == "table" then
                    for _, slot in ipairs(schem.reagentSlotSchematics) do
                        if slot.reagentType == basic and tonumber(slot.quantityRequired) and slot.quantityRequired > 0 then
                            local options = slot.reagents
                            if type(options) == "table" and options[1] and options[1].itemID then
                                local itemID = options[1].itemID
                                local name, pending = itemName(itemID)
                                if pending then unknownNames = unknownNames + 1 end
                                local alternatives = {}
                                for i = 2, #options do
                                    if options[i].itemID then
                                        local alt, pendingAlt = itemName(options[i].itemID)
                                        if pendingAlt then unknownNames = unknownNames + 1 end
                                        alternatives[#alternatives+1] = jsonString(alt)
                                    end
                                end
                                mats[#mats+1] = '{"id":' .. number(itemID) .. ',"name":' .. jsonString(name) .. ',"quantity":' .. number(slot.quantityRequired) .. ',"alternatives":' .. jsonArray(alternatives) .. '}'
                            end
                        end
                    end
                    materialJSON = jsonArray(mats)
                else
                    missingSchematic = missingSchematic + 1
                end
                lines[#lines+1] = '{"id":' .. number(id) .. ',"name":' .. jsonString(info.name) .. ',"category":' .. jsonString(cat) .. ',"description":' .. jsonString(desc) .. ',"difficulty":' .. number(info.relativeDifficulty) .. ',"favorite":' .. (info.favorite == true and "true" or "false") .. ',"reagents":' .. materialJSON .. '}'
            end
        end
    end
    if #lines == 0 then return nil, "No learned Enchanting recipes found. Ensure your own profession is fully loaded." end
    if missingInfo > 0 then return nil, "Some recipe data is still unavailable (" .. missingInfo .. "). Wait and export again so the list is not incomplete." end
    local regionNumber = call(GetCurrentRegion)
    local regions = {[1]="US",[2]="KR",[3]="EU",[4]="TW",[5]="CN"}
    local exportedAt = call(date,"!%Y-%m-%dT%H:%M:%SZ")
    local stamp = type(exportedAt) == "string" and jsonString(exportedAt) or "null"
    local faction = call(UnitFactionGroup,"player") or ""
    local snapshot = '{\n"schema":1,"character":' .. jsonString(characterName()) .. ',"region":' .. jsonString(regions[regionNumber] or "") .. ',"faction":' .. jsonString(faction) .. ',"profession":"Enchanting","source":"WoW Forever addon","exportedAt":' .. stamp .. ',"skill":' .. number(p and p.skillLevel) .. ',"maxSkill":' .. number(p and p.maxSkillLevel) .. ',\n"recipes":[\n' .. table.concat(lines,",\n") .. '\n]}'
    return snapshot, tostring(#lines) .. " learned recipes exported." .. (unknownNames > 0 and (" " .. unknownNames .. " reagent names not cached; export again in a few seconds to improve names.") or "") .. (missingSchematic > 0 and (" Materials unavailable for " .. missingSchematic .. " recipes.") or "")
end

local frame, editBox, scroll, statusText
local function buildFrame()
    frame = CreateFrame("Frame", "ForeverEnchantExportFrame", UIParent, "BackdropTemplate")
    frame:SetSize(690,460)
    frame:SetPoint("CENTER")
    frame:SetFrameStrata("DIALOG")
    frame:EnableMouse(true)
    frame:SetMovable(true)
    frame:RegisterForDrag("LeftButton")
    frame:SetScript("OnDragStart", function(self) self:StartMoving() end)
    frame:SetScript("OnDragStop", function(self) self:StopMovingOrSizing() end)
    frame:SetBackdrop({bgFile="Interface\\Buttons\\WHITE8X8", edgeFile="Interface\\Buttons\\WHITE8X8", edgeSize=1})
    frame:SetBackdropColor(0.055,0.07,0.085,0.98)
    frame:SetBackdropBorderColor(0.65,0.52,0.29,1)
    local title = frame:CreateFontString(nil,"OVERLAY","GameFontNormalLarge")
    title:SetPoint("TOPLEFT",18,-18)
    title:SetText("Forever Enchant Export")
    local close = CreateFrame("Button",nil,frame,"UIPanelCloseButton")
    close:SetPoint("TOPRIGHT",-4,-4)
    statusText = frame:CreateFontString(nil,"OVERLAY","GameFontHighlightSmall")
    statusText:SetPoint("TOPLEFT",18,-46)
    statusText:SetPoint("RIGHT",-25,0)
    statusText:SetJustifyH("LEFT")
    statusText:SetWordWrap(true)
    local guide=frame:CreateFontString(nil,"OVERLAY","GameFontNormal")
    guide:SetPoint("BOTTOMLEFT",18,16)
    guide:SetText("Ctrl+A, Ctrl+C  |  Update data/character.json on GitHub")
    scroll = CreateFrame("ScrollFrame",nil,frame,"UIPanelScrollFrameTemplate")
    scroll:SetPoint("TOPLEFT",18,-88)
    scroll:SetPoint("BOTTOMRIGHT",-35,42)
    editBox=CreateFrame("EditBox",nil,scroll)
    editBox:SetMultiLine(true)
    editBox:SetAutoFocus(false)
    editBox:SetFontObject(ChatFontNormal)
    editBox:SetWidth(630)
    editBox:SetHeight(350)
    editBox:SetMaxLetters(0)
    editBox:SetScript("OnEscapePressed",function() frame:Hide() end)
    scroll:SetScrollChild(editBox)
    frame:Hide()
end
local function showExport()
    local snapshot,message=scan()
    if not snapshot then output(message);return end
    ForeverEnchantExportDB = ForeverEnchantExportDB or {}
    ForeverEnchantExportDB.lastExport=snapshot
    if not frame then buildFrame() end
    statusText:SetText(message)
    editBox:SetText(snapshot)
    -- Compact JSON uses one line per recipe; extra height covers wrapped material data.
    local _, lineCount=snapshot:gsub("\n","\n")
    editBox:SetHeight(math.max(350,(lineCount+math.ceil(#snapshot/100))*15))
    frame:Show()
    scroll:SetVerticalScroll(0)
    editBox:SetFocus()
    editBox:HighlightText()
    output(message .. " Press Ctrl+C to copy.")
end
SLASH_FOREVERENCHANTEXPORT1="/enchant-export"
SLASH_FOREVERENCHANTEXPORT2="/eeexport"
SlashCmdList.FOREVERENCHANTEXPORT=showExport
