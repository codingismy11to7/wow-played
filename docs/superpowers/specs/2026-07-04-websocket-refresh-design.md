# WebSocket Frontend Refresh Design

**Date:** 2026-07-04

## Goal

When the import fiber completes a successful import, notify all connected browser clients to silently re-fetch and re-render their data — no visible flash or user action required.

## Transport: Effect WebSocket upgrade

`@effect/platform-node` has built-in WebSocket upgrade support. Calling `yield* HttpServerRequest.upgrade` inside an HTTP route handler returns an Effect `Socket`. The `ws` npm library is used under the hood (already a transitive dependency), but no application code touches it directly.

A new `GET /ws` route is added to the router. Its handler:

1. `yield* HttpServerRequest.upgrade` → `Socket`
2. Enter a scoped block:
   - Acquire `socket.writer` → scoped write function
   - Subscribe to the shared `PubSub<void>`
   - Fork a fiber that loops: `Queue.take(subscription)` → `write(JSON.stringify({ type: "import_complete" }))`
   - `yield* socket.run(_ => Effect.void)` — blocks until the client disconnects
3. Scope cleanup: kills the forwarding fiber, drops the subscription

Each connected client has its own forked handler fiber. When the client disconnects, `socket.run` completes, the scope unwinds, and the fiber terminates cleanly.

## Server-Side Plumbing: PubSub

A `PubSub<void>` is created once in `program` and threaded through the app as a plain parameter (same pattern as `readDb`).

```
program:
  notifyPub ← PubSub.unbounded<void>()
  makeRouter(readDb, notifyPub)        →  router
  makeImportLoop(writeDb, ..., notifyPub)  →  import fiber (forked daemon)
```

**Import loop** — after `runImport` succeeds, add:
```
yield* PubSub.publish(notifyPub, void 0)
```

**Router** — `/ws` handler subscribes each new connection to `notifyPub` and forwards published events to the socket as described above.

If no clients are connected, `publish` is a no-op. Multiple open browser tabs each receive the notification independently via their own subscription queue.

## Client-Side: Silent Refresh

Three additions to `index.html`:

### Chart instance tracking

Chart.js instances must be destroyed before re-creating on the same canvas element. Two module-level variables replace the current inline `new Chart(...)` calls:

```js
let classChart = null
let serverChart = null
```

`renderClassChart()` and `renderServerChart()` each call `.destroy()` on the existing instance (if present) before constructing a new one.

### `refresh()` function

```js
async function refresh() {
  all = await (await fetch('/api/characters')).json()
  renderSummary()
  renderClassChart()
  renderServerChart()
  renderTable()
}
```

`init()` calls `refresh()` instead of duplicating the fetch + render sequence. Search filter and sort state are preserved across refreshes since they live in module-level variables and DOM state.

### WebSocket connection with reconnect

```js
let reconnectDelay = 1000
function connect() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const ws = new WebSocket(`${proto}//${location.host}/ws`)
  ws.onopen = () => { reconnectDelay = 1000 }
  ws.onmessage = e => {
    const msg = JSON.parse(e.data)
    if (msg.type === 'import_complete') refresh()
  }
  ws.onclose = () => {
    setTimeout(connect, reconnectDelay)
    reconnectDelay = Math.min(reconnectDelay * 2, 30000)
  }
}
connect()
```

On successful connect, the delay resets to 1 second. On each close, it doubles (capped at 30s). This covers the server-restart case.

## Out of Scope

- Authentication or per-client filtering of notifications (single-user local tool)
- Displaying a visual "refreshed" indicator to the user
- Server-sent events or polling alternatives
