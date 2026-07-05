# wow-played

Tracks World of Warcraft `/played` time per character (via the bundled
`WowPlayed` addon) and shows a local dashboard.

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
