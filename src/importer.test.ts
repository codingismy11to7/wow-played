import Database from "better-sqlite3"
import { mkdirSync, mkdtempSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { describe, expect,it } from "vitest"

import { initDb, parseWowPlayed, runImport } from "./importer.js"

describe("runImport", () => {
  it("imports characters from a WowPlayed.lua file", () => {
    const wowPath = mkdtempSync(join(tmpdir(), "wow-"))
    const accountDir = join(wowPath, "WTF", "Account", "TESTACCT", "SavedVariables")
    mkdirSync(accountDir, { recursive: true })
    writeFileSync(
      join(accountDir, "WowPlayed.lua"),
      `WowPlayedDB = {
\t["Stormrage"] = {
\t\t["Thrall"] = {
\t\t\t["class"] = "SHAMAN",
\t\t\t["race"] = "Orc",
\t\t\t["level"] = 80,
\t\t\t["spec"] = "Elemental",
\t\t\t["itemLevel"] = 639,
\t\t\t["guild"] = "Horde",
\t\t\t["gold"] = 500000,
\t\t\t["timePlayed"] = 86400,
\t\t\t["achievementPoints"] = 5000,
\t\t\t["lastSeen"] = 1720000000,
\t\t},
\t},
}
`,
    )

    const db = new Database(":memory:")
    initDb(db)
    const result = runImport(wowPath, db)

    expect(result.totalChars).toBe(1)
    expect(result.accountCount).toBe(1)

    const rows = db.prepare("SELECT * FROM characters").all() as {
      name: string
      server: string
      class: string
      race: string
      level: number
      spec: string
      item_level: number
      guild: string
      gold: number
      time_played: number
      achievement_points: number
      last_seen: string
    }[]
    expect(rows).toHaveLength(1)
    const r = rows[0]
    expect(r.name).toBe("Thrall")
    expect(r.server).toBe("Stormrage")
    expect(r.class).toBe("SHAMAN")
    expect(r.race).toBe("Orc")
    expect(r.level).toBe(80)
    expect(r.spec).toBe("Elemental")
    expect(r.item_level).toBe(639)
    expect(r.guild).toBe("Horde")
    expect(r.gold).toBe(500000)
    expect(r.time_played).toBe(86400)
    expect(r.achievement_points).toBe(5000)
    expect(r.last_seen).toBe(new Date(1720000000 * 1000).toISOString())
  })

  it("recovers from a previous crashed run that left shadow tables behind", () => {
    const wowPath = mkdtempSync(join(tmpdir(), "wow-"))
    const accountDir = join(wowPath, "WTF", "Account", "TESTACCT", "SavedVariables")
    mkdirSync(accountDir, { recursive: true })
    writeFileSync(
      join(accountDir, "WowPlayed.lua"),
      `WowPlayedDB = {
\t["Stormrage"] = {
\t\t["Arthas"] = {
\t\t\t["class"] = "DEATHKNIGHT",
\t\t\t["timePlayed"] = 500,
\t\t},
\t},
}
`,
    )

    const db = new Database(":memory:")
    initDb(db)

    db.exec(`
      CREATE TABLE characters_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account TEXT NOT NULL, server TEXT NOT NULL, name TEXT NOT NULL,
        class TEXT NOT NULL, time_played INTEGER NOT NULL,
        level INTEGER, race TEXT, spec TEXT, item_level INTEGER,
        guild TEXT, gold INTEGER, achievement_points INTEGER, last_seen TEXT
      );
      CREATE TABLE imports_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_path TEXT NOT NULL, imported_at TEXT NOT NULL, character_count INTEGER NOT NULL
      );
    `)

    expect(() => runImport(wowPath, db)).not.toThrow()

    const rows = db.prepare("SELECT name FROM characters").all() as { name: string }[]
    expect(rows[0].name).toBe("Arthas")
  })

  it("stores nameWithTitle, honor level, hearthstone, and professions", () => {
    const wowPath = mkdtempSync(join(tmpdir(), "wow-newfields-"))
    const accountDir = join(wowPath, "WTF", "Account", "TESTACCT", "SavedVariables")
    mkdirSync(accountDir, { recursive: true })
    writeFileSync(
      join(accountDir, "WowPlayed.lua"),
      `WowPlayedDB = {
\t["Stormrage"] = {
\t\t["Thrall"] = {
\t\t\t["class"] = "SHAMAN",
\t\t\t["timePlayed"] = 86400,
\t\t\t["nameWithTitle"] = "Champion Thrall",
\t\t\t["honorLevel"] = 150,
\t\t\t["hearthstone"] = "Orgrimmar",
\t\t\t["professions"] = "Mining:450:450",
\t\t},
\t},
}
`,
    )
    const db = new Database(":memory:")
    initDb(db)
    runImport(wowPath, db)
    const rows = db
      .prepare("SELECT name_with_title, honor_level, hearthstone, professions FROM characters")
      .all() as { name_with_title: string | null; honor_level: number | null; hearthstone: string | null; professions: string | null }[]
    expect(rows[0].name_with_title).toBe("Champion Thrall")
    expect(rows[0].honor_level).toBe(150)
    expect(rows[0].hearthstone).toBe("Orgrimmar")
    expect(JSON.parse(rows[0].professions!)).toEqual([{ name: "Mining", level: 450, max: 450 }])
  })

  it("replaces all characters on second import (atomic swap)", () => {
    const wowPath = mkdtempSync(join(tmpdir(), "wow-"))
    const accountDir = join(wowPath, "WTF", "Account", "TESTACCT", "SavedVariables")
    mkdirSync(accountDir, { recursive: true })
    const luaPath = join(accountDir, "WowPlayed.lua")

    writeFileSync(luaPath, `WowPlayedDB = {
\t["Stormrage"] = {
\t\t["Jaina"] = { ["class"] = "MAGE", ["timePlayed"] = 100 },
\t},
}
`)
    const db = new Database(":memory:")
    initDb(db)
    runImport(wowPath, db)

    writeFileSync(luaPath, `WowPlayedDB = {
\t["Stormrage"] = {
\t\t["Jaina"] = { ["class"] = "MAGE", ["timePlayed"] = 200 },
\t},
}
`)
    runImport(wowPath, db)

    const rows = db.prepare("SELECT time_played FROM characters").all() as { time_played: number }[]
    expect(rows).toHaveLength(1)
    expect(rows[0].time_played).toBe(200)
  })
})

describe("parseWowPlayed", () => {
  it("returns empty array when WowPlayedDB is absent", () => {
    expect(parseWowPlayed("")).toEqual([])
    expect(parseWowPlayed("SomeOtherVar = {}")).toEqual([])
  })

  it("parses a fully-populated character entry", () => {
    const lua = `WowPlayedDB = {
\t["Area 52"] = {
\t\t["Thrall"] = {
\t\t\t["achievementPoints"] = 5000,
\t\t\t["class"] = "SHAMAN",
\t\t\t["gold"] = 1234567,
\t\t\t["guild"] = "Some Guild",
\t\t\t["itemLevel"] = 639,
\t\t\t["lastSeen"] = 1720000000,
\t\t\t["level"] = 80,
\t\t\t["name"] = "Thrall",
\t\t\t["race"] = "Orc",
\t\t\t["realm"] = "Area 52",
\t\t\t["region"] = "US",
\t\t\t["spec"] = "Elemental",
\t\t\t["timePlayed"] = 86400,
\t\t},
\t},
}
`
    const results = parseWowPlayed(lua)
    expect(results).toHaveLength(1)
    const c = results[0]
    expect(c.name).toBe("Thrall")
    expect(c.server).toBe("Area 52")
    expect(c.class).toBe("SHAMAN")
    expect(c.race).toBe("Orc")
    expect(c.level).toBe(80)
    expect(c.spec).toBe("Elemental")
    expect(c.itemLevel).toBe(639)
    expect(c.guild).toBe("Some Guild")
    expect(c.gold).toBe(1234567)
    expect(c.timePlayed).toBe(86400)
    expect(c.achievementPoints).toBe(5000)
    expect(c.lastSeen).toBe(new Date(1720000000 * 1000).toISOString())
    expect(c.region).toBe("US")
  })

  it("parses a char-select-seeded entry (missing most fields)", () => {
    const lua = `WowPlayedDB = {
\t["Stormrage"] = {
\t\t["Jaina"] = {
\t\t\t["class"] = "MAGE",
\t\t\t["level"] = 70,
\t\t\t["name"] = "Jaina",
\t\t\t["race"] = "Human",
\t\t\t["realm"] = "Stormrage",
\t\t},
\t},
}
`
    const results = parseWowPlayed(lua)
    expect(results).toHaveLength(1)
    const c = results[0]
    expect(c.name).toBe("Jaina")
    expect(c.timePlayed).toBe(0)
    expect(c.spec).toBeNull()
    expect(c.guild).toBeNull()
    expect(c.gold).toBeNull()
    expect(c.lastSeen).toBeNull()
  })

  it("skips entries missing class", () => {
    const lua = `WowPlayedDB = {
\t["Realm"] = {
\t\t["Bob"] = {
\t\t\t["level"] = 10,
\t\t},
\t},
}
`
    expect(parseWowPlayed(lua)).toHaveLength(0)
  })

  it("parses multiple realms and multiple characters", () => {
    const lua = `WowPlayedDB = {
\t["Area 52"] = {
\t\t["Thrall"] = {
\t\t\t["class"] = "SHAMAN",
\t\t\t["timePlayed"] = 100,
\t\t},
\t\t["Garrosh"] = {
\t\t\t["class"] = "WARRIOR",
\t\t\t["timePlayed"] = 200,
\t\t},
\t},
\t["Stormrage"] = {
\t\t["Jaina"] = {
\t\t\t["class"] = "MAGE",
\t\t\t["timePlayed"] = 300,
\t\t},
\t},
}
`
    const results = parseWowPlayed(lua)
    expect(results).toHaveLength(3)
    const thrall = results.find(c => c.name === "Thrall")
    expect(thrall?.server).toBe("Area 52")
    expect(thrall?.timePlayed).toBe(100)
  })

  it("handles realm names with spaces and apostrophes as keys", () => {
    const lua = `WowPlayedDB = {
\t["Kel'Thuzad"] = {
\t\t["Arthas"] = {
\t\t\t["class"] = "DEATHKNIGHT",
\t\t\t["timePlayed"] = 999,
\t\t},
\t},
}
`
    const results = parseWowPlayed(lua)
    expect(results).toHaveLength(1)
    expect(results[0].server).toBe("Kel'Thuzad")
  })

  it("parses nameWithTitle, honor level, hearthstone, and professions", () => {
    const lua = `WowPlayedDB = {
\t["Stormrage"] = {
\t\t["Thrall"] = {
\t\t\t["class"] = "SHAMAN",
\t\t\t["timePlayed"] = 86400,
\t\t\t["nameWithTitle"] = "Champion Thrall",
\t\t\t["honorLevel"] = 150,
\t\t\t["hearthstone"] = "Orgrimmar",
\t\t\t["professions"] = "Mining:450:450;Herbalism:350:450",
\t\t},
\t},
}
`
    const results = parseWowPlayed(lua)
    expect(results).toHaveLength(1)
    const c = results[0]
    expect(c.nameWithTitle).toBe("Champion Thrall")
    expect(c.honorLevel).toBe(150)
    expect(c.hearthstone).toBe("Orgrimmar")
    expect(c.professions).toBe("[{\"name\":\"Mining\",\"level\":450,\"max\":450},{\"name\":\"Herbalism\",\"level\":350,\"max\":450}]")
  })

  it("returns null for missing title, honor level, hearthstone, and professions", () => {
    const lua = `WowPlayedDB = {
\t["Stormrage"] = {
\t\t["Arthas"] = {
\t\t\t["class"] = "DEATHKNIGHT",
\t\t\t["timePlayed"] = 500,
\t\t},
\t},
}
`
    const results = parseWowPlayed(lua)
    expect(results[0].nameWithTitle).toBeNull()
    expect(results[0].honorLevel).toBeNull()
    expect(results[0].hearthstone).toBeNull()
    expect(results[0].professions).toBeNull()
  })

  it("parses region and returns null when absent", () => {
    const withRegion = `WowPlayedDB = {
\t["Stormrage"] = {
\t\t["Thrall"] = { ["class"] = "SHAMAN", ["timePlayed"] = 100, ["region"] = "EU" },
\t},
}
`
    const withoutRegion = `WowPlayedDB = {
\t["Stormrage"] = {
\t\t["Thrall"] = { ["class"] = "SHAMAN", ["timePlayed"] = 100 },
\t},
}
`
    expect(parseWowPlayed(withRegion)[0].region).toBe("EU")
    expect(parseWowPlayed(withoutRegion)[0].region).toBeNull()
  })
})
