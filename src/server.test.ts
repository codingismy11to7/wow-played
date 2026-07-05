import { describe, it, expect } from 'vitest'
import { Duration, Effect, Fiber, Layer, PubSub } from 'effect'
import { HttpServer } from '@effect/platform'
import { NodeHttpServer } from '@effect/platform-node'
import { createServer } from 'node:http'
import Database from 'better-sqlite3'
import { initDb } from './importer.js'
import { makeRouter } from './server.js'

const TEST_PORT = 34599

describe('WebSocket notifications', () => {
  it('notifies connected clients when import completes', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const notifyPub = yield* PubSub.unbounded<void>()
        const db = new Database(':memory:')
        initDb(db)

        const router = makeRouter(db, notifyPub)
        const serverLayer = NodeHttpServer.layer(createServer, { port: TEST_PORT })
        const serverFiber = yield* Effect.fork(
          Layer.launch(Layer.provide(router.pipe(HttpServer.serve()), serverLayer)),
        )
        yield* Effect.sleep('100 millis')

        const messageEffect = Effect.async<string>(resume => {
          const ws = new WebSocket(`ws://localhost:${TEST_PORT}/ws`)
          ws.onmessage = e => {
            ws.close()
            resume(Effect.succeed(String(e.data)))
          }
          ws.onerror = e => resume(Effect.die(new Error(String(e))))
        })

        const msgFiber = yield* Effect.fork(messageEffect)
        yield* Effect.sleep('50 millis')
        yield* PubSub.publish(notifyPub, void 0)

        const msg = yield* Fiber.join(msgFiber).pipe(
          Effect.timeout(Duration.seconds(3)),
        )

        expect(JSON.parse(msg)).toEqual({ type: 'import_complete' })

        yield* Fiber.interrupt(serverFiber)
      }),
    )
  }, 10000)
})
