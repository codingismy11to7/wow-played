import { createServer } from "node:http"

import * as HttpServer from "@effect/platform/HttpServer"
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer"
import Database from "better-sqlite3"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as PubSub from "effect/PubSub"
import * as Queue from "effect/Queue"
import { mkdirSync, mkdtempSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { describe, expect, it } from "vitest"

import { initDb } from "./importer.js"
import { makeRouter, makeWatcher, WATCHER_DEBOUNCE_MS } from "./server.js"

const TEST_PORT = 34599

describe("WebSocket notifications", () => {
  it("notifies connected clients when import completes", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const notifyPub = yield* PubSub.unbounded<void>()
        const db = new Database(":memory:")
        initDb(db)

        const router = makeRouter(db, notifyPub)
        const serverLayer = NodeHttpServer.layer(createServer, { port: TEST_PORT })
        const serverFiber = yield* Effect.fork(
          Layer.launch(Layer.provide(router.pipe(HttpServer.serve()), serverLayer)),
        )
        yield* Effect.sleep("100 millis")

        const messageEffect = Effect.async<string>(resume => {
          const ws = new WebSocket(`ws://localhost:${TEST_PORT}/ws`)
          ws.onmessage = e => {
            ws.close()
            resume(Effect.succeed(String(e.data)))
          }
          ws.onerror = e => resume(Effect.die(new Error(String(e))))
        })

        const msgFiber = yield* Effect.fork(messageEffect)
        yield* Effect.sleep("50 millis")
        yield* PubSub.publish(notifyPub, void 0)

        const msg = yield* Fiber.join(msgFiber).pipe(
          Effect.timeout(Duration.seconds(3)),
        )

        expect(JSON.parse(msg)).toEqual({ type: "import_complete" })

        yield* Fiber.interrupt(serverFiber)
      }),
    )
  }, 10000)
})

describe("makeWatcher", () => {
  it("sends a signal to the queue when a watched file changes", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const wowPath = mkdtempSync(join(tmpdir(), "wow-watcher-"))
        const accountDir = join(wowPath, "WTF", "Account", "TESTACCT", "SavedVariables")
        mkdirSync(accountDir, { recursive: true })
        const luaPath = join(accountDir, "WowPlayed.lua")
        writeFileSync(luaPath, "initial")

        const wakeQueue = yield* Queue.dropping<void>(1)
        const watcherFiber = yield* Effect.forkDaemon(makeWatcher(wowPath, wakeQueue))
        yield* Effect.sleep(Duration.millis(50))

        writeFileSync(luaPath, "updated")

        yield* Queue.take(wakeQueue).pipe(Effect.timeout(Duration.seconds(3)))

        yield* Fiber.interrupt(watcherFiber)
      }),
    )
  }, 8000)

  it("debounces rapid writes into a single queue signal", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const wowPath = mkdtempSync(join(tmpdir(), "wow-debounce-"))
        const accountDir = join(wowPath, "WTF", "Account", "TESTACCT", "SavedVariables")
        mkdirSync(accountDir, { recursive: true })
        const luaPath = join(accountDir, "WowPlayed.lua")
        writeFileSync(luaPath, "initial")

        const wakeQueue = yield* Queue.unbounded<void>()
        const watcherFiber = yield* Effect.forkDaemon(makeWatcher(wowPath, wakeQueue))
        yield* Effect.sleep(Duration.millis(50))

        writeFileSync(luaPath, "update 1")
        writeFileSync(luaPath, "update 2")
        writeFileSync(luaPath, "update 3")

        yield* Effect.sleep(Duration.millis(WATCHER_DEBOUNCE_MS + 300))

        const size = yield* Queue.size(wakeQueue)
        expect(size).toBe(1)

        yield* Fiber.interrupt(watcherFiber)
      }),
    )
  }, 8000)

  it("starts without error and emits no signals when wowPath does not exist", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const wakeQueue = yield* Queue.dropping<void>(1)
        const watcherFiber = yield* Effect.forkDaemon(
          makeWatcher("/nonexistent/wow/path/that/does/not/exist", wakeQueue),
        )
        yield* Effect.sleep(Duration.millis(50))

        const size = yield* Queue.size(wakeQueue)
        expect(size).toBe(0)

        yield* Fiber.interrupt(watcherFiber)
      }),
    )
  }, 5000)
})
