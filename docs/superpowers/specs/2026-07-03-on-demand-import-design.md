# On-Demand Import Design

**Date:** 2026-07-03

## Goal

Run the WoW data import automatically while the HTTP server is live, polling on a configurable interval and only doing real work when source files have changed.

## Architecture

The import logic is extracted from `src/import.ts` into a shared `src/importer.ts` module exposing a `runImport(wowPath, db)` function. `src/import.ts` becomes a thin CLI wrapper. `src/server.ts` gains a background Effect fiber that polls on a schedule.

Two DB connections coexist:
- **Server connection** — `readonly: true`, unchanged, used by all query routes
- **Import connection** — read-write, opened once at server startup, used only by the import fiber

WAL mode is enabled on the import connection at startup (`PRAGMA journal_mode=WAL`) so import transactions and server reads never block each other.

## Polling Fiber

On server startup a fiber is forked running a `Schedule.spaced(importIntervalSeconds * 1000)` loop.

Each tick:
1. Call `findAccounts(wowPath)` to discover all account `SavedVariables` directories
2. Collect the paths of all files that could be read: `AccountPlayed.lua`, `DataStore.lua`, `DataStore_Characters.lua` (skipping files that don't exist)
3. `fs.stat` each path and build a `Map<path, mtimeMs>`
4. Compare against the previous snapshot held in an `Effect.Ref<Map<string, number>>`
5. If any mtime differs, or it's the first tick: call `runImport`, update the ref
6. If nothing changed: log "no changes detected, skipping import"

## Configuration

Both config values are read via Effect `Config` in the server's layer/entrypoint:

| Env var | Type | Default |
|---|---|---|
| `WOW_PATH` | string | `$HOME/Games/World of Warcraft/_retail_` |
| `IMPORT_INTERVAL_SECONDS` | integer | `60` |

The standalone `import.ts` CLI continues to accept `WOW_PATH` as a positional argument (unchanged).

## Atomic Swap

The standalone CLI keeps its current drop/recreate approach (safe — no live server). The import fiber uses an atomic swap instead:

1. Create shadow tables `characters_new` and `imports_new` with the same schema
2. Populate them with all fresh data
3. In a single SQLite transaction:
   ```sql
   DROP TABLE IF EXISTS characters;
   ALTER TABLE characters_new RENAME TO characters;
   DROP TABLE IF EXISTS imports;
   ALTER TABLE imports_new RENAME TO imports;
   ```

The server's readonly connection sees either the old tables or the new ones — never a partial state.

## DB Initialization

The import connection runs the following once at server startup:

```sql
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS characters (...);
CREATE TABLE IF NOT EXISTS imports (...);
DROP TABLE IF EXISTS characters_new;
DROP TABLE IF EXISTS imports_new;
```

This ensures the main tables always exist (empty if no prior import has run) so the server's readonly routes can query safely from the moment the server starts. Shadow tables are cleaned up in case a previous run crashed mid-swap.

## Module Boundaries

| File | Responsibility |
|---|---|
| `src/importer.ts` | All import logic: `parseLua`, `parseDataStore`, `findAccounts`, `runImport` |
| `src/import.ts` | CLI entrypoint — reads args, opens DB, calls `runImport`, closes DB |
| `src/server.ts` | HTTP server + forked import fiber + Effect Config wiring |

## Error Handling

- Import errors (bad Lua, missing WoW path) are logged and swallowed; the fiber continues polling on the next tick
- The server's query routes are unaffected by import failures — they always read from the last successfully swapped tables
