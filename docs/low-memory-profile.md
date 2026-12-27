# Low-Memory Profile & Memory Watchdog

Designed for RAM-constrained hosts (128 MB - 512 MB Pterodactyl panels, small Docker containers, Termux, and low-spec VPS instances).

## Quick Start

```ts
import {
    createAntiDeleteCache,
    createLidPnResolver,
    createLowMemoryProfile,
    createMemoryWatchdog,
    createPollVoteTracker,
    createSendQueue,
    createStore,
    WaClient
} from 'zanliex-zapo'

const profile = createLowMemoryProfile({ tier: 'low' }) // 'ultra' | 'low' | 'balanced'

const store = createStore({
    memory: profile.storeMemory
})
const storeSession = store.session('panel-bot')

const client = new WaClient(
    profile.applyToClientOptions({
        store,
        sessionId: 'panel-bot',
        inboundGuard: { ...profile.helpers.inboundGuard, userCooldownMs: 1_000 }
    })
)

const lidPn = createLidPnResolver(profile.helpers.lidPn)
const antiDelete = createAntiDeleteCache(profile.helpers.antiDelete)
const polls = createPollVoteTracker(profile.helpers.pollTracker)
const sendQueue = createSendQueue(client, profile.helpers.sendQueue)

const watchdog = createMemoryWatchdog({
    ...profile.watchdog,
    storeSession,
    caches: [
        { name: 'antiDelete', clear: () => antiDelete.clear() },
        { name: 'polls', clear: () => polls.clear() }
    ],
    onPressure: (ev) => {
        console.warn(`[mem:${ev.level}] ${Math.round(ev.rssBytes / 1024 / 1024)}MB`)
    }
})

watchdog.start()
```

## Tiers

The optional [inbound guard](inbound-guard.md) uses two limits from `profile.helpers.inboundGuard`. The first limits saved message IDs and the second applies to each enabled cooldown.

- `ultra` keeps 256 message IDs and 64 entries per cooldown.
- `low` keeps 512 message IDs and 128 entries per cooldown.
- `balanced` keeps 1,024 message IDs and 256 entries per cooldown.

### Host memory budgets

- `ultra`: 128 MB - 256 MB panels (strictest cache caps, 200 MB RSS budget by default)
- `low` (default): 256 MB - 512 MB panels (balanced caps, 384 MB RSS budget by default)
- `balanced`: 512 MB - 1 GB VPS (relaxed caps, 768 MB RSS budget by default)

When running inside a Linux cgroup v2 or cgroup v1 container (such as Docker or Pterodactyl), `createLowMemoryProfile()` automatically detects the container memory limit via `detectContainerMemoryLimitBytes()` and clamps `watchdog.maxRssMb` to 90% of that limit if smaller than the tier default.

## Watchdog Safety Guarantees

- Clears store caches in place (`groupMetadata`, `chatMetadata`, `deviceList`, `messageSecret`) so live `WaClient` references stay valid (unlike `store.destroyCaches()`).
- Leaves `store.retry` untouched by default so pending resend payloads survive transient spikes (`clearRetryCacheOnTrim: true` opts in).
- Enforces `cooldownMs` between automatic trims to prevent cache thrashing.
- Calls `timer.unref()` so the watchdog never blocks graceful Node.js exit.
