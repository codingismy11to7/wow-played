import Database from "better-sqlite3"
import { readdirSync,readFileSync } from "fs"
import { dirname,join } from "path"

export interface Character {
  account: string
  server: string
  name: string
  class: string
  timePlayed: number
  level: number | null
  race: string | null
  spec: string | null
  itemLevel: number | null
  guild: string | null
  gold: number | null
  achievementPoints: number | null
  lastSeen: string | null
}

export const parseLua = (content: string): { server: string; name: string; class: string; timePlayed: number }[] => {
  const results: { server: string; name: string; class: string; timePlayed: number }[] = []
  const entryRegex = /\["([^"]+)"\]\s*=\s*\{([^}]+)\}/g
  const timeRegex = /\["time"\]\s*=\s*(\d+)/
  const classRegex = /\["class"\]\s*=\s*"([^"]+)"/

  let match
  while ((match = entryRegex.exec(content)) !== null) {
    const key = match[1]
    const body = match[2]
    const timeMatch = timeRegex.exec(body)
    const classMatch = classRegex.exec(body)
    if (!timeMatch || !classMatch) continue

    const dashIdx = key.indexOf("-")
    if (dashIdx === -1) continue

    results.push({
      server: key.slice(0, dashIdx),
      name: key.slice(dashIdx + 1),
      class: classMatch[1],
      timePlayed: parseInt(timeMatch[1], 10),
    })
  }
  return results
}

// Extracts a top-level WoW SavedVariables table as raw text, stopping at the
// next top-level declaration. Only top-level vars are bare-word `Name = {`.
export const sliceTopLevelTable = (content: string, varName: string): string => {
  const start = content.indexOf(`${varName} = {`)
  if (start === -1) return ""
  const rest = content.slice(start)
  const nextRel = rest.slice(1).search(/\n[A-Za-z_]\w* = \{/)
  return nextRel === -1 ? rest : rest.slice(0, nextRel + 1)
}

// AccountPlayed stores realm slugs ("Area52") while DataStore stores display
// names ("Area 52"), so normalize away spaces/punctuation/case before joining.
export const normalize = (s: string) => s.replace(/[^a-z0-9]/gi, "").toLowerCase()

export const levelKey = (server: string, name: string): string => `${normalize(server)} ${normalize(name)}`

export const parseDataStore = (savedVarsDir: string): {
  levels: Map<string, number>
  serverNames: Map<string, string>
} => {
  const levels = new Map<string, number>()
  const serverNames = new Map<string, string>()

  let coreContent: string
  let infoContent: string
  try {
    coreContent = readFileSync(join(savedVarsDir, "DataStore.lua"), "utf-8")
    infoContent = readFileSync(join(savedVarsDir, "DataStore_Characters.lua"), "utf-8")
  } catch {
    return { levels, serverNames }
  }

  const idsBlock = sliceTopLevelTable(coreContent, "DataStore_CharacterIDs")
  const byIndex = new Map<number, { server: string; name: string }>()
  const keyRegex = /\["Default\.([^."]+)\.([^"]*)"\]\s*=\s*(\d+)/g
  let km
  while ((km = keyRegex.exec(idsBlock)) !== null) {
    byIndex.set(parseInt(km[3], 10), { server: km[1], name: km[2] })
    serverNames.set(normalize(km[1]), km[1])
  }

  const infoBlock = sliceTopLevelTable(infoContent, "DataStore_Characters_Info")
  const entryRegex = /\{([^{}]*)\}/g
  let idx = 0
  let em
  while ((em = entryRegex.exec(infoBlock)) !== null) {
    idx += 1
    const ref = byIndex.get(idx)
    if (!ref) continue
    const biMatch = /\["BaseInfo"\]\s*=\s*(\d+)/.exec(em[1])
    if (!biMatch) continue
    const level = parseInt(biMatch[1], 10) & 0x7f
    if (level > 0) levels.set(levelKey(ref.server, ref.name), level)
  }

  return { levels, serverNames }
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
        timePlayed: typeof f["timePlayed"] === "number" ? f["timePlayed"] : 0,
        level: typeof f["level"] === "number" ? f["level"] : null,
        race: typeof f["race"] === "string" ? f["race"] : null,
        spec: typeof f["spec"] === "string" ? f["spec"] : null,
        itemLevel: typeof f["itemLevel"] === "number" ? f["itemLevel"] : null,
        guild: typeof f["guild"] === "string" ? f["guild"] : null,
        gold: typeof f["gold"] === "number" ? f["gold"] : null,
        achievementPoints: typeof f["achievementPoints"] === "number" ? f["achievementPoints"] : null,
        lastSeen: typeof f["lastSeen"] === "number"
          ? new Date((f["lastSeen"] as number) * 1000).toISOString()
          : null,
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
    const luaPath = join(accountDir, entry.name, "SavedVariables", "AccountPlayed.lua")
    try {
      readFileSync(luaPath)
      found.push({ account: entry.name, luaPath })
    } catch {
      // no AccountPlayed data for this account
    }
  }
  return found
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account TEXT NOT NULL,
    server TEXT NOT NULL,
    name TEXT NOT NULL,
    class TEXT NOT NULL,
    time_played INTEGER NOT NULL,
    level INTEGER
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
      account TEXT NOT NULL,
      server TEXT NOT NULL,
      name TEXT NOT NULL,
      class TEXT NOT NULL,
      time_played INTEGER NOT NULL,
      level INTEGER
    );
    CREATE TABLE imports_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_path TEXT NOT NULL,
      imported_at TEXT NOT NULL,
      character_count INTEGER NOT NULL
    );
  `)

  const insert = db.prepare(
    "INSERT INTO characters_new (account, server, name, class, time_played, level) VALUES (?, ?, ?, ?, ?, ?)",
  )

  let totalChars = 0
  for (const { account, luaPath } of accounts) {
    const content = readFileSync(luaPath, "utf-8")
    const chars = parseLua(content)
    const { levels, serverNames } = parseDataStore(dirname(luaPath))

    let withLevel = 0
    db.transaction(chars => {
      for (const c of chars) {
        const server = serverNames.get(normalize(c.server)) ?? c.server
        const level = levels.get(levelKey(server, c.name)) ?? null
        if (level !== null) withLevel += 1
        insert.run(account, server, c.name, c.class, c.timePlayed, level)
      }
    })(chars)

    db.prepare(
      "INSERT INTO imports_new (source_path, imported_at, character_count) VALUES (?, ?, ?)",
    ).run(luaPath, new Date().toISOString(), chars.length)

    totalChars += chars.length
    const levelNote =
      levels.size === 0
        ? " (no DataStore/Altoholic level data)"
        : ` (${withLevel} with level)`
    console.log(`  [import] ${account}: ${chars.length} characters${levelNote}`)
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
