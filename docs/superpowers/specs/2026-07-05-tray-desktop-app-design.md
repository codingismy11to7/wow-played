# Tray Desktop App — Design

**Date:** 2026-07-05
**Status:** Approved (design), pending implementation plan
**Branch:** `worktree-tray-desktop-app`

## Goal

Ship `wow-played` as a distributable desktop application with a cross-platform
system-tray presence when it is running. The dashboard should render in a native
app window while the underlying HTTP server stays reachable on the LAN (so a
phone or another machine can still view it). First distribution target is a
**Nix flake** on Linux/NixOS.

## Decisions

| Question | Decision | Why |
|----------|----------|-----|
| Framework | **Electron** | Keeps everything in the existing Node/TypeScript stack; nixpkgs ships a NixOS-patched `electron`. Tauri would force a Rust shell and an awkward Node sidecar for no gain here. |
| Distribution (this phase) | **Nix flake only** (`packages.default` + `apps.default`), Linux/NixOS | User is on NixOS with an existing flake; `nix run .#` is native, whereas AppImage is second-class on NixOS and electron-builder's downloaded binary won't run there without FHS wrapping. |
| Dashboard location | **Native window + LAN-reachable server** ("both") | Window is a Chromium view pointed at the app's own `http://localhost:PORT/`, so `/api/*`, `/ws`, and the dashboard render unchanged; the server binding stays open for LAN access. |
| Server process | **Child Node process**, supervised by Electron | `better-sqlite3` (the only native module) then builds against plain nixpkgs `nodejs` — which `buildNpmPackage` does routinely — instead of Electron's ABI. Electron holds no native module. |
| Platforms | **Linux first**; Windows/macOS deferred | Least packaging/signing effort; matches current Linux-oriented defaults. |

The one genuinely fiddly part of Nix-packaging an Electron app — compiling a
native module hermetically against Electron's ABI — is designed out entirely by
running the server as a child of plain `node`.

## Architecture

```
nix run .#            → electron wrapper (nixpkgs `electron`)
  Electron main (JS)  → tray + BrowserWindow + child supervisor + settings
    └─ spawns node child → existing Effect HTTP server on :PORT (LAN-reachable)
  BrowserWindow       → loads http://localhost:PORT/  (same dashboard, unchanged)
```

- **Electron main process** holds no native module — pure JS. It manages the app
  lifecycle, the tray, the window, the settings file, and the server child.
- **Server child process** is the existing server, run as plain `node server.js`.
  Config is passed in via environment variables (the server already reads config
  from env).

## Components

### 1. Electron main (new: `src/electron-main.ts`)

The only substantial new code.

- **App lifecycle:** `app.requestSingleInstanceLock()` — a second launch focuses
  the existing window rather than starting a second server on the port.
  `window-all-closed` does **not** quit (tray keeps the app alive).
- **Child supervisor:**
  - Spawn `node <bundled server.js>` with config in `env`
    (`WOW_PATH`, `PORT`, `IMPORT_INTERVAL_SECONDS`, `DATA_DIR`).
  - Poll `http://127.0.0.1:PORT/` (short interval, ~10s cap) until it responds,
    *then* create/load the `BrowserWindow`.
  - On `before-quit`: send SIGTERM to the child, wait briefly, then exit — no
    orphaned `node` process.
  - On unexpected child exit: set tray status to "Stopped" and expose a
    **Restart server** item. (Basic — no backoff auto-restart in v1.)
  - Pipe child stdout/stderr into Electron's logs for debugging.
- **Tray menu:**
  - **Open Dashboard** — show/focus the window.
  - **Open in Browser** — open `http://localhost:PORT/` in the default browser.
  - *Status line (disabled):* `Running on :PORT` / `Starting…` / `Stopped`.
  - **Choose WoW folder…** — native directory dialog; persist + respawn child.
  - **Start on login** — toggle via `app.setLoginItemSettings`.
  - **Quit** — fully exit.
- **Window behavior:** closing the window **hides it to the tray**; the server
  keeps running. Reopen via the tray.

### 2. Server change (existing: `src/server.ts`, `src/import.ts`)

Minimal. Today `DB_PATH` is derived from `PROJECT_ROOT` (`server.ts:76`,
`import.ts:8`), which lands in the read-only Nix store when packaged.

- Add a **`DATA_DIR` Effect `Config`** (a directory) defaulting to the current
  `PROJECT_ROOT/data`, with the DB resolved as `DATA_DIR/played.db` — matching how
  `WOW_PATH` / `PORT` / `IMPORT_INTERVAL_SECONDS` are already read from
  config/env. The Electron parent sets `DATA_DIR` to `app.getPath('userData')`.
- **No change** needed for `wowPath`, `port`, `interval` — already env-driven;
  the parent just sets them in the child's env.
- `public/` and `addon/WowPlayed/` are only ever **read**, so serving them from
  the read-only store is fine — no relocation needed.

### 3. Build (esbuild)

- Bundle two entry points to plain JS: `src/electron-main.ts` and `src/server.ts`
  (with `better-sqlite3` marked **external** / native).
- Renderer is unchanged — the dashboard HTML/JS is served over HTTP as today, no
  bundling.
- Scripts:
  - `electron:dev` — run Electron main against a `tsx src/server.ts` child (no
    build needed for the dev loop).
  - `build` — esbuild bundles for packaging.
  - Existing `dev` / `start` (headless server via tsx) stay as-is.

### 4. Nix flake (`flake.nix`)

- Add `packages.${system}.default`: a `buildNpmPackage` derivation that
  - installs deps (needs an `npmDepsHash`),
  - runs the esbuild `build`,
  - compiles `better-sqlite3` against nixpkgs `nodejs` (toolchain already in the
    devShell: `nodejs`, `python3`, `gnumake`, `gcc`, `pkg-config`),
  - installs the app to `$out/share/wow-played`,
  - `makeWrapper ${electron}/bin/electron` → `$out/bin/wow-played`, with the
    child pinned to `${nodejs}/bin/node`,
  - `makeDesktopItem` + icon for launcher/tray/window identity.
- Add `apps.${system}.default` so `nix run .#` launches the wrapper.
- Keep the existing `devShells.default`.
- Pin the nixpkgs `electron` major and align `package.json`'s `electron` devDep
  to it. (Electron version is decoupled from `better-sqlite3` since the module
  lives in the plain-node child.)

## Configuration & settings

- Settings persist to `app.getPath('userData')/settings.json`:
  `{ wowPath, port, importInterval, startOnLogin }`.
- **Default WoW path** is resolved per-OS; the current Linux default
  (`~/Games/World of Warcraft/_retail_`) is the first case, others added with
  their platforms later.
- The **WoW folder** is (re)configured through the tray's "Choose WoW folder…"
  dialog; changing it rewrites settings and respawns the child with the new
  `WOW_PATH`.

## Testing

- Existing Vitest suite (`importer.test.ts`, `server.test.ts`) stays green,
  unchanged. Baseline at design time: 17/17 passing.
- Add a unit test for the new `DATA_DIR` config default.
- Factor the **pure** parts of Electron main — settings load/save, per-OS default
  path resolution, and child-spawn argument/env building — into a separate module
  with unit tests. The Electron-integration surface (tray, window, child
  lifecycle) is not unit-tested.
- **Manual smoke test:** `nix run .#`, then confirm: tray appears; window loads
  the dashboard; a phone on the LAN can reach `http://<host>:PORT/`; "Choose WoW
  folder…" reconfigures and re-imports; Quit leaves no orphaned `node`.

## v1 scope (YAGNI)

**In:** Electron app; Nix flake (Linux) packaging; child-process server;
tray with Open Dashboard / Open in Browser / status / Choose WoW folder / Start
on login / Quit; hide-to-tray window; `userData` DB relocation; single-instance
lock; manual "Restart server".

**Out (deferred):** Windows & macOS artifacts; code signing / notarization;
electron-builder / AppImage; auto-update; in-dashboard settings panel (tray-only
config for now); tray "last import: N chars" count (stretch only if trivial);
backoff auto-restart of the child.

## Assumptions

- The dashboard is content to be loaded over `http://localhost:PORT/` inside the
  window (no `file://` / IPC data path). Confirmed by the "both" decision.
- A single fixed default port (existing `3000`) is acceptable, configurable via
  settings; hard port-conflict handling beyond the single-instance lock is out of
  scope for v1.

## Affected / new files

- **new** `src/electron-main.ts` — Electron main process.
- **new** `src/electron/` (or similar) — pure, testable settings + spawn-config module + tests.
- **edit** `src/server.ts` — add `DATA_DIR` config (DB at `DATA_DIR/played.db`).
- **edit** `src/import.ts` — honor the same `DATA_DIR` config for consistency.
- **edit** `package.json` — add `electron`, `esbuild`; new scripts.
- **edit** `flake.nix` — add `packages.default` + `apps.default`.
- **new** packaging assets — app icon, desktop entry inputs.
