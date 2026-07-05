import { createServer } from "node:http"

import * as HttpServer from "@effect/platform/HttpServer"
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer"
import Database from "better-sqlite3"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as PubSub from "effect/PubSub"
import { describe, expect, it } from "vitest"

import { initDb } from "./importer.js"
import { makeRouter } from "./server.js"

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
