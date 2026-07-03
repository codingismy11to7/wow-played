# Scheduled Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the WoW data import automatically on a configurable interval while the HTTP server is live, checking file modtimes before doing real work and using an atomic shadow-table swap so server reads never see a partial state.

**Architecture:** Extract all import logic into `src/importer.ts` (pure functions + `initDb` + `runImport` with atomic swap). `src/import.ts` becomes a thin CLI wrapper. `src/server.ts` forks a background Effect fiber that polls on `Schedule.spaced`, checks Lua file mtimes via an `Effect.Ref`, and calls `runImport` only when something changed. Two DB connections coexist: the existing readonly connection for HTTP routes, and a new read-write connection for the import fiber.

**Tech Stack:** TypeScript, Effect 3 (`Config`, `Ref`, `Schedule`, `Duration`, `Effect.forkDaemon`, `Effect.repeat`), better-sqlite3, Node.js `fs.statSync`, vitest

---

## File Map

| File | Action | Responsibility |
|---|---|---|
| `src/importer.ts` | Create | All import logic: pure parsers, `findAccounts`, `initDb`, `runImport` |
| `src/import.ts` | Modify | Thin CLI wrapper — read args, call `initDb` + `runImport`, print result |
| `src/server.ts` | Modify | Effect `Config`, write DB init, `makeImportLoop` fiber, fork at startup |
| `src/importer.test.ts` | Create | Unit tests for `parseLua`, `sliceTopLevelTable`, `runImport` |

---

## Task 1: Add vitest

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Install vitest**

```bash
npm install -D vitest
```

- [ ] **Step 2: Add test script to package.json**

In `package.json`, add to `"scripts"`:

```json
"test": "vitest run",
"test:watch": "vitest"
```

- [ ] **Step 3: Verify vitest works**

```bash
npm test
```

Expected: `No test files found` (exits 0 or with a no-files warning — either is fine at this stage).

---

## Task 2: Create `src/importer.ts` — pure parsing functions

**Files:**
- Create: `src/importer.ts`
- Create: `src/importer.test.ts`

Move the five pure helpers out of `import.ts` into `importer.ts` and export them. Do not touch `runImport` yet — that's Task 3.

- [ ] **Step 1: Write the failing tests**

Create `src/importer.test.ts`:

```typescript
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
```

- [ ] **Step 2: Run tests — verify they fail**

```bash
npm test
```

Expected: fails with `Cannot find module './importer.ts'`

- [ ] **Step 3: Create `src/importer.ts` with the pure functions**

```typescript
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'

export interface Character {
  account: string
  server: string
  name: string
  class: string
  timePlayed: number
}

export function parseLua(content: string): Omit<Character, 'account'>[] {
  const results: Omit<Character, 'account'>[] = []
  const entryRegex = /\["([^"]+)"\]\s*=\s*\{([^}]+)\}/g
  const timeRegex = /\["time"\]\s*=\s*(\d+)/
  const classRegex = /\["class"\]\s*=\s*"([^"]+)"/

  let match
  while ((match = entryRegex.exec(content)) !== null) {
    const key = match[1]
    const body = match[2]
    const timeMatch = timeRegex.exec(body)
    const classMatch = classRegex.exec(body)
    if (!timeMatch || !classMatch) continue

    const dashIdx = key.indexOf('-')
    if (dashIdx === -1) continue

    results.push({
      server: key.slice(0, dashIdx),
      name: key.slice(dashIdx + 1),
      class: classMatch[1],
      timePlayed: parseInt(timeMatch[1], 10),
    })
  }
  return results
}

// Extracts a top-level WoW SavedVariables table as raw text, stopping at the
// next top-level declaration. Only top-level vars are bare-word `Name = {`.
export function sliceTopLevelTable(content: string, varName: string): string {
  const start = content.indexOf(`${varName} = {`)
  if (start === -1) return ''
  const rest = content.slice(start)
  const nextRel = rest.slice(1).search(/\n[A-Za-z_]\w* = \{/)
  return nextRel === -1 ? rest : rest.slice(0, nextRel + 1)
}

// AccountPlayed stores realm slugs ("Area52") while DataStore stores display
// names ("Area 52"), so normalize away spaces/punctuation/case before joining.
export const normalize = (s: string) => s.replace(/[^a-z0-9]/gi, '').toLowerCase()

export function levelKey(server: string, name: string): string {
  return `${normalize(server)} ${normalize(name)}`
}

export function parseDataStore(savedVarsDir: string): {
  levels: Map<string, number>
  serverNames: Map<string, string>
} {
  const levels = new Map<string, number>()
  const serverNames = new Map<string, string>()

  let coreContent: string
  let infoContent: string
  try {
    coreContent = readFileSync(join(savedVarsDir, 'DataStore.lua'), 'utf-8')
    infoContent = readFileSync(join(savedVarsDir, 'DataStore_Characters.lua'), 'utf-8')
  } catch {
    return { levels, serverNames }
  }

  const idsBlock = sliceTopLevelTable(coreContent, 'DataStore_CharacterIDs')
  const byIndex = new Map<number, { server: string; name: string }>()
  const keyRegex = /\["Default\.([^."]+)\.([^"]*)"\]\s*=\s*(\d+)/g
  let km
  while ((km = keyRegex.exec(idsBlock)) !== null) {
    byIndex.set(parseInt(km[3], 10), { server: km[1], name: km[2] })
    serverNames.set(normalize(km[1]), km[1])
  }

  const infoBlock = sliceTopLevelTable(infoContent, 'DataStore_Characters_Info')
  const entryRegex = /\{([^{}]*)\}/g
  let idx = 0
  let em
  while ((em = entryRegex.exec(infoBlock)) !== null) {
    idx += 1
    const ref = byIndex.get(idx)
    if (!ref) continue
    const biMatch = /\["BaseInfo"\]\s*=\s*(\d+)/.exec(em[1])
    if (!biMatch) continue
    const level = parseInt(biMatch[1], 10) & 0x7f
    if (level > 0) levels.set(levelKey(ref.server, ref.name), level)
  }

  return { levels, serverNames }
}

export function findAccounts(wowPath: string): { account: string; luaPath: string }[] {
  const accountDir = join(wowPath, 'WTF', 'Account')
  const entries = readdirSync(accountDir, { withFileTypes: true })
  const found: { account: string; luaPath: string }[] = []

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const luaPath = join(accountDir, entry.name, 'SavedVariables', 'AccountPlayed.lua')
    try {
      readFileSync(luaPath)
      found.push({ account: entry.name, luaPath })
    } catch {
      // no AccountPlayed data for this account
    }
  }
  return found
}
```

- [ ] **Step 4: Run tests — verify they pass**

```bash
npm test
```

Expected: all `parseLua` and `sliceTopLevelTable` tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/importer.ts src/importer.test.ts package.json package-lock.json
git commit -m "feat: extract pure import logic into importer.ts with tests"
```

---

## Task 3: Add `initDb` and `runImport` to `src/importer.ts`

**Files:**
- Modify: `src/importer.ts`
- Modify: `src/importer.test.ts`

`initDb` enables WAL mode, creates the main tables idempotently, and drops any stale shadow tables left by a previous crashed run. `runImport` populates shadow tables and swaps them atomically.

- [ ] **Step 1: Write the failing tests for `runImport`**

Replace the entire `src/importer.test.ts` with this (adds Database/fs imports and two new `runImport` tests after the existing ones):

```typescript
import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { parseLua, sliceTopLevelTable, initDb, runImport } from './importer.ts'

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
```

- [ ] **Step 2: Run tests — verify the new tests fail**

```bash
npm test
```

Expected: the `parseLua` and `sliceTopLevelTable` tests still pass; the `runImport` tests fail with `initDb is not exported`.

- [ ] **Step 3: Add `initDb` and `runImport` to `src/importer.ts`**

Add these imports at the top of `src/importer.ts`:

```typescript
import Database from 'better-sqlite3'
import { dirname } from 'path'
```

Then append to the end of `src/importer.ts`:

```typescript
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account TEXT NOT NULL,
    server TEXT NOT NULL,
    name TEXT NOT NULL,
    class TEXT NOT NULL,
    time_played INTEGER NOT NULL,
    level INTEGER
  );
  CREATE TABLE IF NOT EXISTS imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_path TEXT NOT NULL,
    imported_at TEXT NOT NULL,
    character_count INTEGER NOT NULL
  );
`

export function initDb(db: Database.Database): void {
  db.pragma('journal_mode=WAL')
  db.exec(SCHEMA)
  db.exec('DROP TABLE IF EXISTS characters_new; DROP TABLE IF EXISTS imports_new;')
}

export function runImport(
  wowPath: string,
  db: Database.Database,
): { totalChars: number; accountCount: number } {
  const accounts = findAccounts(wowPath)

  db.exec(`
    CREATE TABLE characters_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account TEXT NOT NULL,
      server TEXT NOT NULL,
      name TEXT NOT NULL,
      class TEXT NOT NULL,
      time_played INTEGER NOT NULL,
      level INTEGER
    );
    CREATE TABLE imports_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_path TEXT NOT NULL,
      imported_at TEXT NOT NULL,
      character_count INTEGER NOT NULL
    );
  `)

  const insert = db.prepare(
    'INSERT INTO characters_new (account, server, name, class, time_played, level) VALUES (?, ?, ?, ?, ?, ?)',
  )

  let totalChars = 0
  for (const { account, luaPath } of accounts) {
    const content = readFileSync(luaPath, 'utf-8')
    const chars = parseLua(content)
    const { levels, serverNames } = parseDataStore(dirname(luaPath))

    let withLevel = 0
    db.transaction((chars: Omit<Character, 'account'>[]) => {
      for (const c of chars) {
        const server = serverNames.get(normalize(c.server)) ?? c.server
        const level = levels.get(levelKey(server, c.name)) ?? null
        if (level !== null) withLevel += 1
        insert.run(account, server, c.name, c.class, c.timePlayed, level)
      }
    })(chars)

    db.prepare(
      'INSERT INTO imports_new (source_path, imported_at, character_count) VALUES (?, ?, ?)',
    ).run(luaPath, new Date().toISOString(), chars.length)

    totalChars += chars.length
    const levelNote =
      levels.size === 0
        ? ' (no DataStore/Altoholic level data)'
        : ` (${withLevel} with level)`
    console.log(`  [import] ${account}: ${chars.length} characters${levelNote}`)
  }

  db.transaction(() => {
    db.exec(`
      DROP TABLE IF EXISTS characters;
      ALTER TABLE characters_new RENAME TO characters;
      DROP TABLE IF EXISTS imports;
      ALTER TABLE imports_new RENAME TO imports;
    `)
  })()

  return { totalChars, accountCount: accounts.length }
}
```

- [ ] **Step 4: Run tests — verify they all pass**

```bash
npm test
```

Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/importer.ts src/importer.test.ts
git commit -m "feat: add initDb and runImport with atomic shadow-table swap"
```

---

## Task 4: Refactor `src/import.ts` as thin CLI wrapper

**Files:**
- Modify: `src/import.ts`

Replace the existing body with calls to `importer.ts`. The per-account summary log is now inside `runImport`, so the CLI just needs to print the final total.

- [ ] **Step 1: Replace `src/import.ts`**

```typescript
import Database from 'better-sqlite3'
import { mkdirSync } from 'fs'
import { join } from 'path'
import { findAccounts, initDb, runImport } from './importer.ts'

const PROJECT_ROOT = join(import.meta.dirname, '..')
const DB_PATH = join(PROJECT_ROOT, 'data', 'played.db')
const DEFAULT_WOW_PATH = join(
  process.env.HOME!,
  'Games',
  'World of Warcraft',
  '_retail_',
)

const wowPath = process.argv[2] || DEFAULT_WOW_PATH
console.log(`WoW path: ${wowPath}`)

const accounts = findAccounts(wowPath)
if (accounts.length === 0) {
  console.error('No AccountPlayed.lua files found. Is the path correct?')
  process.exit(1)
}

mkdirSync(join(PROJECT_ROOT, 'data'), { recursive: true })

const db = new Database(DB_PATH)
initDb(db)

const { totalChars, accountCount } = runImport(wowPath, db)

const totalTime = db
  .prepare('SELECT SUM(time_played) as total FROM characters')
  .get() as { total: number }
const days = Math.floor(totalTime.total / 86400)
const hours = Math.floor((totalTime.total % 86400) / 3600)

console.log(`\nDone: ${totalChars} characters across ${accountCount} account(s), ${days}d ${hours}h total`)
console.log(`Database: ${DB_PATH}`)

db.close()
```

- [ ] **Step 2: Verify the CLI still runs**

```bash
npm run import
```

Expected: same output as before (WoW path printed, characters imported, total printed). If WoW isn't installed at the default path, pass it explicitly: `npm run import -- /path/to/_retail_`

- [ ] **Step 3: Run tests to check nothing broke**

```bash
npm test
```

Expected: all tests pass.

- [ ] **Step 4: Commit**

```bash
git add src/import.ts
git commit -m "refactor: import.ts becomes thin CLI wrapper over importer.ts"
```

---

## Task 5: Add the import fiber to `src/server.ts`

**Files:**
- Modify: `src/server.ts`

Add `WOW_PATH` + `IMPORT_INTERVAL_SECONDS` via Effect `Config`, open a read-write DB connection, initialize it, and fork a polling fiber.

- [ ] **Step 1: Replace `src/server.ts`**

```typescript
import {
  HttpMiddleware,
  HttpRouter,
  HttpServer,
  HttpServerResponse,
} from '@effect/platform'
import { NodeHttpServer, NodeRuntime } from '@effect/platform-node'
import {
  Config,
  Duration,
  Effect,
  Layer,
  Ref,
  Schedule,
  Schema,
} from 'effect'
import Database from 'better-sqlite3'
import { statSync } from 'fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { findAccounts, initDb, runImport } from './importer.ts'

const PROJECT_ROOT = join(import.meta.dirname, '..')
const DB_PATH = join(PROJECT_ROOT, 'data', 'played.db')
const PUBLIC_DIR = join(import.meta.dirname, 'public')
const PORT = parseInt(process.env.PORT || '3000', 10)

const DEFAULT_WOW_PATH = join(
  process.env.HOME!,
  'Games',
  'World of Warcraft',
  '_retail_',
)

const Character = Schema.Struct({
  id: Schema.Number,
  account: Schema.String,
  server: Schema.String,
  name: Schema.String,
  class: Schema.String,
  time_played: Schema.Number,
  level: Schema.NullOr(Schema.Number),
})

const Import = Schema.Struct({
  id: Schema.Number,
  source_path: Schema.String,
  imported_at: Schema.String,
  character_count: Schema.Number,
})

const readDb = new Database(DB_PATH, { readonly: true })

const router = HttpRouter.empty.pipe(
  HttpRouter.get(
    '/',
    HttpServerResponse.file(join(PUBLIC_DIR, 'index.html')),
  ),
  HttpRouter.get(
    '/api/characters',
    Effect.gen(function* () {
      const rows = readDb.prepare('SELECT * FROM characters ORDER BY time_played DESC').all()
      const characters = Schema.decodeUnknownSync(Schema.Array(Character))(rows)
      return yield* HttpServerResponse.json(characters)
    }),
  ),
  HttpRouter.get(
    '/api/imports',
    Effect.gen(function* () {
      const rows = readDb.prepare('SELECT * FROM imports ORDER BY imported_at DESC').all()
      const imports = Schema.decodeUnknownSync(Schema.Array(Import))(rows)
      return yield* HttpServerResponse.json(imports)
    }),
  ),
)

const app = router.pipe(
  HttpServer.serve(HttpMiddleware.logger),
  HttpServer.withLogAddress,
)

const ServerLive = NodeHttpServer.layer(createServer, { port: PORT })

// Returns Map<filePath, mtimeMs> for all watchable files under wowPath.
// Returns an empty map (not an error) if wowPath is inaccessible.
function collectMtimes(wowPath: string): Map<string, number> {
  const mtimes = new Map<string, number>()
  let accounts: { luaPath: string }[]
  try {
    accounts = findAccounts(wowPath)
  } catch {
    return mtimes
  }
  for (const { luaPath } of accounts) {
    const dir = dirname(luaPath)
    for (const p of [
      luaPath,
      join(dir, 'DataStore.lua'),
      join(dir, 'DataStore_Characters.lua'),
    ]) {
      try {
        mtimes.set(p, statSync(p).mtimeMs)
      } catch {
        // file doesn't exist — skip
      }
    }
  }
  return mtimes
}

function makeImportLoop(
  db: Database.Database,
  wowPath: string,
  intervalSeconds: number,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    const mtimeRef = yield* Ref.make(new Map<string, number>())

    const tick = Effect.gen(function* () {
      const prev = yield* Ref.get(mtimeRef)
      const current = collectMtimes(wowPath)

      const isFirst = prev.size === 0
      const changed = [...current.entries()].some(([p, t]) => prev.get(p) !== t)

      if (isFirst || changed) {
        yield* Effect.log('Import: changes detected, running')
        const result = runImport(wowPath, db)
        yield* Effect.log(
          `Import: done — ${result.totalChars} chars / ${result.accountCount} accounts`,
        )
        yield* Ref.set(mtimeRef, current)
      } else {
        yield* Effect.log('Import: no changes')
      }
    }).pipe(
      Effect.catchAllCause(cause => Effect.logError('Import tick failed', cause)),
    )

    yield* Effect.repeat(tick, Schedule.spaced(Duration.seconds(intervalSeconds)))
  })
}

const program = Effect.gen(function* () {
  const wowPath = yield* Config.string('WOW_PATH').pipe(Config.withDefault(DEFAULT_WOW_PATH))
  const intervalSeconds = yield* Config.integer('IMPORT_INTERVAL_SECONDS').pipe(
    Config.withDefault(60),
  )

  const writeDb = new Database(DB_PATH)
  initDb(writeDb)

  yield* Effect.forkDaemon(makeImportLoop(writeDb, wowPath, intervalSeconds))
  yield* Layer.launch(Layer.provide(app, ServerLive))
})

NodeRuntime.runMain(program)
```

- [ ] **Step 2: Run tests**

```bash
npm test
```

Expected: all tests still pass (server.ts changes don't affect tests).

- [ ] **Step 3: Start the dev server and verify the import fiber logs appear**

```bash
npm run dev
```

Expected: within a few seconds you should see Effect log output like:
```
Import: changes detected, running
  [import] ACCOUNTNAME: N characters (...)
Import: done — N chars / 1 accounts
```

Then after 60 seconds (or `IMPORT_INTERVAL_SECONDS`):
```
Import: no changes
```

- [ ] **Step 4: Verify the API still works**

```bash
curl http://localhost:3000/api/characters | head -c 200
```

Expected: JSON array of characters.

- [ ] **Step 5: Commit**

```bash
git add src/server.ts
git commit -m "feat: fork scheduled import fiber in server with Effect Config and modtime checking"
```
