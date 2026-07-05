if not WowPlayedDB then
  WowPlayedDB = {}
end

local frame = CreateFrame("Frame", "WowPlayedFrame")
frame:RegisterEvent("PLAYER_ENTERING_WORLD")
frame:RegisterEvent("TIME_PLAYED_MSG")
frame:RegisterEvent("PLAYER_LEVEL_UP")
frame:RegisterEvent("PLAYER_SPECIALIZATION_CHANGED")
frame:RegisterEvent("PLAYER_MONEY")
frame:RegisterEvent("PLAYER_EQUIPMENT_CHANGED")
frame:RegisterEvent("ACHIEVEMENT_EARNED")
frame:RegisterEvent("PLAYER_LOGOUT")
frame:RegisterEvent("CHARACTER_LIST_UPDATE")
frame:RegisterEvent("UPDATE_SELECTED_TITLE")
frame:RegisterEvent("HONOR_LEVEL_UPDATE")
frame:RegisterEvent("SKILL_LINES_CHANGED")
frame:RegisterEvent("PLAYER_GUILD_UPDATE")

local RACE_DISPLAY = {
  BloodElf           = "Blood Elf",
  DarkIronDwarf      = "Dark Iron Dwarf",
  Draenei            = "Draenei",
  Dracthyr           = "Dracthyr",
  Dwarf              = "Dwarf",
  EarthenDwarf       = "Earthen",
  Gnome              = "Gnome",
  Goblin             = "Goblin",
  HighmountainTauren = "Highmountain Tauren",
  Human              = "Human",
  KulTiran           = "Kul Tiran",
  LightforgedDraenei = "Lightforged Draenei",
  MagharOrc          = "Mag'har Orc",
  Mechagnome         = "Mechagnome",
  NightElf           = "Night Elf",
  Nightborne         = "Nightborne",
  Orc                = "Orc",
  Pandaren           = "Pandaren",
  Tauren             = "Tauren",
  Troll              = "Troll",
  Undead             = "Undead",
  VoidElf            = "Void Elf",
  Vulpera            = "Vulpera",
  Worgen             = "Worgen",
  ZandalariTroll     = "Zandalari Troll",
}

local currentChar = nil
local ticker = nil

local function getSpecName()
  local specIndex = GetSpecialization()
  if not specIndex then return nil end
  local _, name = GetSpecializationInfo(specIndex)
  return name
end

local function getEquippedIlvl()
  local _, equipped = GetAverageItemLevel()
  return math.floor(equipped or 0)
end

local function getGuildName()
  local name = GetGuildInfo("player")
  return name
end

local function getTitle()
  local index = GetCurrentTitle()
  if not index or index == -1 then return nil end
  local name = GetTitleName(index)
  return name
end

local function getProfessions()
  local prof1, prof2, archaeology, fishing, cooking = GetProfessions()
  local result = {}
  local slots = { prof1, prof2, archaeology, fishing, cooking }
  for i = 1, 5 do
    local idx = slots[i]
    if idx then
      local name, _, rank, maxRank = GetProfessionInfo(idx)
      if name then
        result[#result + 1] = name .. ":" .. rank .. ":" .. maxRank
      end
    end
  end
  if #result == 0 then return nil end
  return table.concat(result, ";")
end

local function save()
  if not currentChar then return end
  local realm = currentChar.realm
  if not WowPlayedDB[realm] then
    WowPlayedDB[realm] = {}
  end
  WowPlayedDB[realm][currentChar.name] = currentChar
end

local function snapshot()
  local name = UnitName("player")
  local realm = GetRealmName()
  local _, classFilename = UnitClass("player")
  local race = UnitRace("player")
  local faction = UnitFactionGroup("player")

  -- Preserve existing timePlayed if we haven't received TIME_PLAYED_MSG yet
  local prevPlayed = 0
  if WowPlayedDB[realm] and WowPlayedDB[realm][name] then
    prevPlayed = WowPlayedDB[realm][name].timePlayed or 0
  end

  currentChar = {
    name              = name,
    realm             = realm,
    class             = classFilename,
    race              = race,
    faction           = faction,
    level             = UnitLevel("player"),
    spec              = getSpecName(),
    itemLevel         = getEquippedIlvl(),
    guild             = getGuildName(),
    gold              = GetMoney(),
    timePlayed        = prevPlayed,
    achievementPoints = GetTotalAchievementPoints(),
    lastSeen          = GetServerTime(),
    title             = getTitle(),
    honorLevel        = UnitHonorLevel("player"),
    hearthstone       = GetBindLocation(),
    professions       = getProfessions(),
  }
  save()
end

frame:SetScript("OnEvent", function(self, event, ...)
  if event == "PLAYER_ENTERING_WORLD" then
    snapshot()
    RequestTimePlayed()
    if ticker then ticker:Cancel() end
    ticker = C_Timer.NewTicker(300, function() RequestTimePlayed() end)

  elseif event == "TIME_PLAYED_MSG" then
    local totalSeconds = ...
    if currentChar then
      currentChar.timePlayed = totalSeconds
      currentChar.lastSeen = GetServerTime()
      save()
    end

  elseif event == "PLAYER_LEVEL_UP" then
    if currentChar then
      currentChar.level = UnitLevel("player")
      currentChar.lastSeen = GetServerTime()
      save()
    end

  elseif event == "PLAYER_SPECIALIZATION_CHANGED" then
    if currentChar then
      currentChar.spec = getSpecName()
      currentChar.lastSeen = GetServerTime()
      save()
    end

  elseif event == "PLAYER_MONEY" then
    if currentChar then
      currentChar.gold = GetMoney()
      currentChar.lastSeen = GetServerTime()
      save()
    end

  elseif event == "PLAYER_EQUIPMENT_CHANGED" then
    if currentChar then
      currentChar.itemLevel = getEquippedIlvl()
      currentChar.lastSeen = GetServerTime()
      save()
    end

  elseif event == "ACHIEVEMENT_EARNED" then
    if currentChar then
      currentChar.achievementPoints = GetTotalAchievementPoints()
      currentChar.lastSeen = GetServerTime()
      save()
    end

  elseif event == "UPDATE_SELECTED_TITLE" then
    if currentChar then
      currentChar.title = getTitle()
      currentChar.lastSeen = GetServerTime()
      save()
    end

  elseif event == "HONOR_LEVEL_UPDATE" then
    if currentChar then
      currentChar.honorLevel = UnitHonorLevel("player")
      currentChar.lastSeen = GetServerTime()
      save()
    end

  elseif event == "SKILL_LINES_CHANGED" then
    if currentChar then
      currentChar.professions = getProfessions()
      currentChar.lastSeen = GetServerTime()
      save()
    end

  elseif event == "PLAYER_GUILD_UPDATE" then
    if currentChar then
      currentChar.guild    = getGuildName()
      currentChar.lastSeen = GetServerTime()
      save()
    end

  elseif event == "PLAYER_LOGOUT" then
    if currentChar then
      currentChar.level       = UnitLevel("player")
      currentChar.hearthstone = GetBindLocation()
      currentChar.lastSeen    = GetServerTime()
      save()
    end
    if ticker then
      ticker:Cancel()
      ticker = nil
    end

  elseif event == "CHARACTER_LIST_UPDATE" then
    -- NOTE: WoW addons load after world-entry, not on character select, so this
    -- event may not fire in practice. Kept as a bonus for any in-game triggers.
    local numChars = C_CharacterList.GetNumCharacters()
    if not numChars or numChars == 0 then return end
    for i = 1, numChars do
      local info = C_CharacterList.GetCharacterListEntry(i)
      if info and info.name and info.name ~= "" then
        local realm = info.realmName
        local name  = info.name
        if not WowPlayedDB[realm] then
          WowPlayedDB[realm] = {}
        end
        if not WowPlayedDB[realm][name] then
          -- factionGroup: 0 = Horde, 1 = Alliance
          local faction = info.factionGroup == 1 and "Alliance" or "Horde"
          WowPlayedDB[realm][name] = {
            name              = name,
            realm             = realm,
            class             = info.classFilename,
            race              = RACE_DISPLAY[info.raceFilename] or info.raceFilename,
            faction           = faction,
            level             = info.experienceLevel,
            spec              = nil,
            itemLevel         = nil,
            guild             = nil,
            gold              = nil,
            timePlayed        = nil,
            achievementPoints = nil,
            lastSeen          = nil,
            title             = nil,
            honorLevel        = nil,
            hearthstone       = nil,
            professions       = nil,
          }
        else
          -- Update level if char select shows a higher value
          local stored = WowPlayedDB[realm][name]
          if info.experienceLevel and (not stored.level or info.experienceLevel > stored.level) then
            stored.level = info.experienceLevel
          end
        end
      end
    end
  end
end)
