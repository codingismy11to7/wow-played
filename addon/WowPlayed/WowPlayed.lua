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
  return math.floor(equipped)
end

local function getGuildName()
  local name = GetGuildInfo("player")
  return name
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
  local name, realm = UnitFullName("player")
  if not realm or realm == "" then
    realm = GetRealmName()
  end
  local _, classFilename = UnitClass("player")
  local _, race = UnitRace("player")

  -- Preserve existing timePlayed if we haven't received TIME_PLAYED_MSG yet
  local prevPlayed = 0
  if WowPlayedDB[realm] and WowPlayedDB[realm][name] then
    prevPlayed = WowPlayedDB[realm][name].timePlayed or 0
  end

  currentChar = {
    name             = name,
    realm            = realm,
    class            = classFilename,
    race             = race,
    level            = UnitLevel("player"),
    spec             = getSpecName(),
    itemLevel        = getEquippedIlvl(),
    guild            = getGuildName(),
    gold             = GetMoney(),
    timePlayed       = prevPlayed,
    achievementPoints = GetTotalAchievementPoints(),
    lastSeen         = GetServerTime(),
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

  elseif event == "PLAYER_LOGOUT" then
    if currentChar then
      currentChar.lastSeen = GetServerTime()
      save()
    end
    if ticker then
      ticker:Cancel()
      ticker = nil
    end

  elseif event == "CHARACTER_LIST_UPDATE" then
    -- Seed basic data for all characters visible on the character select screen.
    -- C_CharacterList API varies by patch; verify against current retail docs if this fails.
    -- Fallback: GetNumCharacters() / GetCharacterInfo(index) for older API.
    local numChars = C_CharacterList.GetNumCharacters()
    for i = 1, numChars do
      local info = C_CharacterList.GetCharacterListEntry(i)
      if info and info.name and info.name ~= "" then
        local realm = info.realmName
        local name  = info.name
        if not WowPlayedDB[realm] then
          WowPlayedDB[realm] = {}
        end
        if not WowPlayedDB[realm][name] then
          WowPlayedDB[realm][name] = {
            name             = name,
            realm            = realm,
            class            = info.classFilename,
            race             = info.raceFilename,
            level            = info.experienceLevel,
            spec             = nil,
            itemLevel        = nil,
            guild            = nil,
            gold             = nil,
            timePlayed       = nil,
            achievementPoints = nil,
            lastSeen         = nil,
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
