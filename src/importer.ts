import Database from "better-sqlite3"
import { readdirSync,readFileSync, statSync } from "fs"
import { join } from "path"

export interface Character {
  account: string
  server: string
  name: string
  class: string
  region: string | null
  timePlayed: number
  level: number | null
  race: string | null
  faction: string | null
  spec: string | null
  itemLevel: number | null
  guild: string | null
  gold: number | null
  achievementPoints: number | null
  lastSeen: string | null
  nameWithTitle: string | null
  honorLevel: number | null
  hearthstone: string | null
  professions: string | null
}

const extractBody = (content: string, from: number): string | null => {
  let depth = 1
  let i = from
  while (i < content.length && depth > 0) {
    if (content[i] === "{") depth++
    else if (content[i] === "}") depth--
    i++
  }
  return depth === 0 ? content.slice(from, i - 1) : null
}

const iterateBlocks = (body: string): { key: string; blockBody: string }[] => {
  const results: { key: string; blockBody: string }[] = []
  const keyRegex = /\["([^"]+)"\]\s*=\s*\{/g
  let m: RegExpExecArray | null
  while ((m = keyRegex.exec(body)) !== null) {
    const bodyStart = m.index + m[0].length
    const blockBody = extractBody(body, bodyStart)
    if (blockBody === null) continue
    results.push({ key: m[1], blockBody })
    keyRegex.lastIndex = bodyStart + blockBody.length + 1
  }
  return results
}

const parseFields = (body: string): Record<string, string | number> => {
  const fields: Record<string, string | number> = {}
  const strRegex = /\["([^"]+)"\]\s*=\s*"([^"]*)"/g
  let m: RegExpExecArray | null
  while ((m = strRegex.exec(body)) !== null) fields[m[1]] = m[2]
  const numRegex = /\["([^"]+)"\]\s*=\s*(-?\d+(?:\.\d+)?)/g
  while ((m = numRegex.exec(body)) !== null) {
    if (!(m[1] in fields)) fields[m[1]] = parseFloat(m[2])
  }
  return fields
}

const parseProfessions = (raw: unknown): string | null => {
  if (typeof raw !== "string" || raw === "") return null
  const entries = raw.split(";").filter(Boolean).map(entry => {
    const [name, level, max] = entry.split(":")
    return { name, level: parseInt(level, 10), max: parseInt(max, 10) }
  })
  return JSON.stringify(entries)
}

export const parseWowPlayed = (content: string): Omit<Character, "account">[] => {
  const results: Omit<Character, "account">[] = []
  const marker = "WowPlayedDB = {"
  const start = content.indexOf(marker)
  if (start === -1) return results
  const dbBody = extractBody(content, start + marker.length)
  if (!dbBody) return results

  for (const { key: realm, blockBody: realmBody } of iterateBlocks(dbBody)) {
    for (const { key: charName, blockBody: charBody } of iterateBlocks(realmBody)) {
      const f = parseFields(charBody)
      const cls = typeof f["class"] === "string" ? f["class"] : null
      if (!cls) continue
      results.push({
        name: charName,
        server: realm,
        class: cls,
        region: typeof f["region"] === "string" ? f["region"] : null,
        timePlayed: typeof f["timePlayed"] === "number" ? f["timePlayed"] : 0,
        level: typeof f["level"] === "number" ? f["level"] : null,
        race: typeof f["race"] === "string" ? f["race"] : null,
        faction: typeof f["faction"] === "string" ? f["faction"] : null,
        spec: typeof f["spec"] === "string" ? f["spec"] : null,
        itemLevel: typeof f["itemLevel"] === "number" ? f["itemLevel"] : null,
        guild: typeof f["guild"] === "string" ? f["guild"] : null,
        gold: typeof f["gold"] === "number" ? f["gold"] : null,
        achievementPoints: typeof f["achievementPoints"] === "number" ? f["achievementPoints"] : null,
        lastSeen: typeof f["lastSeen"] === "number"
          ? new Date((f["lastSeen"] as number) * 1000).toISOString()
          : null,
        nameWithTitle: typeof f["nameWithTitle"] === "string" ? f["nameWithTitle"] : null,
        honorLevel:  typeof f["honorLevel"] === "number" ? f["honorLevel"] : null,
        hearthstone: typeof f["hearthstone"] === "string" ? f["hearthstone"] : null,
        professions: parseProfessions(f["professions"]),
      })
    }
  }
  return results
}

export const findAccounts = (wowPath: string): { account: string; luaPath: string }[] => {
  const accountDir = join(wowPath, "WTF", "Account")
  const entries = readdirSync(accountDir, { withFileTypes: true })
  const found: { account: string; luaPath: string }[] = []

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const luaPath = join(accountDir, entry.name, "SavedVariables", "WowPlayed.lua")
    try {
      statSync(luaPath)
      found.push({ account: entry.name, luaPath })
    } catch {
      // no WowPlayed data for this account
    }
  }
  return found
}

const CHARACTERS_COLUMNS = `
    account TEXT NOT NULL,
    server TEXT NOT NULL,
    name TEXT NOT NULL,
    class TEXT NOT NULL,
    region TEXT,
    time_played INTEGER NOT NULL,
    level INTEGER,
    race TEXT,
    faction TEXT,
    spec TEXT,
    item_level INTEGER,
    guild TEXT,
    gold INTEGER,
    achievement_points INTEGER,
    last_seen TEXT,
    name_with_title TEXT,
    honor_level INTEGER,
    hearthstone TEXT,
    professions TEXT`

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ${CHARACTERS_COLUMNS}
  );
  CREATE TABLE IF NOT EXISTS imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_path TEXT NOT NULL,
    imported_at TEXT NOT NULL,
    character_count INTEGER NOT NULL
  );
`

export const initDb = (db: Database.Database): void => {
  db.pragma("journal_mode=WAL")
  db.exec(SCHEMA)
  db.exec("DROP TABLE IF EXISTS characters_new; DROP TABLE IF EXISTS imports_new;")
}

export const runImport = (
  wowPath: string,
  db: Database.Database,
): { totalChars: number; accountCount: number } => {
  db.exec("DROP TABLE IF EXISTS characters_new; DROP TABLE IF EXISTS imports_new;")
  const accounts = findAccounts(wowPath)

  db.exec(`
    CREATE TABLE characters_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ${CHARACTERS_COLUMNS}
    );
    CREATE TABLE imports_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_path TEXT NOT NULL,
      imported_at TEXT NOT NULL,
      character_count INTEGER NOT NULL
    );
  `)

  const insert = db.prepare(
    `INSERT INTO characters_new
      (account, server, name, class, region, time_played, level, race, faction, spec, item_level, guild, gold, achievement_points, last_seen, name_with_title, honor_level, hearthstone, professions)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )

  const insertImport = db.prepare(
    "INSERT INTO imports_new (source_path, imported_at, character_count) VALUES (?, ?, ?)",
  )

  const insertBatch = db.transaction((chars: Omit<Character, "account">[], account: string, luaPath: string) => {
    for (const c of chars) {
      insert.run(
        account,
        c.server,
        c.name,
        c.class,
        c.region,
        c.timePlayed,
        c.level,
        c.race,
        c.faction,
        c.spec,
        c.itemLevel,
        c.guild,
        c.gold,
        c.achievementPoints,
        c.lastSeen,
        c.nameWithTitle,
        c.honorLevel,
        c.hearthstone,
        c.professions,
      )
    }
    insertImport.run(luaPath, new Date().toISOString(), chars.length)
  })

  let totalChars = 0
  for (const { account, luaPath } of accounts) {
    const content = readFileSync(luaPath, "utf-8")
    const chars = parseWowPlayed(content)

    insertBatch(chars, account, luaPath)

    totalChars += chars.length
    console.log(`  [import] ${account}: ${chars.length} characters`)
  }

  db.transaction(() => {
    db.exec(`
      DROP TABLE IF EXISTS characters;
      ALTER TABLE characters_new RENAME TO characters;
      DROP TABLE IF EXISTS imports;
      ALTER TABLE imports_new RENAME TO imports;
    `)
  })()

  return { totalChars, accountCount: accounts.length }
}
