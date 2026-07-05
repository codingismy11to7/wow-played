import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import { childEnv, defaultWowPath, loadSettings, saveSettings } from "./settings.js"

describe("defaultWowPath", () => {
  it("returns the Linux path on linux", () => {
    expect(defaultWowPath("linux", "/home/bob")).toBe(
      "/home/bob/Games/World of Warcraft/_retail_",
    )
  })

  it("returns the Windows path on win32", () => {
    expect(defaultWowPath("win32", "/ignored")).toBe(
      "C:\\Program Files (x86)\\World of Warcraft\\_retail_",
    )
  })
})

describe("loadSettings", () => {
  it("returns defaults when the file is missing", () => {
    const s = loadSettings("/no/such/file.json", "linux", "/home/bob")
    expect(s.port).toBe(3000)
    expect(s.wowPath).toBe("/home/bob/Games/World of Warcraft/_retail_")
  })

  it("merges a partial file over defaults", () => {
    const dir = mkdtempSync(join(tmpdir(), "wp-settings-"))
    const file = join(dir, "settings.json")
    writeFileSync(file, JSON.stringify({ port: 4000 }))
    const s = loadSettings(file, "linux", "/home/bob")
    expect(s.port).toBe(4000)
    expect(s.importInterval).toBe(60)
  })

  it("returns defaults when the file is corrupt", () => {
    const dir = mkdtempSync(join(tmpdir(), "wp-settings-"))
    const file = join(dir, "settings.json")
    writeFileSync(file, "{ not valid json }")
    expect(loadSettings(file, "linux", "/home/bob").port).toBe(3000)
  })

  it("ignores fields with the wrong type but keeps valid ones", () => {
    const dir = mkdtempSync(join(tmpdir(), "wp-settings-"))
    const file = join(dir, "settings.json")
    writeFileSync(file, JSON.stringify({ port: "oops", wowPath: "/w" }))
    const s = loadSettings(file, "linux", "/home/bob")
    expect(s.port).toBe(3000)
    expect(s.wowPath).toBe("/w")
  })
})

describe("saveSettings / loadSettings round-trip", () => {
  it("persists and reloads settings", () => {
    const dir = mkdtempSync(join(tmpdir(), "wp-settings-"))
    const file = join(dir, "settings.json")
    saveSettings(file, { wowPath: "/wow", port: 5000, importInterval: 30, startOnLogin: true })
    const s = loadSettings(file, "linux", "/home/bob")
    expect(s).toEqual({ wowPath: "/wow", port: 5000, importInterval: 30, startOnLogin: true })
  })
})

describe("childEnv", () => {
  it("serialises settings into child env vars", () => {
    const env = childEnv(
      { wowPath: "/wow", port: 5000, importInterval: 30, startOnLogin: false },
      { dataDir: "/data", publicDir: "/pub", addonSourceDir: "/addon" },
      {},
    )
    expect(env.WOW_PATH).toBe("/wow")
    expect(env.PORT).toBe("5000")
    expect(env.IMPORT_INTERVAL_SECONDS).toBe("30")
    expect(env.DATA_DIR).toBe("/data")
    expect(env.PUBLIC_DIR).toBe("/pub")
    expect(env.ADDON_SOURCE_DIR).toBe("/addon")
  })

  it("inherits base env and lets settings override it", () => {
    const env = childEnv(
      { wowPath: "/wow", port: 5000, importInterval: 30, startOnLogin: false },
      { dataDir: "/data", publicDir: "/pub", addonSourceDir: "/addon" },
      { HOME: "/home/bob", PORT: "1" },
    )
    expect(env.HOME).toBe("/home/bob")
    expect(env.PORT).toBe("5000")
  })
})
