# Album, Fluent MessageBuilder & Interactive Response Helpers

High-level message helpers built directly on `zanliex-zapo`'s native protocol pipeline — zero external telemetry, zero `AIRich` / `biz_bot` flags, and automatic `<biz>` stanza attachment via `WaMessageDispatchCoordinator`.

## Multi-Media Album (`client.message.sendAlbum`)

```ts
const album = await client.message.sendAlbum(jid, [
    { type: 'image', media: photo1Bytes, mimetype: 'image/jpeg', caption: 'Photo 1' },
    { type: 'video', media: videoBytes, mimetype: 'video/mp4', caption: 'Clip 2' }
])

console.log(album.parent.id, album.expectedImageCount, album.expectedVideoCount)
```

## Fluent `MessageBuilder` & Classic Lists

```ts
import { MessageBuilder } from 'zanliex-zapo'

const msg = new MessageBuilder()
    .title('Zanliex Menu')
    .body('Pilih aksi di bawah:')
    .footer('zanliex-zapo')
    .quickReply('ping', 'Ping')
    .url('Docs', 'https://github.com/qodalf2-svg/zanliex-zapo')
    .call('Support', '+6281234567890')
    .copy('Copy Code', 'ZANX-2026')
    .sendLocation('Share Location')

await client.message.sendBuilt(jid, msg)

await client.message.sendList(jid, {
    title: 'Daftar Paket',
    body: 'Pilih paket:',
    buttonText: 'Lihat Paket',
    footer: 'zanliex-zapo',
    sections: [
        {
            title: 'Utama',
            rows: [
                { id: 'pkg_basic', title: 'Basic', description: 'Hemat' },
                { id: 'pkg_pro', title: 'Pro', description: 'Lengkap' }
            ]
        }
    ]
})
```

## Parse Incoming Button / List Replies

```ts
import { extractButtonId, extractInteractiveResponse } from 'zanliex-zapo'

client.on('message', (event) => {
    const id = extractButtonId(event)
    if (id) {
        console.log('Clicked:', id)
    }

    const detail = extractInteractiveResponse(event)
    if (detail?.kind === 'native_flow') {
        console.log(detail.name, detail.params)
    }
})
```
