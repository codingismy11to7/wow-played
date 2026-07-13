import { type ChildProcess, spawn } from "node:child_process"
import { get } from "node:http"
import { homedir } from "node:os"
import { join } from "node:path"

import { app, BrowserWindow, dialog, Menu, nativeImage, shell, Tray } from "electron"

import { childEnv, loadSettings, saveSettings, type Settings } from "./desktop/settings.js"

const APP_DIR = __dirname

let tray: Tray | null = null
let win: BrowserWindow | null = null
let child: ChildProcess | null = null
let settings: Settings
let settingsFile = ""
let serverStatus: "starting" | "running" | "stopped" = "starting"
let quitting = false
let choosingFolder = false

const resourcePaths = () => ({
  dataDir: app.getPath("userData"),
  publicDir: join(APP_DIR, "public"),
  addonSourceDir: join(APP_DIR, "addon", "WowPlayed"),
})

const dashboardUrl = () => `http://localhost:${settings.port}/`

const startServer = () => {
  const nodeBin = process.env.WOWPLAYED_NODE ?? "node"
  serverStatus = "starting"
  const proc = spawn(nodeBin, [join(APP_DIR, "server.js")], {
    cwd: APP_DIR,
    env: childEnv(settings, resourcePaths(), process.env),
    stdio: ["ignore", "inherit", "inherit"],
  })
  child = proc
  proc.on("exit", code => {
    if (child === proc) {
      child = null
      if (serverStatus !== "stopped") {
        serverStatus = "stopped"
        updateTray()
      }
    }
    if (code !== 0 && code !== null) console.error(`server exited with code ${code}`)
  })
}

const stopServer = () => {
  serverStatus = "stopped"
  if (child) {
    child.kill("SIGTERM")
    child = null
  }
}

const waitForServer = (port: number, timeoutMs: number) =>
  new Promise<void>((resolve, reject) => {
    const deadline = Date.now() + timeoutMs
    const attempt = () => {
      const req = get({ host: "127.0.0.1", port, path: "/" }, res => {
        res.resume()
        resolve()
      })
      req.on("error", () => {
        if (Date.now() > deadline) reject(new Error("server did not start in time"))
        else setTimeout(attempt, 200)
      })
    }
    attempt()
  })

const markRunning = async () => {
  try {
    await waitForServer(settings.port, 10000)
    serverStatus = "running"
  } catch {
    serverStatus = "stopped"
  }
  updateTray()
}

const showWindow = () => {
  if (win) {
    win.show()
    win.focus()
    return
  }
  win = new BrowserWindow({
    width: 1100,
    height: 800,
    title: "WoW Played",
    webPreferences: { contextIsolation: true },
  })
  win.on("close", event => {
    if (!quitting) {
      event.preventDefault()
      win?.hide()
    }
  })
  win.on("closed", () => {
    win = null
  })
  void win.loadURL(dashboardUrl())
}

const persistSettings = () => {
  try {
    saveSettings(settingsFile, settings)
  } catch (e) {
    console.error("[settings] failed to save settings:", e)
  }
}

const chooseWowFolder = async () => {
  if (choosingFolder) return
  choosingFolder = true
  try {
    const result = await dialog.showOpenDialog({ properties: ["openDirectory"] })
    if (result.canceled || result.filePaths.length === 0) return
    settings = { ...settings, wowPath: result.filePaths[0] }
    persistSettings()
    stopServer()
    startServer()
    await markRunning()
  } finally {
    choosingFolder = false
  }
}

const toggleStartOnLogin = () => {
  settings = { ...settings, startOnLogin: !settings.startOnLogin }
  persistSettings()
  app.setLoginItemSettings({ openAtLogin: settings.startOnLogin })
  updateTray()
}

const statusLabel = () => {
  switch (serverStatus) {
    case "running":
      return `Running on :${settings.port}`
    case "starting":
      return "Starting…"
    case "stopped":
      return "Stopped"
  }
}

const updateTray = () => {
  if (!tray) return
  const menu = Menu.buildFromTemplate([
    { label: "Open Dashboard", click: () => showWindow() },
    { label: "Open in Browser", click: () => void shell.openExternal(dashboardUrl()) },
    { type: "separator" },
    { label: statusLabel(), enabled: false },
    {
      label: "Restart server",
      visible: serverStatus === "stopped",
      click: () => {
        startServer()
        void markRunning()
      },
    },
    { type: "separator" },
    { label: "Choose WoW folder…", click: () => void chooseWowFolder() },
    {
      label: "Start on login",
      type: "checkbox",
      checked: settings.startOnLogin,
      click: () => toggleStartOnLogin(),
    },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        quitting = true
        app.quit()
      },
    },
  ])
  tray.setContextMenu(menu)
  tray.setToolTip(`WoW Played — ${statusLabel()}`)
}

const createTray = () => {
  const icon = nativeImage.createFromPath(join(APP_DIR, "icon.png"))
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon)
  updateTray()
}

// Must run before anything accesses app.getPath("userData") — including
// requestSingleInstanceLock(), which places its lock file there. Electron resolves
// and caches userData on first access, so setting the name afterward is too late:
// the path stays ~/.config/Electron instead of ~/.config/wow-played.
app.setName("wow-played")

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on("second-instance", () => showWindow())

  void app.whenReady().then(async () => {
    settingsFile = join(app.getPath("userData"), "settings.json")
    settings = loadSettings(settingsFile, process.platform, homedir())
    app.setLoginItemSettings({ openAtLogin: settings.startOnLogin })
    createTray()
    startServer()
    await markRunning()
    showWindow()
  })

  app.on("window-all-closed", () => {
    // Intentionally keep running in the tray.
  })

  app.on("before-quit", () => {
    quitting = true
    stopServer()
  })
}
