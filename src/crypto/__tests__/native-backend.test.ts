import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

import { isBackendAbsence } from '@crypto/nativeBackend'

const execFileAsync = promisify(execFile)

function moduleNotFound(message: string): Error {
    return Object.assign(new Error(message), { code: 'MODULE_NOT_FOUND' })
}

test('package-level module-not-found is classified as absence for both backends', () => {
    const napiMissing = moduleNotFound("Cannot find module '@zapo-js/native'")
    assert.equal(isBackendAbsence('napi', napiMissing), true)

    const wasmMissing = moduleNotFound(
        "Cannot find module '@zapo-js/native/wasm/pkg/zapo_native_wasm.js'"
    )
    assert.equal(isBackendAbsence('wasm', wasmMissing), true)

    const esmVariant = Object.assign(
        new Error("Cannot find package '@zapo-js/native' imported from /app/index.mjs"),
        { code: 'ERR_MODULE_NOT_FOUND' }
    )
    assert.equal(isBackendAbsence('napi', esmVariant), true)
})

test('missing entry files resolve to absence, including windows path form', () => {
    const entryMissing = moduleNotFound(
        "Cannot find module 'C:\\app\\node_modules\\@zapo-js\\native\\binding.js'"
    )
    assert.equal(isBackendAbsence('napi', entryMissing), true)

    const glueMissing = moduleNotFound(
        "Cannot find module 'C:\\app\\node_modules\\@zapo-js\\native\\wasm\\pkg\\zapo_native_wasm.js'"
    )
    assert.equal(isBackendAbsence('wasm', glueMissing), true)
})

test('napi loader without a platform binary is absence, not breakage', () => {
    const loaderMiss = new Error(
        'Cannot find native binding. npm has a bug related to optional dependencies'
    )
    assert.equal(isBackendAbsence('napi', loaderMiss), true)
})

test('esm builds without require stay silent, other reference errors do not', () => {
    assert.equal(isBackendAbsence('napi', new ReferenceError('require is not defined')), true)
    assert.equal(isBackendAbsence('wasm', new ReferenceError('require is not defined')), true)
    assert.equal(isBackendAbsence('wasm', new ReferenceError('foo is not defined')), false)
})

test('present-but-broken backends are never classified as absence', () => {
    const wasmBinaryMissing = moduleNotFound(
        "Cannot find module 'C:\\app\\node_modules\\@zapo-js\\native\\wasm\\pkg\\zapo_native_wasm_bg.wasm'"
    )
    assert.equal(isBackendAbsence('wasm', wasmBinaryMissing), false)

    const wasmBinaryMissingPosix = moduleNotFound(
        "Cannot find module '/app/node_modules/@zapo-js/native/wasm/pkg/zapo_native_wasm_bg.wasm'"
    )
    assert.equal(isBackendAbsence('wasm', wasmBinaryMissingPosix), false)

    const corruptWasm = new Error(
        'WebAssembly.Module(): expected magic word 00 61 73 6d, found 01 02 03 04 @+0'
    )
    assert.equal(isBackendAbsence('wasm', corruptWasm), false)

    const abiMismatch = moduleNotFound("Cannot find module 'some-internal-dependency'")
    assert.equal(isBackendAbsence('napi', abiMismatch), false)

    assert.equal(isBackendAbsence('napi', new Error('dlopen failed: invalid ELF header')), false)
    assert.equal(isBackendAbsence('napi', null), false)
    assert.equal(isBackendAbsence('napi', 'not an error'), false)
})

test('pure-JS fallback runs X25519 and XEdDSA when native backend is disabled', async () => {
    const script = `
        const assert = require('node:assert/strict')
        const {
            getNativeCryptoBackendKind,
            resolveNativeCryptoBackend
        } = require('./src/crypto/nativeBackend.ts')
        const { X25519 } = require('./src/crypto/curves/X25519.ts')
        const { xeddsaSign, xeddsaVerify } = require('./src/crypto/core/xeddsa.ts')

        ;(async () => {
            assert.equal(getNativeCryptoBackendKind(), 'js')
            assert.equal(resolveNativeCryptoBackend(), null)

            const alice = await X25519.generateKeyPair()
            const bob = await X25519.generateKeyPair()
            const sharedA = await X25519.scalarMult(alice.privKey, bob.pubKey)
            const sharedB = await X25519.scalarMult(bob.privKey, alice.pubKey)
            assert.deepEqual(Buffer.from(sharedA), Buffer.from(sharedB))

            const msg = Buffer.from('pure-js-fallback-check')
            const sig = await xeddsaSign(alice.privKey, msg)
            assert.equal(await xeddsaVerify(alice.pubKey, msg, sig), true)
        })().catch((err) => {
            console.error(err)
            process.exit(1)
        })
    `
    const { stderr } = await execFileAsync(process.execPath, ['--import', 'tsx', '-e', script], {
        cwd: process.cwd(),
        env: {
            ...process.env,
            ZAPO_NATIVE_BACKEND: 'js',
            ZAPO_NATIVE_PATH: ''
        }
    })
    assert.equal(stderr.includes('ZAPO_NATIVE_LOAD_FAILED'), false)
})

test('incompatible ZAPO_NATIVE_PATH warns without crashing crypto fallback', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zapo-bad-native-'))
    try {
        const badAddon = join(dir, 'incompatible-target.node')
        await writeFile(badAddon, 'not-a-valid-elf-binary')
        const script = `
            const assert = require('node:assert/strict')
            const warnings = []
            process.on('warning', (w) => warnings.push(w))

            const { resolveNativeCryptoBackend } = require('./src/crypto/nativeBackend.ts')
            const { X25519 } = require('./src/crypto/curves/X25519.ts')

            ;(async () => {
                resolveNativeCryptoBackend()
                await new Promise((resolve) => setImmediate(resolve))
                assert.ok(warnings.some((w) => w.code === 'ZAPO_NATIVE_LOAD_FAILED'))

                const a = await X25519.generateKeyPair()
                const b = await X25519.generateKeyPair()
                const s1 = await X25519.scalarMult(a.privKey, b.pubKey)
                const s2 = await X25519.scalarMult(b.privKey, a.pubKey)
                assert.deepEqual(Buffer.from(s1), Buffer.from(s2))
            })().catch((err) => {
                console.error(err)
                process.exit(1)
            })
        `
        await execFileAsync(process.execPath, ['--import', 'tsx', '-e', script], {
            cwd: process.cwd(),
            env: {
                ...process.env,
                ZAPO_NATIVE_BACKEND: 'auto',
                ZAPO_NATIVE_PATH: badAddon
            }
        })
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
})
