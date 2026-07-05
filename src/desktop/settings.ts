import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export interface Settings {
  wowPath: string
  port: number
  importInterval: number
  startOnLogin: boolean
}

export interface ResourcePaths {
  dataDir: string
  publicDir: string
  addonSourceDir: string
}

export const defaultWowPath = (platform: NodeJS.Platform, home: string): string => {
  switch (platform) {
    case "win32":
      return "C:\\Program Files (x86)\\World of Warcraft\\_retail_"
    case "darwin":
      return "/Applications/World of Warcraft/_retail_"
    default:
      return join(home, "Games", "World of Warcraft", "_retail_")
  }
}

export const defaultSettings = (platform: NodeJS.Platform, home: string): Settings => ({
  wowPath: defaultWowPath(platform, home),
  port: 3000,
  importInterval: 60,
  startOnLogin: false,
})

export const loadSettings = (
  filePath: string,
  platform: NodeJS.Platform,
  home: string,
): Settings => {
  const defaults = defaultSettings(platform, home)
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(filePath, "utf-8"))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn("[settings] could not read settings file, using defaults:", e)
    }
    return defaults
  }
  if (typeof raw !== "object" || raw === null) return defaults
  const parsed = raw as Partial<Settings>
  const validated: Partial<Settings> = {
    ...(typeof parsed.wowPath === "string" ? { wowPath: parsed.wowPath } : {}),
    ...(typeof parsed.port === "number" ? { port: parsed.port } : {}),
    ...(typeof parsed.importInterval === "number" ? { importInterval: parsed.importInterval } : {}),
    ...(typeof parsed.startOnLogin === "boolean" ? { startOnLogin: parsed.startOnLogin } : {}),
  }
  return { ...defaults, ...validated }
}

export const saveSettings = (filePath: string, settings: Settings): void => {
  writeFileSync(filePath, JSON.stringify(settings, null, 2))
}

export const childEnv = (
  settings: Settings,
  paths: ResourcePaths,
  base: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv => ({
  ...base,
  WOW_PATH: settings.wowPath,
  PORT: String(settings.port),
  IMPORT_INTERVAL_SECONDS: String(settings.importInterval),
  DATA_DIR: paths.dataDir,
  PUBLIC_DIR: paths.publicDir,
  ADDON_SOURCE_DIR: paths.addonSourceDir,
})
