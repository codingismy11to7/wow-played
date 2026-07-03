import { describe, it, expect } from 'vitest'
import { parseLua, sliceTopLevelTable } from './importer.ts'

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
