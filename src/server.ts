import { createServer } from "node:http"
import { join } from "node:path"

import * as HttpMiddleware from "@effect/platform/HttpMiddleware"
import * as HttpRouter from "@effect/platform/HttpRouter"
import * as HttpServer from "@effect/platform/HttpServer"
import * as HttpServerRequest from "@effect/platform/HttpServerRequest"
import * as HttpServerResponse from "@effect/platform/HttpServerResponse"
import { SocketCloseError } from "@effect/platform/Socket"
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer"
import * as NodeRuntime from "@effect/platform-node/NodeRuntime"
import Database from "better-sqlite3"
import * as Config from "effect/Config"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as PubSub from "effect/PubSub"
import * as Queue from "effect/Queue"
import * as Ref from "effect/Ref"
import * as Schema from "effect/Schema"
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, watch } from "fs"

import { findAccounts, initDb, runImport } from "./importer.js"

export const WATCHER_DEBOUNCE_MS = 500

export const makeWatcher = (
  wowPath: string,
  wakeQueue: Queue.Queue<void>,
): Effect.Effect<void> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      let timer: ReturnType<typeof setTimeout> | null = null
      const watchers: import("fs").FSWatcher[] = []

      const onEvent = () => {
        if (timer !== null) clearTimeout(timer)
        timer = setTimeout(() => {
          timer = null
          Effect.runFork(Queue.offer(wakeQueue, void 0))
        }, WATCHER_DEBOUNCE_MS)
      }

      let accounts: { luaPath: string }[] = []
      try {
        accounts = findAccounts(wowPath)
      } catch {
        // wowPath not accessible — start with zero watchers
      }

      for (const { luaPath } of accounts) {
        try {
          const watcher = watch(luaPath, onEvent)
          watcher.on("error", () => {})
          watchers.push(watcher)
        } catch {
          // file not yet present — skip
        }
      }

      return { watchers, getTimer: () => timer }
    }),
    ({ watchers, getTimer }) =>
      Effect.sync(() => {
        const t = getTimer()
        if (t !== null) clearTimeout(t)
        for (const w of watchers) w.close()
      }),
  ).pipe(
    Effect.andThen(Effect.never),
    Effect.scoped,
    Effect.withLogSpan("Watcher"),
  )

const PROJECT_ROOT = join(import.meta.dirname, "..")

export const dataDirConfig = Config.string("DATA_DIR").pipe(
  Config.withDefault(join(PROJECT_ROOT, "data")),
)

const PUBLIC_DIR = process.env.PUBLIC_DIR ?? join(import.meta.dirname, "public")
const PORT = parseInt(process.env.PORT || "3000", 10)
const ADDON_SOURCE_DIR = process.env.ADDON_SOURCE_DIR ?? join(PROJECT_ROOT, "addon", "WowPlayed")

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
  region: Schema.NullOr(Schema.String),
  time_played: Schema.Number,
  level: Schema.NullOr(Schema.Number),
  race: Schema.NullOr(Schema.String),
  faction: Schema.NullOr(Schema.String),
  spec: Schema.NullOr(Schema.String),
  item_level: Schema.NullOr(Schema.Number),
  guild: Schema.NullOr(Schema.String),
  gold: Schema.NullOr(Schema.Number),
  achievement_points: Schema.NullOr(Schema.Number),
  last_seen: Schema.NullOr(Schema.String),
  name_with_title: Schema.NullOr(Schema.String),
  honor_level: Schema.NullOr(Schema.Number),
  hearthstone: Schema.NullOr(Schema.String),
  professions: Schema.NullOr(Schema.String),
})

const Import = Schema.Struct({
  id: Schema.Number,
  source_path: Schema.String,
  imported_at: Schema.String,
  character_count: Schema.Number,
})

const ServerLive = NodeHttpServer.layer(createServer, { port: PORT })

export const makeRouter = (readDb: Database.Database, notifyPub: PubSub.PubSub<void>) =>
  HttpRouter.empty.pipe(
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
    HttpRouter.get(
      "/ws",
      Effect.gen(function* () {
        const socket = yield* Effect.orDie(HttpServerRequest.upgrade)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const write = yield* socket.writer
            const sub = yield* PubSub.subscribe(notifyPub)
            yield* Effect.forkScoped(
              Effect.forever(
                Effect.flatMap(Queue.take(sub), () =>
                  write(JSON.stringify({ type: "import_complete" })),
                ),
              ),
            )
            yield* socket.run(() => Effect.void)
          }).pipe(Effect.catchIf(SocketCloseError.isClean(code => code === 1001), () => Effect.void)),
        )
        return HttpServerResponse.empty()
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
    try {
      mtimes.set(luaPath, statSync(luaPath).mtimeMs)
    } catch {
      // file doesn't exist — skip
    }
  }
  return mtimes
}

const syncAddon = (wowPath: string): string[] => {
  const destDir = join(wowPath, "Interface", "AddOns", "WowPlayed")
  mkdirSync(destDir, { recursive: true })
  const synced: string[] = []
  for (const file of readdirSync(ADDON_SOURCE_DIR)) {
    const src = join(ADDON_SOURCE_DIR, file)
    const dest = join(destDir, file)
    let destContent: string | null = null
    try { destContent = readFileSync(dest, "utf-8") } catch { /* not yet present */ }
    const srcContent = readFileSync(src, "utf-8")
    if (srcContent !== destContent) {
      copyFileSync(src, dest)
      synced.push(file)
    }
  }
  return synced
}

const makeImportLoop = (
  db: Database.Database,
  wowPath: string,
  intervalSeconds: number,
  notifyPub: PubSub.PubSub<void>,
): Effect.Effect<void> => Effect.gen(function* () {
  const mtimeRef = yield* Ref.make(new Map<string, number>())
  const hasRunRef = yield* Ref.make(false)
  const wokeByWatcherRef = yield* Ref.make(false)

  const tick = Effect.gen(function* () {
    const woke = yield* Ref.getAndSet(wokeByWatcherRef, false)
    if (woke) yield* Effect.log("woken by file watcher")
    const synced = yield* Effect.try({ try: () => syncAddon(wowPath), catch: e => e }).pipe(
      Effect.catchAll(e => Effect.logWarning("syncAddon failed", e).pipe(Effect.as([]))),
    )
    if (synced.length > 0) yield* Effect.log(`Addon synced: ${synced.join(", ")}`)
    const prev = yield* Ref.get(mtimeRef)
    const current = collectMtimes(wowPath)

    const hasRun = yield* Ref.get(hasRunRef)
    const changed = [...current.entries()].some(([p, t]) => prev.get(p) !== t)

    if (!hasRun || changed) {
      yield* Effect.log("changes detected, running")
      const result = runImport(wowPath, db)
      yield* Effect.log(
        `done — ${result.totalChars} chars / ${result.accountCount} accounts`,
      )
      yield* Ref.set(mtimeRef, current)
      yield* Ref.set(hasRunRef, true)
      yield* PubSub.publish(notifyPub, void 0)
    } else {
      yield* Effect.logTrace("no changes")
    }
  }).pipe(
    Effect.catchAllCause(cause => Effect.logError("Import tick failed", cause)),
    Effect.withLogSpan("Import"),
  )

  const wakeQueue = yield* Queue.dropping<void>(1)

  yield* Effect.forkDaemon(makeWatcher(wowPath, wakeQueue))

  yield* Effect.forever(
    tick.pipe(
      Effect.andThen(
        Effect.race(
          Effect.sleep(Duration.seconds(intervalSeconds)),
          Queue.take(wakeQueue).pipe(
            Effect.tap(() => Ref.set(wokeByWatcherRef, true)),
          ),
        ),
      ),
    ),
  )
})

const program = Effect.gen(function* () {
  const wowPath = yield* Config.string("WOW_PATH").pipe(Config.withDefault(DEFAULT_WOW_PATH))
  const intervalSeconds = yield* Config.integer("IMPORT_INTERVAL_SECONDS").pipe(
    Config.withDefault(60),
  )

  const dataDir = yield* dataDirConfig
  mkdirSync(dataDir, { recursive: true })
  const dbPath = join(dataDir, "played.db")

  const writeDb = new Database(dbPath)
  initDb(writeDb)

  const readDb = new Database(dbPath, { readonly: true })
  const notifyPub = yield* PubSub.unbounded<void>()
  const router = makeRouter(readDb, notifyPub)
  const app = router.pipe(
    HttpServer.serve(HttpMiddleware.logger),
    HttpServer.withLogAddress,
  )

  yield* Effect.forkDaemon(makeImportLoop(writeDb, wowPath, intervalSeconds, notifyPub))
  yield* Layer.launch(Layer.provide(app, ServerLive))
})

const isMain = process.argv[1] === new URL(import.meta.url).pathname

if (isMain) {
  NodeRuntime.runMain(program)
}
