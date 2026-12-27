# Graceful Shutdown & Health Snapshot

Built for Pterodactyl, Docker, and low-RAM VPS deployments where stopping a bot cleanly prevents WhatsApp `440` stream-conflict errors and incomplete auth flushes, and where operators need a single-call runtime health snapshot.

## Quick Start

```ts
import { createLowMemoryProfile, createMemoryWatchdog, createStore, WaClient } from 'zanliex-zapo'

const profile = createLowMemoryProfile({ tier: 'low' })
const store = createStore({
    backends: { memory: { limits: profile.storeMemory.limits } },
    memory: { cacheTtlMs: profile.storeMemory.cacheTtlMs }
})

const client = new WaClient(profile.applyToClientOptions({ store, sessionId: 'bot-1' }))
const reconnect = client.enableAutoReconnect()
const sendQueue = client.createSendQueue(profile.helpers.sendQueue)
const watchdog = createMemoryWatchdog({
    ...profile.watchdog,
    storeSession: store.session('bot-1')
})

const shutdown = client.attachGracefulShutdown({
    reconnect,
    watchdog,
    sendQueue,
    timeoutMs: 10_000,
    onShutdownComplete: (report) => {
        console.log('shutdown complete:', report.ok, report.durationMs)
    }
})

await client.connect()

const health = client.getHealth({ sendQueue, reconnect, watchdog })
console.log(health.status, health.memory.rssMb, health.crypto.backend)
```

## Graceful Shutdown (`attachGracefulShutdown`)

`client.attachGracefulShutdown(options)` (or standalone `attachGracefulShutdown(client, options)`) registers `SIGTERM` and `SIGINT` handlers and executes teardown in a safe order:

1. `beforeShutdown(reason)` (optional user hook)
2. `reconnect.stop()` so disconnecting does not schedule a reconnect attempt
3. `watchdog.stop()`
4. `sendQueue.clear('shutdown: ...')`
5. `client.disconnect()` (pauses incoming events, flushes write-behind persistence, disposes plugins, closes socket cleanly)
6. `store.destroy()` (auto-wired from `client` unless overridden with `store: null`)
7. `afterShutdown(report)` and `onShutdownComplete(report)`

### Key Guarantees

- **Idempotent / single-flight**: Repeated calls to `shutdown()` return the same promise.
- **Error isolation**: A failure in one step (e.g., an already-closed socket) does not skip `store.destroy()`.
- **Bounded timeout**: A `timer.unref()` safety deadline (`timeoutMs`, default `10_000`) ensures a hung transport cannot stall container stop past Pterodactyl's kill grace period.
- **Second-signal force exit**: A second `SIGINT`/`SIGTERM` while shutdown is already in progress forces immediate exit (`forceExitOnSecondSignal: true` by default).
- **Clean manual shutdown**: Calling `await shutdown.shutdown('deploy')` does not call `process.exit()` unless `exitOnManualShutdown: true`.

## Health Snapshot (`getHealth` / `getHealthSnapshot`)

`client.getHealth(options)` returns a synchronous, immutable `WaHealthSnapshot`:

- `status`: `'healthy' | 'degraded' | 'unhealthy'`
- `uptimeMs` & `processUptimeMs`: client instance uptime and Node process uptime
- `connection`: `connected`, `registered`, `hasQr`, `hasPairingCode`, `meJid`, `meLid`, `clockSkewMs`, `connectedForMs`
- `memory`: `rssBytes`, `rssMb`, `heapUsedBytes`, `heapUsedMb`, `heapTotalBytes`, `externalBytes`, `arrayBuffersBytes`, `containerLimitBytes` (cgroup v2/v1 auto-detected), `rssRatio`, `pressure` (`'ok' | 'warn' | 'critical'`)
- `crypto`: `{ backend: 'napi' | 'wasm' | 'js', accelerated: boolean }`
- `sendQueue`, `reconnect`, `watchdog`: optional live stats when supplied
