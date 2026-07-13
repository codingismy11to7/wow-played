# wow-played

Tracks World of Warcraft `/played` time per character (via the bundled
`WowPlayed` addon) and shows a local dashboard.

## Getting your characters into the dashboard

The bundled `WowPlayed` addon records a snapshot of each character while you
play. World of Warcraft only writes an addon's saved data to disk when a
character **logs out** (or you reload the UI / quit the game). So to populate
the dashboard:

1. Point the app at your WoW install folder — the tray app has a folder picker,
   and it copies the addon into `Interface/AddOns/WowPlayed/` for you.
2. **Log in to each character you want tracked, then log out.** The logout is
   what actually saves that character's data to disk. Repeat for every alt.
3. That's it — the app watches the addon's saved-variables files and re-imports
   automatically whenever they change, so the dashboard updates on its own.

> **Why the log-in-then-log-out dance?** Altoholic already tracks this kind of
> alt data, but it's only browsable inside the game — and it started throwing
> errors in Midnight. wow-played pulls the data out into a standalone dashboard
> you can open any time, even with the game closed.

## Run as a desktop app (Nix / Linux)

```bash
nix run .#            # launch the tray app
nix build .#          # build the package (./result/bin/wow-played)
```

The app lives in the system tray, opens a dashboard window, and keeps a local
HTTP server on `http://localhost:3000/` reachable on your LAN. Settings and the
database are stored under `~/.config/wow-played/`.

## Development

```bash
npm install
npm run dev           # headless server only (browser dashboard on :3000)
npm run electron:dev  # tray app (builds, then launches Electron)
npm test              # unit tests
npm run typecheck
npm run lint
```
