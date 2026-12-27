# Anti-Call (`attachAntiCall`)

Reject incoming WhatsApp calls automatically, in one line:

```ts
import { attachAntiCall } from 'zanliex-zapo'

const antiCall = attachAntiCall(client)
```

Every incoming call `offer` is rejected with a `call > reject` stanza carrying
the `call-id` and `call-creator` from the offer. The same call is rejected at
most once, and non-offer call events (`accept`, `terminate`, ...) are ignored.

## Options

```ts
const antiCall = attachAntiCall(client, {
    warningMessage: 'Calls are not accepted, please send a message.',
    block: true,
    shouldReject: (event) => !event.isVideo,
    onRejected: ({ callerJid, warned, blocked }) => {},
    onError: (error, event) => {}
})
```

- `warningMessage` — optional text sent to the caller after the reject.
  Nothing is sent when this is unset.
- `block` — opt-in only. When `true`, the caller is blocked through
  `client.privacy.blockUser` after the reject. Blocking is a permanent action
  against a person, so it is never on by default.
- `shouldReject` — return `false` to let a call ring, for example for an
  allowlist of callers.
- `onRejected` / `onError` — observe outcomes. A failed reject, warning, or
  block is reported through `onError` instead of throwing into the event loop.

## Controller

```ts
antiCall.rejectedCount
antiCall.isActive
antiCall.detach()
```

`detach()` removes the listener and stops rejecting. It is safe to call twice.

## Lower level

`buildCallRejectNode(event)` returns the reject stanza for an incoming call
event, or `null` when the event lacks `callId`, `callCreatorJid`, or a caller
JID. Use it to send the reject yourself through `client.lowlevel.sendNode`.
