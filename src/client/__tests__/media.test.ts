import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { Agent as HttpAgent } from 'node:http'
import { Agent as HttpsAgent } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import test from 'node:test'

import { downloadMediaMessage, downloadMediaMessageToFile } from '@client/media'
import type { WaIncomingMessageEvent } from '@client/types'
import { WaMediaCrypto } from '@media/crypto/WaMediaCrypto'
import { WaMediaTransferClient } from '@media/transfer/WaMediaTransferClient'

const key = new Uint8Array([1, 2, 3])

function fakeTransfer(
    onRequest: (req: Record<string, unknown>) => void,
    plaintext: Readable
): WaMediaTransferClient {
    return {
        downloadAndDecryptStream: (req: Record<string, unknown>) => {
            onRequest(req)
            return Promise.resolve({ plaintext, metadata: Promise.resolve({}) })
        }
    } as unknown as WaMediaTransferClient
}

test('downloadMediaMessage throws when the message has no downloadable media', async () => {
    await assert.rejects(
        () => downloadMediaMessage({ conversation: 'hi' }),
        /no downloadable media/
    )
})

test('downloadMediaMessage forwards the resolved payload to the transfer client', async () => {
    let captured: Record<string, unknown> | undefined
    const plaintext = Readable.from([new Uint8Array([9])])
    const transfer = fakeTransfer((req) => {
        captured = req
    }, plaintext)

    const result = await downloadMediaMessage(
        {
            imageMessage: {
                directPath: '/img',
                mediaKey: key,
                fileSha256: new Uint8Array([4]),
                fileEncSha256: new Uint8Array([5])
            }
        },
        { transfer, timeoutMs: 1234 }
    )

    assert.equal(result, plaintext)
    assert.equal(captured?.directPath, '/img')
    assert.equal(captured?.mediaType, 'image')
    assert.equal(captured?.mediaKey, key)
    assert.equal(captured?.timeoutMs, 1234)
    assert.equal(captured?.agent, undefined)
})

test('downloadMediaMessage forwards an http(s).Agent proxy as the request agent', async () => {
    for (const agent of [new HttpAgent(), new HttpsAgent()]) {
        let captured: Record<string, unknown> | undefined
        const transfer = fakeTransfer((req) => {
            captured = req
        }, Readable.from([]))

        await downloadMediaMessage(
            { imageMessage: { directPath: '/i', mediaKey: key } },
            { transfer, proxy: agent }
        )

        assert.equal(captured?.agent, agent)
    }
})

test('downloadMediaMessage ignores an undici-style dispatcher proxy', async () => {
    let captured: Record<string, unknown> | undefined
    const transfer = fakeTransfer((req) => {
        captured = req
    }, Readable.from([]))

    await downloadMediaMessage(
        { imageMessage: { directPath: '/i', mediaKey: key } },
        { transfer, proxy: { dispatch: () => undefined } }
    )

    assert.equal(captured?.agent, undefined)
})

test('downloadMediaMessage unwraps an incoming message event', async () => {
    let captured: Record<string, unknown> | undefined
    const plaintext = Readable.from([new Uint8Array([1])])
    const transfer = fakeTransfer((req) => {
        captured = req
    }, plaintext)

    const event = {
        rawNode: { tag: 'message', attrs: {} },
        message: { audioMessage: { directPath: '/a', mediaKey: key, ptt: true } }
    } as unknown as WaIncomingMessageEvent

    await downloadMediaMessage(event, { transfer })

    assert.equal(captured?.mediaType, 'ptt')
    assert.equal(captured?.directPath, '/a')
})

function fakePlaintextTransfer(
    onRequest: (req: Record<string, unknown>) => void,
    body: Readable,
    status = 200
): WaMediaTransferClient {
    return {
        downloadStream: (req: Record<string, unknown>) => {
            onRequest(req)
            return Promise.resolve({
                url: 'https://mmg.whatsapp.net/v/abc',
                status,
                ok: status >= 200 && status < 300,
                headers: {},
                body
            })
        }
    } as unknown as WaMediaTransferClient
}

async function readStream(stream: Readable): Promise<Uint8Array> {
    const chunks: Uint8Array[] = []
    for await (const chunk of stream) {
        chunks.push(chunk as Uint8Array)
    }
    const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        out.set(chunk, offset)
        offset += chunk.byteLength
    }
    return out
}

test('downloadMediaMessage falls back to plaintext channel media and verifies sha256', async () => {
    const { createHash } = await import('node:crypto')
    const bytes = new TextEncoder().encode('channel-video-bytes')
    const fileSha256 = new Uint8Array(createHash('sha256').update(bytes).digest())
    let captured: Record<string, unknown> | undefined
    const transfer = fakePlaintextTransfer(
        (req) => {
            captured = req
        },
        Readable.from([bytes])
    )

    const stream = await downloadMediaMessage(
        {
            videoMessage: {
                url: 'https://mmg.whatsapp.net/v/abc',
                directPath: '/v/abc',
                fileSha256,
                mimetype: 'video/mp4'
            }
        },
        { transfer }
    )

    assert.deepEqual(await readStream(stream), bytes)
    assert.equal(captured?.directPath, '/v/abc')
    assert.equal(captured?.url, undefined, 'url may point to the encrypted original')
})

test('downloadMediaMessage uses the url of plaintext media only without a directPath', async () => {
    let captured: Record<string, unknown> | undefined
    const transfer = fakePlaintextTransfer(
        (req) => {
            captured = req
        },
        Readable.from([new Uint8Array([1])])
    )
    await readStream(
        await downloadMediaMessage(
            { stickerMessage: { url: 'https://mmg.whatsapp.net/o1/v/abc' } },
            { transfer }
        )
    )

    assert.equal(captured?.url, 'https://mmg.whatsapp.net/o1/v/abc')
    assert.equal(captured?.directPath, undefined)
})

test('downloadMediaMessage ties a plaintext stream to its response both ways', async () => {
    const message = { imageMessage: { directPath: '/i/abc', fileSha256: new Uint8Array(32) } }
    const failing = new PassThrough()
    failing.write(new Uint8Array(10))
    const failed = await downloadMediaMessage(message, {
        transfer: fakePlaintextTransfer(() => undefined, failing)
    })
    setImmediate(() => failing.destroy(new Error('connection lost')))
    await assert.rejects(() => readStream(failed), /connection lost/)

    const open = new PassThrough()
    open.write(new Uint8Array(10))
    const dropped = await downloadMediaMessage(message, {
        transfer: fakePlaintextTransfer(() => undefined, open)
    })
    const closed = once(open, 'close').catch(() => undefined)
    dropped.on('error', () => undefined)
    dropped.destroy()
    await closed
    assert.equal(open.destroyed, true)
})

test('downloadMediaMessage rejects plaintext media whose sha256 does not match', async () => {
    const transfer = fakePlaintextTransfer(
        () => undefined,
        Readable.from([new TextEncoder().encode('tampered')])
    )
    const stream = await downloadMediaMessage(
        {
            imageMessage: {
                directPath: '/i/abc',
                fileSha256: new Uint8Array(32)
            }
        },
        { transfer }
    )
    await assert.rejects(() => readStream(stream), /sha256 mismatch/)
})

test('downloadMediaMessage enforces maxBytes on plaintext media', async () => {
    const transfer = fakePlaintextTransfer(
        () => undefined,
        Readable.from([new Uint8Array(10), new Uint8Array(10)])
    )
    const stream = await downloadMediaMessage(
        { imageMessage: { directPath: '/i/abc' } },
        { transfer, maxBytes: 15 }
    )
    await assert.rejects(() => readStream(stream), /maxBytes/)
})

test('downloadMediaMessage surfaces a non-2xx plaintext download', async () => {
    const transfer = fakePlaintextTransfer(() => undefined, Readable.from([]), 404)
    await assert.rejects(
        () => downloadMediaMessage({ imageMessage: { directPath: '/i/gone' } }, { transfer }),
        /status 404/
    )
})

test('maxBytes rejects oversized messages and invalid limits before any transfer', async () => {
    const transfer = Object.assign(
        fakeTransfer(() => assert.fail('encrypted request'), Readable.from([])),
        fakePlaintextTransfer(() => assert.fail('plaintext request'), Readable.from([]))
    )
    for (const mediaKey of [key, undefined]) {
        const message = { documentMessage: { directPath: '/d', fileLength: 80_000_000, mediaKey } }
        await assert.rejects(
            downloadMediaMessage(message, { transfer, maxBytes: 10_000_000 }),
            /fileLength.*maxBytes/
        )
        for (const maxBytes of [-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
            await assert.rejects(downloadMediaMessage(message, { transfer, maxBytes }), /maxBytes/)
        }
    }
})

test('maxBytes closes the encrypted response when the declared size is too small', async () => {
    const mediaKey = new Uint8Array(32)
    const encrypted = await WaMediaCrypto.encryptBytes('video', mediaKey, new Uint8Array(128))
    const body = new PassThrough()
    const transfer = Object.assign(
        new WaMediaTransferClient(),
        fakePlaintextTransfer(() => undefined, body)
    )
    const stream = await downloadMediaMessage(
        { videoMessage: { directPath: '/v', mediaKey, fileLength: 4 } },
        { transfer, maxBytes: 4 }
    )
    const closed = once(body, 'close')
    body.write(encrypted.ciphertextHmac)
    await assert.rejects(readStream(stream), /maxBytes/)
    await closed
    assert.equal(body.destroyed, true)
})

test('downloadMediaMessageToFile replaces the destination only after verification', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'zapo-download-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const file = join(dir, 'photo')
    await writeFile(file, 'original')
    const message = { imageMessage: { directPath: '/img', mediaKey: key } }
    const data = [new Uint8Array([1, 2]), new Uint8Array([3, 4])]
    await assert.rejects(
        downloadMediaMessageToFile(message, file, {
            transfer: fakeTransfer(() => undefined, Readable.from(data)),
            maxBytes: 3
        }),
        /maxBytes/
    )
    assert.equal(await readFile(file, 'utf8'), 'original')
    await assert.rejects(
        downloadMediaMessageToFile(
            { imageMessage: { directPath: '/img', fileSha256: new Uint8Array(32) } },
            file,
            { transfer: fakePlaintextTransfer(() => undefined, Readable.from(data)) }
        ),
        /sha256 mismatch/
    )
    assert.equal(await readFile(file, 'utf8'), 'original')
    await downloadMediaMessageToFile(message, file, {
        transfer: fakeTransfer(() => undefined, Readable.from(data)),
        maxBytes: 4
    })
    assert.deepEqual([...(await readFile(file))], [1, 2, 3, 4])
    assert.deepEqual(await readdir(dir), ['photo'])
})

test('aborting a file download closes the stream and removes the partial file', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'zapo-abort-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const controller = new AbortController()
    const body = new PassThrough()
    const reading = once(body, 'resume')
    const saving = downloadMediaMessageToFile(
        { audioMessage: { directPath: '/a' } },
        join(dir, 'voice'),
        { signal: controller.signal, transfer: fakePlaintextTransfer(() => undefined, body) }
    )
    body.write(new Uint8Array([1]))
    await reading
    controller.abort()
    await assert.rejects(saving, { name: 'AbortError' })
    assert.equal(body.destroyed, true)
    assert.deepEqual(await readdir(dir), [])
})
