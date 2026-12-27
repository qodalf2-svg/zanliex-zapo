import assert from 'node:assert/strict'
import { createPrivateKey, createPublicKey, diffieHellman, randomBytes } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex')
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex')

function parseArgs(argv) {
    let addonPath = ''
    let bundlePath = ''
    let expectWarning = false

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i]
        if (arg === '--addon' && argv[i + 1]) {
            addonPath = argv[i + 1]
            i += 1
        } else if (arg === '--bundle-fallback' && argv[i + 1]) {
            bundlePath = argv[i + 1]
            i += 1
        } else if (arg === '--expect-warning') {
            expectWarning = true
        }
    }

    return { addonPath, bundlePath, expectWarning }
}

function makeX25519KeyPair() {
    const priv = randomBytes(32)
    const privateKey = createPrivateKey({
        key: Buffer.concat([X25519_PKCS8_PREFIX, priv]),
        format: 'der',
        type: 'pkcs8'
    })
    const pub = Buffer.from(privateKey.export({ format: 'jwk' }).x, 'base64url')
    const publicKey = createPublicKey({
        key: Buffer.concat([X25519_SPKI_PREFIX, pub]),
        format: 'der',
        type: 'spki'
    })
    return { priv, pub, privateKey, publicKey }
}

function smokeNativeAddon(addonPath) {
    const require = createRequire(import.meta.url)
    const mod = require(path.resolve(addonPath))

    assert.equal(typeof mod.x25519ScalarMult, 'function', 'missing x25519ScalarMult')
    assert.equal(typeof mod.xeddsaSign, 'function', 'missing xeddsaSign')
    assert.equal(typeof mod.xeddsaVerify, 'function', 'missing xeddsaVerify')

    const alice = makeX25519KeyPair()
    const bob = makeX25519KeyPair()

    const expectedShared = diffieHellman({
        privateKey: alice.privateKey,
        publicKey: bob.publicKey
    })
    const sharedAB = Buffer.from(mod.x25519ScalarMult(alice.priv, bob.pub))
    const sharedBA = Buffer.from(mod.x25519ScalarMult(bob.priv, alice.pub))

    assert.deepEqual(sharedAB, expectedShared, 'x25519 Alice->Bob mismatch')
    assert.deepEqual(sharedBA, expectedShared, 'x25519 Bob->Alice mismatch')

    const message = Buffer.from('zanliex-zapo native smoke payload')
    const signature = Buffer.from(mod.xeddsaSign(alice.priv, message))
    assert.equal(signature.byteLength, 64, 'unexpected xeddsa signature length')
    assert.equal(mod.xeddsaVerify(alice.pub, message, signature), true, 'xeddsa verify failed')

    const tampered = Buffer.from(signature)
    tampered[0] ^= 0xff
    assert.equal(
        mod.xeddsaVerify(alice.pub, message, tampered),
        false,
        'tampered signature must fail'
    )

    console.log(
        `[smoke] native addon OK (${process.platform}-${process.arch}): ${path.basename(addonPath)}`
    )
}

async function smokeSingleFileStore(zapo, dir) {
    const authDir = path.join(dir, '.auth')
    const options = { path: path.join(authDir, 'session.sqlite') }
    const sessionId = 'fallback-smoke'
    const address = { user: '42', server: 's.whatsapp.net', device: 1 }
    const store = zapo.createSingleFileStore(options)
    let credentials
    const rootKey = randomBytes(32)
    try {
        const client = new zapo.WaClient({ store, sessionId }, zapo.createNoopLogger())
        credentials = await client.auth.loadOrCreateCredentials()
        const session = store.session(sessionId)
        await session.session.setSession(address, {
            local: { regId: 1, pubKey: randomBytes(33) },
            remote: { regId: 2, pubKey: randomBytes(33) },
            rootKey,
            sendChain: {
                ratchetKey: { pubKey: randomBytes(33), privKey: randomBytes(32) },
                nextMsgIndex: 3,
                chainKey: randomBytes(32)
            },
            recvChains: [],
            initialExchangeInfo: null,
            prevSendChainHighestIndex: 0,
            aliceBaseKey: null,
            prevSessions: []
        })
        assert.deepEqual(await readdir(authDir), ['session.sqlite'])
    } finally {
        await store.destroy()
    }

    const reopened = zapo.createSingleFileStore(options)
    try {
        const restored = reopened.session(sessionId)
        const auth = await restored.auth.load()
        assert.ok(auth)
        assert.deepEqual(Buffer.from(auth.advSecretKey), Buffer.from(credentials.advSecretKey))
        const record = await restored.session.getSession(address)
        assert.ok(record)
        assert.deepEqual(Buffer.from(record.rootKey), rootKey)
        assert.equal(record.sendChain.nextMsgIndex, 3)
        const other = reopened.session('other')
        assert.equal(await other.auth.load(), null)
        assert.equal(await other.session.getSession(address), null)
    } finally {
        await reopened.destroy()
    }
    console.log('[smoke] single-file SQLite auth and Signal session restored')
}

async function smokeBundleFallback(bundlePath, expectWarning) {
    const warnings = []
    const onWarning = (warning) => {
        warnings.push(warning)
    }
    process.on('warning', onWarning)

    const dir = await mkdtemp(path.join(tmpdir(), 'zapo-bundle-fallback-'))
    try {
        const zapo = await import(pathToFileURL(path.resolve(bundlePath)).href)
        const backend = zapo.getNativeCryptoBackendKind()
        assert.equal(backend, 'js', `expected js fallback, got ${backend}`)
        assert.equal(zapo.resolveNativeCryptoBackend(), null, 'expected null native module')
        await new Promise((resolve) => setImmediate(resolve))

        const loadWarnings = warnings.filter((w) => w?.code === 'ZAPO_NATIVE_LOAD_FAILED')
        if (expectWarning) {
            assert.ok(
                loadWarnings.length >= 1,
                'expected ZAPO_NATIVE_LOAD_FAILED warning for incompatible ZAPO_NATIVE_PATH'
            )
        } else {
            assert.equal(
                loadWarnings.length,
                0,
                `unexpected native warnings: ${loadWarnings.map((w) => w.message).join('; ')}`
            )
        }

        const sample = Buffer.from('zanliex-zapo js fallback media payload')
        const mediaKey = randomBytes(32)
        const encrypted = await zapo.WaMediaCrypto.encryptBytes('sticker', mediaKey, sample)
        const decrypted = await zapo.WaMediaCrypto.decryptBytes(
            'sticker',
            mediaKey,
            encrypted.ciphertextHmac,
            encrypted.fileSha256,
            encrypted.fileEncSha256
        )
        assert.deepEqual(Buffer.from(decrypted.plaintext), sample, 'media crypto roundtrip failed')

        await smokeSingleFileStore(zapo, dir)

        const mode = expectWarning ? 'incompatible-binary-fallback' : 'no-native-fallback'
        console.log(`[smoke] bundle JS fallback OK (${process.platform}-${process.arch}, ${mode})`)
    } finally {
        process.off('warning', onWarning)
        await rm(dir, { recursive: true, force: true })
    }
}

const { addonPath, bundlePath, expectWarning } = parseArgs(process.argv.slice(2))
if (!addonPath && !bundlePath) {
    console.error(
        'Usage: node scripts/smoke-native-addon.mjs --addon <file.node> | --bundle-fallback <zapo.mjs> [--expect-warning]'
    )
    process.exit(1)
}
if (addonPath) {
    smokeNativeAddon(addonPath)
}
if (bundlePath) {
    await smokeBundleFallback(bundlePath, expectWarning)
}
