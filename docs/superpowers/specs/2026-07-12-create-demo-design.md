# create-demo: standalone demo.html snapshot

## Overview

A build script that snapshots the real database into a single standalone
`demo.html` — the existing dashboard with character data baked in and
live-refresh disabled — ready to copy to a static webserver. Chart.js stays on
its CDN link, so the output is portable to any host with outbound internet, with
no backend required.

## Goals

- One command produces a self-contained `demo.html` from the current database.
- The demo renders identically to the live dashboard (same charts, table,
  sorting, modals) but with a fixed data snapshot.
- No divergent copy of the dashboard: `src/public/index.html` remains the single
  source of truth.
- Real personal data (character names, realms, guilds, gold) never gets
  committed to git.

## Non-goals

- Anonymizing or curating the data — it is a raw snapshot of the real DB.
- Inlining Chart.js — the CDN `<script>` tag is kept as-is.
- Any server, API, or dependency changes.

## Architecture

### Data source

`create-demo.ts` resolves the database exactly like the rest of the app:

- `DATA_DIR` env var, defaulting to `join(PROJECT_ROOT, "data")`
- database file `played.db` inside that directory

This means:

- `npm run demo` snapshots `data/played.db` (dev database).
- `DATA_DIR=~/.config/wow-played npm run demo` snapshots the **desktop app's**
  real database.

It queries `SELECT * FROM characters ORDER BY time_played DESC` — byte-for-byte
the same rows that `GET /api/characters` serves today.

### The injection hook (change to `index.html`)

Rather than fragile regex surgery on the dashboard's JS, `index.html` gains a
small **guarded hook** that is completely inert during normal serving:

```js
// in refresh(), replacing the current fetch:
all = window.__DEMO_DATA__ ?? await (await fetch('/api/characters')).json();

// at the bottom, replacing the bare connect() call:
if (!window.__DEMO_DATA__) connect();
```

When served normally, `window.__DEMO_DATA__` is `undefined`, so the dashboard
fetches from the API and opens the WebSocket exactly as before. When the global
is defined, the dashboard uses the baked-in data and skips the WebSocket (no
endless reconnect loop on a static host).

### The build transform

The core transform is a pure function so it is testable with no DB or
filesystem:

```
buildDemoHtml(templateHtml: string, rows: unknown[]): string
```

It injects a single line immediately before the main inline `<script>` block:

```html
<script>window.__DEMO_DATA__ = [ ...JSON of rows... ];</script>
```

The injection point is the main inline app script — the literal `<script>` tag
with no `src` attribute (distinct from the CDN `<script src="…chart.js…">` tag
earlier in the file). The function throws if that marker cannot be found
(guards against silently producing a non-functional demo if `index.html` is
restructured).

### The script

`src/create-demo.ts`:

1. Resolve `DATA_DIR` / `DB_PATH` as above; open the DB read-only.
2. `SELECT * FROM characters ORDER BY time_played DESC`.
3. Read `src/public/index.html`.
4. `buildDemoHtml(html, rows)`.
5. Write `demo.html` to the repo root.
6. Print the output path and character count.

Wired into `package.json` as `"demo": "tsx src/create-demo.ts"`.

## Safety

- `demo.html` contains real personal data and is added to `.gitignore` so it is
  never committed.

## Testing

Unit test for `buildDemoHtml` (pure, no I/O):

- Given a fixture HTML containing the main `<script>` marker and a small rows
  array, the output embeds `window.__DEMO_DATA__` with the rows' JSON.
- The injected data script appears before the main `<script>` block.
- Passing HTML without the marker throws.

## Verification

- `npm run demo` against a populated `data/played.db` produces `demo.html`.
- Opening `demo.html` directly (file://) renders the dashboard with the snapshot
  data; charts and table populate; no failed `/api/characters` request and no
  WebSocket connection attempt appear in devtools.
- Serving `src/public/index.html` via `npm run dev` is unchanged (fetch + live
  refresh still work).
