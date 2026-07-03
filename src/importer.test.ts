import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { parseLua, sliceTopLevelTable, initDb, runImport } from './importer.js'

describe('parseLua', () => {
  it('parses a character entry', () => {
    const lua = `AccountPlayed = {
["Stormrage-Thrall"] = {
  ["time"] = 86400,
  ["class"] = "SHAMAN",
},
}`
    expect(parseLua(lua)).toEqual([
      { server: 'Stormrage', name: 'Thrall', class: 'SHAMAN', timePlayed: 86400 },
    ])
  })

  it('returns empty array for empty string', () => {
    expect(parseLua('')).toEqual([])
  })

  it('skips entries missing time', () => {
    const lua = `T = { ["A-B"] = { ["class"] = "WARRIOR" }, }`
    expect(parseLua(lua)).toEqual([])
  })

  it('skips entries missing class', () => {
    const lua = `T = { ["A-B"] = { ["time"] = 100 }, }`
    expect(parseLua(lua)).toEqual([])
  })

  it('skips keys without a dash', () => {
    const lua = `T = { ["NoDash"] = { ["time"] = 1, ["class"] = "MAGE" }, }`
    expect(parseLua(lua)).toEqual([])
  })

  it('parses multiple characters', () => {
    const lua = `T = {
["A-X"] = { ["time"] = 1, ["class"] = "MAGE" },
["B-Y"] = { ["time"] = 2, ["class"] = "WARRIOR" },
}`
    expect(parseLua(lua)).toHaveLength(2)
  })
})

describe('sliceTopLevelTable', () => {
  it('extracts a named table, stopping at the next top-level var', () => {
    const content = `Foo = {\n  ["k"] = 1,\n}\nBar = {\n  ["k"] = 2,\n}\n`
    const slice = sliceTopLevelTable(content, 'Foo')
    expect(slice).toContain('["k"] = 1')
    expect(slice).not.toContain('Bar')
  })

  it('returns empty string when var not found', () => {
    expect(sliceTopLevelTable('Foo = {}', 'Missing')).toBe('')
  })

  it('returns the whole remainder when there is no next top-level var', () => {
    const content = `Only = {\n  ["k"] = 99,\n}\n`
    expect(sliceTopLevelTable(content, 'Only')).toContain('["k"] = 99')
  })
})

describe('runImport', () => {
  it('imports characters from a minimal WoW directory layout', () => {
    const wowPath = mkdtempSync(join(tmpdir(), 'wow-'))
    const accountDir = join(wowPath, 'WTF', 'Account', 'TESTACCT', 'SavedVariables')
    mkdirSync(accountDir, { recursive: true })
    writeFileSync(
      join(accountDir, 'AccountPlayed.lua'),
      `AccountPlayed = {\n["Stormrage-Thrall"] = { ["time"] = 86400, ["class"] = "SHAMAN" },\n}`,
    )

    const db = new Database(':memory:')
    initDb(db)
    const result = runImport(wowPath, db)

    expect(result.totalChars).toBe(1)
    expect(result.accountCount).toBe(1)

    const rows = db.prepare('SELECT * FROM characters').all() as { name: string; time_played: number }[]
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('Thrall')
    expect(rows[0].time_played).toBe(86400)
  })

  it('recovers from a previous crashed run that left shadow tables behind', () => {
    const wowPath = mkdtempSync(join(tmpdir(), 'wow-'))
    const accountDir = join(wowPath, 'WTF', 'Account', 'TESTACCT', 'SavedVariables')
    mkdirSync(accountDir, { recursive: true })
    writeFileSync(
      join(accountDir, 'AccountPlayed.lua'),
      `AccountPlayed = {\n["Stormrage-Arthas"] = { ["time"] = 500, ["class"] = "DEATHKNIGHT" },\n}`,
    )

    const db = new Database(':memory:')
    initDb(db)

    // Simulate stale shadow tables left from a previous crashed run
    db.exec(`
      CREATE TABLE characters_new (id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, server TEXT NOT NULL, name TEXT NOT NULL, class TEXT NOT NULL, time_played INTEGER NOT NULL, level INTEGER);
      CREATE TABLE imports_new (id INTEGER PRIMARY KEY AUTOINCREMENT, source_path TEXT NOT NULL, imported_at TEXT NOT NULL, character_count INTEGER NOT NULL);
    `)

    // Should not throw even though shadow tables already exist
    expect(() => runImport(wowPath, db)).not.toThrow()

    const rows = db.prepare('SELECT name FROM characters').all() as { name: string }[]
    expect(rows[0].name).toBe('Arthas')
  })

  it('replaces all characters on second import (atomic swap)', () => {
    const wowPath = mkdtempSync(join(tmpdir(), 'wow-'))
    const accountDir = join(wowPath, 'WTF', 'Account', 'TESTACCT', 'SavedVariables')
    mkdirSync(accountDir, { recursive: true })
    const luaPath = join(accountDir, 'AccountPlayed.lua')
    writeFileSync(
      luaPath,
      `AccountPlayed = {\n["Stormrage-Jaina"] = { ["time"] = 100, ["class"] = "MAGE" },\n}`,
    )

    const db = new Database(':memory:')
    initDb(db)
    runImport(wowPath, db)

    writeFileSync(
      luaPath,
      `AccountPlayed = {\n["Stormrage-Jaina"] = { ["time"] = 200, ["class"] = "MAGE" },\n}`,
    )
    runImport(wowPath, db)

    const rows = db.prepare('SELECT time_played FROM characters').all() as { time_played: number }[]
    expect(rows).toHaveLength(1)
    expect(rows[0].time_played).toBe(200)
  })
})
