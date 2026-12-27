# Decrypt Recovery & Telemetry

`zanliex-zapo` enhances inbound Signal/SenderKey decryption recovery in `WaRetryCoordinator` with structured client events, scope-aware state resets, and per-peer retry storm protection while staying wire-compatible with WhatsApp Web retry receipts.

## Client Events

Subscribe directly on `WaClient`:

```ts
client.on('decrypt_failure', (event) => {
    console.warn('decrypt failed', {
        id: event.stanzaId,
        scope: event.scope,
        encType: event.encType,
        reason: event.reasonName,
        retryCount: event.retryCount,
        action: event.action,
        sessionReset: event.sessionReset
    })
})

client.on('decrypt_recovered', (event) => {
    console.info('decrypt recovered', {
        id: event.stanzaId,
        via: event.via,
        attempts: event.attempts,
        elapsedMs: event.elapsedMs
    })
})

client.on('decrypt_giveup', (event) => {
    console.error('decrypt permanently gave up', {
        id: event.stanzaId,
        cause: event.cause,
        reason: event.reasonName,
        retryCount: event.retryCount
    })
})
```

### Event Summary

- `decrypt_failure`: emitted on every inbound decrypt failure with `scope` (`'direct' | 'group' | 'broadcast' | 'status'`), mapped `reasonCode` / `reasonName`, `action`, `sessionReset`, `offline`, and optional `cooldownRemainingMs`.
- `decrypt_recovered`: emitted when a previously failing stanza decrypts cleanly via `'retry_resend'` or `'placeholder_resend'`, including `attempts` and `elapsedMs`.
- `decrypt_giveup`: emitted when recovery stops permanently (`'max_retries'`, `'queue_saturated'`, or `'missing_registration'`).

## Scope-Aware Auto-Recovery

Enabled by default (`decryptRecovery.autoResetCorruptedState: true`):

- **1:1 chats (`msg` / `pkmsg`) and group distribution wrappers (`msg` / `pkmsg`)**: starting at retry attempt 2 (when the outbound retry receipt already carries fresh prekeys), corrupted session errors (`SignalErrorBadMac`, `SignalErrorInvalidSession`, `SignalErrorInvalidKeyId`, `SignalErrorInvalidKey`, `SignalErrorInvalidMessage`, `SignalErrorInvalidMsgKey`, `SignalErrorNoSession`) reset the local Signal session scope (classic + post-quantum) AND any known alternate PN/LID alias scope for the same device ID before sending the keyed retry receipt.
- **Group/broadcast/status `skmsg`**: corrupted sender-key errors reset **only** the local sender key for `(groupId, participantDevice)` via `senderKeyStore.deleteDeviceSenderKey(...)` without touching the participant's 1:1 Signal session, keeping the 1:1 channel intact for fresh sender-key distribution.

## Per-Peer Cooldown (Retry Storm Protection)

During large offline backlogs or broken-device bursts, repeated failures from one peer can exhaust prekeys and flood retry receipts. A bounded per-peer sliding window tracks bursts:

```ts
const client = new WaClient(
    {
        store,
        sessionId: 'default',
        decryptRecovery: {
            peerBurstThreshold: 5, // allowed failures per peer inside window
            peerBurstWindowMs: 10_000, // 10s sliding window
            peerCooldownMs: 15_000, // 15s cooldown (0 disables)
            autoResetCorruptedState: true
        }
    },
    logger
)
```

While a peer is in cooldown:

- Excess decrypt failures emit `decrypt_failure` with `action: 'cooldown_suppressed'` and `cooldownRemainingMs`.
- Stanzas are still acknowledged so offline resume does not redeliver them indefinitely.
- Other peers are unaffected, and any successful decrypt from that peer clears its cooldown immediately.
