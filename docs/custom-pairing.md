# Custom Pairing Code (8 Characters)

`zanliex-zapo` supports requesting custom 8-character WhatsApp link-code pairing tokens (e.g. `ZANXZAPO`, `AKIRABOT`, `BOT00001`) directly from `client.requestPairingCode(...)` or `client.auth.requestPairingCode(...)`.

## Quick Usage

```ts
import { formatPairingCode, WaClient } from 'zanliex-zapo'

const client = new WaClient({ store, sessionId: 'default' })

client.once('auth_pairing_required', async () => {
    const code = await client.requestPairingCode('6281234567890', 'ZANXZAPO')
    console.log('Enter this code on WhatsApp:', formatPairingCode(code)) // ZANX-ZAPO
})

await client.connect()
```

## Full Options

```ts
const code = await client.requestPairingCode('0812-3456-7890', {
    customCode: 'zanx-zapo',
    defaultCountryCode: '62',
    shouldShowPushNotification: true,
    strictCrockford: false
})
```

| Option                       | Default        | Description                                                                                   |
| :--------------------------- | :------------- | :-------------------------------------------------------------------------------------------- |
| `customCode`                 | random 8 chars | 8-character alphanumeric code (`A-Z`, `0-9`); spaces, `-`, and `_` are stripped automatically |
| `shouldShowPushNotification` | `true`         | Show the pairing push notification on the primary phone                                       |
| `defaultCountryCode`         | `undefined`    | Rewrite a leading `0` in local numbers (e.g. `'62'` turns `0812...` into `62812...`)          |
| `strictCrockford`            | `false`        | When `true`, restrict characters to Crockford Base32 (disallows `0`, `I`, `O`, `U`)           |

The legacy 3-argument signature `requestPairingCode(phone, shouldShowPushNotification, customCode)` remains fully supported.

## Utility Helpers

```ts
import {
    formatPairingCode,
    generateCustomPairingCode,
    isValidCustomPairingCode,
    normalizeCustomPairingCode,
    normalizePairingPhoneNumber
} from 'zanliex-zapo'

normalizeCustomPairingCode('zanx-zapo') // 'ZANXZAPO'
formatPairingCode('ZANXZAPO') // 'ZANX-ZAPO'
isValidCustomPairingCode('ZANXZAPO') // true
isValidCustomPairingCode('ZANXZAPO', { strictCrockford: true }) // false (contains O)
await generateCustomPairingCode('ZANX') // e.g. 'ZANX7K2M'
normalizePairingPhoneNumber('0812-3456-7890', '62') // '6281234567890'
```
