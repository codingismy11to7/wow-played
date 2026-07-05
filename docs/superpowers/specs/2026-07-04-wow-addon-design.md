# WowPlayed Addon Design

**Date:** 2026-07-04
**Scope:** WoW addon (Lua) + service-side integration. UI changes deferred.

## Goal

Replace the existing dependency on `AccountPlayed.lua` (AccountPlayed addon) and
`DataStore.lua` / `DataStore_Characters.lua` (Altoholic/DataStore) with a first-
party addon that collects a richer set of per-character data and writes it to a
single SavedVariables file the service can read.

## Architecture

Two moving parts:

1. **WoW addon (`addon/WowPlayed/`)** — Lua addon bundled inside the
`wow-played` repo. Collects per-character data via event handlers and a periodic
timer, writing to an account-scoped `WowPlayedDB` SavedVariables table. Data
accumulates across sessions as you cycle through characters.

2. **Service changes** — Three additions to the existing server:
   - **Addon sync** in the existing tick: compare bundled files against
     `{wowPath}/Interface/AddOns/WowPlayed/`, copy any that differ.
   - **New parser** in `importer.ts`: single `parseWowPlayed` function replaces
     the current `parseLua` + `parseDataStore` pair.
   - **Schema additions**: new nullable columns for the expanded field set.

Old `AccountPlayed.lua` and DataStore parsing are dropped entirely — clean
break, no backward compatibility.

## Addon Structure

Two files in `addon/WowPlayed/`:

### `WowPlayed.toc`

```
## Interface: 110107
## Title: WowPlayed
## Notes: Tracks per-character data for the wow-played explorer
## Version: 1.0.0
## SavedVariables: WowPlayedDB

WowPlayed.lua
```

`SavedVariables: WowPlayedDB` declares an account-scoped table. WoW persists it across sessions; all characters on the account share the same file.

### SavedVariables Data Model

Nested table keyed by realm then character name — avoids ambiguity since realm names can contain spaces and apostrophes:

```lua
WowPlayedDB = {
  ["Area 52"] = {
    ["Thrall"] = {
      name             = "Thrall",
      realm            = "Area 52",
      class            = "SHAMAN",      -- uppercase internal class ID
      race             = "Orc",
      level            = 80,
      spec             = "Elemental",   -- display name from GetSpecializationInfo
      itemLevel        = 639,           -- equipped ilvl from GetAverageItemLevel
      guild            = "Some Guild",  -- nil if unguilded
      gold             = 1234567,       -- copper; convert to g/s/c in display
      timePlayed       = 86400,         -- seconds, from TIME_PLAYED_MSG
      achievementPoints = 5000,
      lastSeen         = 1720000000,    -- unix timestamp (GetServerTime())
    },
  },
}
```

## Event Handling

A single hidden frame registers all events. A module-level `currentChar` table holds working state for the active session; events mutate it in place and write to `WowPlayedDB` after each mutation.

| Event | Action |
|---|---|
| `PLAYER_ENTERING_WORLD` | Snapshot all data (level, class, race, spec, ilvl, guild, gold, AP). Call `RequestTimePlayed()`. Start 5-minute ticker. Write to `WowPlayedDB`. |
| `TIME_PLAYED_MSG` | Args: `(totalSeconds, levelSeconds)`. Store `totalSeconds`. Write. |
| `PLAYER_LEVEL_UP` | Update `level`. Write. |
| `PLAYER_SPECIALIZATION_CHANGED` | Update `spec` via `GetSpecializationInfo()`. Write. |
| `PLAYER_MONEY` | Update `gold` via `GetMoney()`. Write. |
| `PLAYER_EQUIPMENT_CHANGED` | Update `itemLevel` via `GetAverageItemLevel()` (equipped value). Write. |
| `ACHIEVEMENT_EARNED` | Update `achievementPoints` via `GetTotalAchievementPoints()`. Write. |
| `PLAYER_LOGOUT` | Final flush — write current in-memory `currentChar` state. No new server requests. |
| `CHARACTER_LIST_UPDATE` | Character select screen. Iterate `C_CharacterList`, seed missing entries with name/realm/class/race/level. Never overwrites richer in-game data. |

**5-minute ticker:** Started on `PLAYER_ENTERING_WORLD` via `C_Timer.NewTicker(300, ...)`. Calls `RequestTimePlayed()` each tick to keep `timePlayed` fresh throughout the session. The existing `TIME_PLAYED_MSG` handler captures and writes the result — no extra logic needed. Keeps the value at most 5 minutes stale at logout.

## Service Changes

### Addon Sync

A `syncAddon(wowPath)` function runs at the start of each tick, before the
mtime/import check. It compares each file in `addon/WowPlayed/` against the
corresponding file in `{wowPath}/Interface/AddOns/WowPlayed/` by content,
copying any that differ or are absent. No version field — content comparison
is sufficient.

### `importer.ts` Changes

**Removed:**

- `parseLua`
- `parseDataStore`
- `sliceTopLevelTable`
- `normalize`
- `levelKey`

**Changed:**

- `findAccounts` looks for `WowPlayed.lua` instead of `AccountPlayed.lua`
- `collectMtimes` in `server.ts` watches only `WowPlayed.lua` per account (drops the DataStore file paths)

**Added:**

- `parseWowPlayed(content: string): Character[]` — parses the nested `WowPlayedDB[realm][name]` structure and returns a flat array of characters with all fields

`runImport` calls `parseWowPlayed` instead of the old pair.

### DB Schema — New Columns

Added to the `characters` table. All nullable, since character-select-seeded entries won't have full in-game data:

| Column | Type | Notes |
|---|---|---|
| `race` | `TEXT` | e.g. `"Orc"` |
| `spec` | `TEXT` | e.g. `"Elemental"` |
| `item_level` | `INTEGER` | equipped ilvl |
| `guild` | `TEXT` | null if unguilded |
| `gold` | `INTEGER` | copper |
| `achievement_points` | `INTEGER` | |
| `last_seen` | `TEXT` | ISO timestamp |

The shadow-table swap pattern in `runImport` handles schema changes without a migration — the new columns land automatically on the next import.

## Out of Scope

- UI changes to display the new fields (deferred to a separate design)
- Backward compatibility with `AccountPlayed.lua` or DataStore files
- Addon distribution outside the `wow-played` repo
