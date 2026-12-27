# LID <-> PN Resolver & Group Admin Helpers

WhatsApp now addresses many group participants and 1:1 chats using Linked-Device IDs (`@lid`) instead of phone-number JIDs (`@s.whatsapp.net`). `zanliex-zapo` includes a built-in bidirectional LID <-> PN resolver and LID-aware group admin helpers so bot code does not have to manually cross-reference `@lid`, `@s.whatsapp.net`, `:device`, and `@hosted` variants.

## Client LID <-> PN Resolution

`WaClient` automatically learns LID <-> PN mappings from incoming message alt attributes (`participantAlt`, `remoteJidAlt`), group metadata queries, contact/device-list stores, and `usync` responses.

```ts
// Resolve full pair { input, lidJid, pnJid, phoneNumber, source, status, cachedFrom?, error? }
const info = await client.resolveJid('100000000000001@lid')
if (info.status === 'server_error') {
    console.error('Server lookup failed:', info.error)
} else if (info.status === 'not_found') {
    console.log('Mapping not known yet')
} else {
    console.log(info.phoneNumber, info.pnJid, info.source, info.cachedFrom)
}

// One-liners
const pnJid = await client.resolvePn('100000000000001@lid')
const phone = await client.resolvePhoneNumber('100000000000001@lid', { groupJid })
const lidJid = await client.resolveLid('6281234567890')

// Batch resolution (shares a single group metadata fetch when groupJid is passed)
const batch = await client.resolveJids(mentionedJids, { groupJid })
```

Pass `{ fetchFromServer: false }` to restrict PN -> LID resolution to local caches/stores without sending a `usync` query, or `{ throwOnServerError: true }` to throw instead of returning `status: 'server_error'`. The in-memory cache is bounded by `maxCacheEntries` (default `10_000`) and preserves `cachedFrom` provenance.

## Group Admin Helpers (`client.group`)

Every helper accepts either a `groupJid` string (queries group metadata) or an already-fetched `WaGroupMetadata` object (zero extra network calls), and matches targets across `@lid`, `@s.whatsapp.net`, `:device`, raw phone numbers, or an incoming `WaIncomingMessageEvent`.

```ts
client.on('message', async (event) => {
    if (!event.key.isGroup) return
    const groupJid = event.key.remoteJid

    // Check sender & bot admin in one metadata call
    const status = await client.group.getAdminStatus(groupJid, event)
    if (!status.isAdmin) {
        await client.message.send(groupJid, 'Admins only.')
        return
    }
    if (!status.isBotAdmin) {
        await client.message.send(groupJid, 'Make the bot an admin first.')
        return
    }

    // Reuse status.metadata with zero extra network calls
    const admins = await client.group.getAdmins(status.metadata)
    const target = await client.group.findParticipant(status.metadata, '6281234567890')
    console.log(admins.length, target?.isAdmin)
})
```

Individual helpers are also available directly:

- `client.group.isAdmin(groupJidOrMetadata, target)`
- `client.group.isSuperAdmin(groupJidOrMetadata, target)`
- `client.group.isBotAdmin(groupJidOrMetadata)`
- `client.group.getAdmins(groupJidOrMetadata)`
- `client.group.findParticipant(groupJidOrMetadata, target)`
- `client.group.getAdminStatus(groupJidOrMetadata, target?)`

## Pure Synchronous Helpers

For stateless parsing without a `WaClient`:

```ts
import {
    areSameUserJids,
    extractPhoneNumber,
    findGroupParticipant,
    getGroupAdmins,
    getGroupAdminStatus,
    isGroupAdmin,
    isGroupBotAdmin,
    isGroupSuperAdmin,
    normalizeUserJidInput,
    resolveLidPnFromGroupMetadata,
    resolveLidPnFromMessageKey
} from 'zanliex-zapo'

extractPhoneNumber('6281234567890:12@s.whatsapp.net') // '6281234567890'
extractPhoneNumber('100000000000001@lid') // null (never confuses LID for a phone number)
```
