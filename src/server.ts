import { createServer } from "node:http"
import { dirname, join } from "node:path"

import * as HttpMiddleware from "@effect/platform/HttpMiddleware"
import * as HttpRouter from "@effect/platform/HttpRouter"
import * as HttpServer from "@effect/platform/HttpServer"
import * as HttpServerResponse from "@effect/platform/HttpServerResponse"
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer"
import * as NodeRuntime from "@effect/platform-node/NodeRuntime"
import Database from "better-sqlite3"
import * as Config from "effect/Config"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Ref from "effect/Ref"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import { statSync } from "fs"

import { findAccounts, initDb, runImport } from "./importer.js"

const PROJECT_ROOT = join(import.meta.dirname, "..")
const DB_PATH = join(PROJECT_ROOT, "data", "played.db")
const PUBLIC_DIR = join(import.meta.dirname, "public")
const PORT = parseInt(process.env.PORT || "3000", 10)

const DEFAULT_WOW_PATH = join(
  process.env.HOME!,
  "Games",
  "World of Warcraft",
  "_retail_",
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

const ServerLive = NodeHttpServer.layer(createServer, { port: PORT })

const makeRouter = (readDb: Database.Database) => HttpRouter.empty.pipe(
    HttpRouter.get(
      "/",
      HttpServerResponse.file(join(PUBLIC_DIR, "index.html")),
    ),
    HttpRouter.get(
      "/api/characters",
      Effect.gen(function* () {
        const rows = readDb.prepare("SELECT * FROM characters ORDER BY time_played DESC").all()
        const characters = Schema.decodeUnknownSync(Schema.Array(Character))(rows)
        return yield* HttpServerResponse.json(characters)
      }),
    ),
    HttpRouter.get(
      "/api/imports",
      Effect.gen(function* () {
        const rows = readDb.prepare("SELECT * FROM imports ORDER BY imported_at DESC").all()
        const imports = Schema.decodeUnknownSync(Schema.Array(Import))(rows)
        return yield* HttpServerResponse.json(imports)
      }),
    ),
  )

// Returns Map<filePath, mtimeMs> for all watchable files under wowPath.
// Returns an empty map (not an error) if wowPath is inaccessible.
const collectMtimes = (wowPath: string): Map<string, number> => {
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
      join(dir, "DataStore.lua"),
      join(dir, "DataStore_Characters.lua"),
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

const makeImportLoop = (
  db: Database.Database,
  wowPath: string,
  intervalSeconds: number,
): Effect.Effect<void> => Effect.gen(function* () {
    const mtimeRef = yield* Ref.make(new Map<string, number>())
    const hasRunRef = yield* Ref.make(false)

    const tick = Effect.gen(function* () {
      const prev = yield* Ref.get(mtimeRef)
      const current = collectMtimes(wowPath)

      const hasRun = yield* Ref.get(hasRunRef)
      const changed = [...current.entries()].some(([p, t]) => prev.get(p) !== t)

      if (!hasRun || changed) {
        yield* Effect.log("Import: changes detected, running")
        const result = runImport(wowPath, db)
        yield* Effect.log(
          `Import: done — ${result.totalChars} chars / ${result.accountCount} accounts`,
        )
        yield* Ref.set(mtimeRef, current)
        yield* Ref.set(hasRunRef, true)
      } else {
        yield* Effect.logTrace("Import: no changes")
      }
    }).pipe(
      Effect.catchAllCause(cause => Effect.logError("Import tick failed", cause)),
    )

    yield* Effect.repeat(tick, Schedule.spaced(Duration.seconds(intervalSeconds)))
  })

const program = Effect.gen(function* () {
  const wowPath = yield* Config.string("WOW_PATH").pipe(Config.withDefault(DEFAULT_WOW_PATH))
  const intervalSeconds = yield* Config.integer("IMPORT_INTERVAL_SECONDS").pipe(
    Config.withDefault(60),
  )

  const writeDb = new Database(DB_PATH)
  initDb(writeDb)

  const readDb = new Database(DB_PATH, { readonly: true })
  const router = makeRouter(readDb)
  const app = router.pipe(
    HttpServer.serve(HttpMiddleware.logger),
    HttpServer.withLogAddress,
  )

  yield* Effect.forkDaemon(makeImportLoop(writeDb, wowPath, intervalSeconds))
  yield* Layer.launch(Layer.provide(app, ServerLive))
})

NodeRuntime.runMain(program)
