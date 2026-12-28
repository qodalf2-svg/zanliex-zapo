# Modular Socket API (`zanliex-zapo/socket`)

`zanliex-zapo/socket` provides a clean, strictly typed, modular high-level socket facade over `WaClient` with zero spaghetti code and full access to native `zanliex-zapo` features (`sock.client`, built-in SQLite persistence, interactive/carousel/album builders, view-once helpers, and low-memory profiles).

## Quick Start

```ts
import makeWASocket, {
    DisconnectReason,
    downloadContentFromMessage,
    getContentType,
    useSqliteAuthState
} from 'zanliex-zapo/socket'

const { state, saveCreds } = useSqliteAuthState('.auth/session.sqlite')
const sock = makeWASocket({ auth: state })

sock.ev.on('creds.update', saveCreds)

sock.ev.on('connection.update', ({ connection, qr, lastDisconnect }) => {
    if (qr) console.log('Scan QR:', qr)
    if (connection === 'open') console.log('Connected as', sock.user?.id)
    if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode
        if (code !== DisconnectReason.loggedOut) {
            void sock.connect()
        }
    }
})

sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const msg of messages) {
        if (!msg.message || msg.key.fromMe) continue
        const jid = msg.key.remoteJid!
        const contentType = getContentType(msg.message)
        if (contentType === 'conversation' && msg.message.conversation === 'ping') {
            await sock.sendMessage(jid, { text: 'pong' }, { quoted: msg })
        }
    }
})
```

## Wrap an Existing `WaClient`

If you want to configure `WaClient` directly (for example with `createLowMemoryProfile`, `inboundGuard`, or custom store routing) and still expose the high-level `WaSocket` facade to plugins:

```ts
import { ConsoleLogger, createSingleFileStore, WaClient } from 'zanliex-zapo'
import { createSocket } from 'zanliex-zapo/socket'

const client = new WaClient(
    { store: createSingleFileStore('.auth/session.sqlite'), sessionId: 'default' },
    new ConsoleLogger('info')
)

const sock = createSocket(client)
await sock.connect()
```

## Supported Surface

- **Socket & lifecycle**: `makeWASocket` (with optional `companionProfile: 'web' | 'android' | 'smb_android'`), `createSocket`, `sock.ev.on/off/once/process`, `sock.user`, `sock.ws.readyState`, `sock.connect`, `sock.logout`, `sock.end`, `sock.requestPairingCode(phone, customCode?)`, `sock.readViewOnce`, `sock.downloadMediaMessage`, `sock.downloadContentFromMessage`, `sock.updateMediaMessage`, `sock.client` (underlying `WaClient`).
- **Messaging**: `sock.sendMessage` (text, mentions, quoted, edit, image, video, ptv, gif, audio/ptt, document, sticker + EXIF, reaction, delete/revoke, pin/unpin, keep/unkeep, poll, location, contacts, forward, buttons, interactiveButtons, list sections, album, carousel, newsletter routing), `sock.relayMessage`, `sock.readMessages`, `sock.sendReceipt`.
- **Groups**: `groupMetadata`, `groupFetchAllParticipating`, `groupParticipantsUpdate`, `groupUpdateSubject`, `groupUpdateDescription`, `groupSettingUpdate`, `groupCreate`, `groupLeave`, `groupInviteCode`, `groupRevokeInvite`, `groupAcceptInvite`, `groupGetInviteInfo`, `groupToggleEphemeral`.
- **Profile, presence, privacy, & newsletter**: `sendPresenceUpdate`, `presenceSubscribe`, `profilePictureUrl`, `updateProfilePicture`, `removeProfilePicture`, `fetchStatus`, `updateProfileStatus`, `updateProfileName`, `onWhatsApp`, `updateBlockStatus`, `fetchBlocklist`, `newsletterMetadata`, `newsletterFollow`, `newsletterUnfollow`, `newsletterMute`, `newsletterUnmute`, `newsletterReactMessage`, `newsletterCreate`, `newsletterSubscribers`, `newsletterAdminCount`.
- **Utilities**: `BufferJSON`, `extractViewOnce`, `useSqliteAuthState` / `useSingleFileAuthState`, `fetchLatestWaVersion`, `makeInMemoryStore`, `makeCacheableSignalKeyStore`, `DisconnectReason`, `Browsers`, `proto`, `S_WHATSAPP_NET`, `jidNormalizedUser`, `jidDecode`, `jidEncode`, `areJidsSameUser`, `isJidGroup`, `isJidUser`, `isLidUser`, `isJidBroadcast`, `isJidStatusBroadcast`, `isJidNewsletter`, `getContentType`, `normalizeMessageContent`, `extractMessageContent`, `downloadContentFromMessage`, `downloadMediaMessage`, `generateMessageID`, `generateMessageIDV2`, `generateWAMessageFromContent`, `prepareWAMessageMedia`, `getBinaryNodeChild*`.

## Session Storage Notes

- **Single-file SQLite**: `useSqliteAuthState` stores credentials and Signal keys in one SQLite file (zero extra dependencies on Node `>=22.13` and Bun).
- **Direct access to `WaClient`**: Access native `zanliex-zapo` coordinators anytime via `sock.client` (or helper shorthands `sock.sendAlbum`, `sock.sendCarousel`, `sock.sendInteractive`, `sock.sendList`, `sock.sendHidetag`).
