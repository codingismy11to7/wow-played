# File Watcher Design

**Date:** 2026-07-05

## Problem

The import loop polls for `WowPlayed.lua` changes every 60 seconds (`IMPORT_INTERVAL_SECONDS`). After logging out of WoW (which flushes SavedVariables), the user waits up to a minute for the UI to reflect new data. We want near-immediate detection instead.

## Goal

Trigger an import as soon as the OS reports that a `WowPlayed.lua` file has changed, while keeping the existing 60-second loop as a safety-net fallback.

## Scope

Only `src/server.ts` changes. No new files, no new dependencies.

---

## Architecture

Two changes inside `server.ts`:

1. **`makeWatcher`** — wraps `fs.watch` as an Effect resource that signals a shared queue when any watched file changes.
2. **`makeImportLoop` restructure** — creates the wake queue, forks the watcher, and replaces the `Schedule.spaced` repeat with a manual loop that races the 60s sleep against the queue.

The existing mtime-comparison logic inside `tick` is unchanged. If a stale watcher event fires and nothing actually changed, `tick` skips the import as it does today.

---

## `makeWatcher`

```ts
const WATCHER_DEBOUNCE_MS = 500

const makeWatcher = (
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
      try { accounts = findAccounts(wowPath) } catch { /* wowPath not yet accessible */ }

      for (const { luaPath } of accounts) {
        try { watchers.push(watch(luaPath, onEvent)) } catch { /* file not yet present */ }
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
```

**Notes:**
- `watch` is Node's `fs.watch` — add it to the existing `fs` destructure import.
- Watches files found at startup only. The 60s loop already handles new accounts appearing later.
- 500ms debounce coalesces burst writes. A shared `Queue.dropping(1)` on the caller side prevents signal pile-up.
- `Effect.never` keeps the fiber alive until interrupted. `Effect.scoped` ensures `acquireRelease` finalizers run on interrupt.

---

## `makeImportLoop` restructure

Three changes to the existing function signature and body:

1. Create `wakeQueue = Queue.dropping<void>(1)` internally.
2. Fork the watcher as a daemon sibling fiber.
3. Replace `Effect.repeat(tick, Schedule.spaced(...))` with a manual forever-loop.

```ts
const makeImportLoop = (
  db: Database.Database,
  wowPath: string,
  intervalSeconds: number,
  notifyPub: PubSub.PubSub<void>,
): Effect.Effect<void> => Effect.gen(function* () {
  const mtimeRef = yield* Ref.make(new Map<string, number>())
  const hasRunRef = yield* Ref.make(false)
  const wakeQueue = yield* Queue.dropping<void>(1)

  yield* Effect.forkDaemon(makeWatcher(wowPath, wakeQueue))

  const tick = /* unchanged */ ...

  yield* Effect.forever(
    tick.pipe(
      Effect.andThen(
        Effect.race(
          Effect.sleep(Duration.seconds(intervalSeconds)),
          Queue.take(wakeQueue).pipe(
            Effect.tap(() => Effect.log("woken by file watcher")),
          ),
        ),
      ),
    ),
  )
})
```

The `tick` body is identical to the current implementation.

---

## Behavior

| Scenario | Outcome |
|---|---|
| WoW logs out, file changes | Watcher fires → 500ms debounce → queue signal → loop wakes → import runs |
| Watcher fires but file unchanged (stale event) | Loop wakes → mtime check finds no change → import skipped |
| New account added after startup | 60s loop detects it on next tick (watcher does not cover it) |
| wowPath inaccessible at startup | `findAccounts` throws → caught → zero watchers → loop-only mode |
| File doesn't exist yet at startup | `watch()` throws → caught → skipped → loop-only mode for that file |

---

## What does not change

- `importer.ts` — untouched
- Frontend / WebSocket notification path — untouched
- Tests — no new test surface; existing behavior is preserved
- `IMPORT_INTERVAL_SECONDS` env var — still respected as the fallback interval
