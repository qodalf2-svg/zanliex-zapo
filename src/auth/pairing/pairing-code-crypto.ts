import {
    aesCtrDecrypt,
    aesCtrEncrypt,
    aesGcmEncrypt,
    hkdf,
    pbkdf2Sha256,
    randomBytesAsync
} from '@crypto'
import type { SignalKeyPair } from '@crypto/curves/types'
import { X25519 } from '@crypto/curves/X25519'
import { WA_PAIRING_KDF_INFO } from '@protocol/constants'
import { concatBytes, TEXT_ENCODER } from '@util/bytes'

export const CROCKFORD_PAIRING_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTVWXYZ'
export const PAIRING_CODE_LENGTH = 8
export const PBKDF2_ITERATIONS = 2 << 16
const PAIRING_AES_KEY_BYTES = 32
const ALPHANUMERIC_PAIRING_CODE_RE = /^[A-Z0-9]{8}$/
const ALPHANUMERIC_PREFIX_RE = /^[A-Z0-9]*$/

export interface WaCustomPairingCodeOptions {
    readonly strictCrockford?: boolean
}

export function encodeBytesToCrockford(bytes: Uint8Array): string {
    let bitCount = 0
    let value = 0
    let out = ''
    for (let i = 0; i < bytes.length; i += 1) {
        value = (value << 8) | bytes[i]
        bitCount += 8
        while (bitCount >= 5) {
            out += CROCKFORD_PAIRING_ALPHABET[(value >>> (bitCount - 5)) & 31]
            bitCount -= 5
        }
    }
    if (bitCount > 0) {
        out += CROCKFORD_PAIRING_ALPHABET[(value << (5 - bitCount)) & 31]
    }
    return out
}

export function normalizeCustomPairingCode(
    input: string,
    options: WaCustomPairingCodeOptions = {}
): string {
    const stripped = input
        .trim()
        .toUpperCase()
        .replace(/[\s_-]+/g, '')
    if (stripped.length !== PAIRING_CODE_LENGTH) {
        throw new Error(
            `custom pairing code must be ${PAIRING_CODE_LENGTH} characters, got ${stripped.length}`
        )
    }
    if (!ALPHANUMERIC_PAIRING_CODE_RE.test(stripped)) {
        throw new Error('custom pairing code must contain only ASCII letters and digits (A-Z, 0-9)')
    }
    if (options.strictCrockford) {
        for (let i = 0; i < stripped.length; i += 1) {
            if (CROCKFORD_PAIRING_ALPHABET.indexOf(stripped[i]) < 0) {
                throw new Error(
                    `custom pairing code contains invalid Crockford character "${stripped[i]}" (allowed: ${CROCKFORD_PAIRING_ALPHABET})`
                )
            }
        }
    }
    return stripped
}

export function isValidCustomPairingCode(
    input: string,
    options?: WaCustomPairingCodeOptions
): boolean {
    try {
        normalizeCustomPairingCode(input, options)
        return true
    } catch {
        return false
    }
}

export function formatPairingCode(code: string): string {
    const clean = code
        .trim()
        .toUpperCase()
        .replace(/[\s_-]+/g, '')
    if (!clean) {
        return ''
    }
    return clean.match(/.{1,4}/g)!.join('-')
}

export async function generateCustomPairingCode(prefix = ''): Promise<string> {
    const cleanPrefix = prefix
        .trim()
        .toUpperCase()
        .replace(/[\s_-]+/g, '')
    if (cleanPrefix.length > PAIRING_CODE_LENGTH) {
        throw new Error(
            `custom pairing code prefix must be at most ${PAIRING_CODE_LENGTH} characters, got ${cleanPrefix.length}`
        )
    }
    if (!ALPHANUMERIC_PREFIX_RE.test(cleanPrefix)) {
        throw new Error(
            'custom pairing code prefix must contain only ASCII letters and digits (A-Z, 0-9)'
        )
    }
    const remaining = PAIRING_CODE_LENGTH - cleanPrefix.length
    if (remaining === 0) {
        return cleanPrefix
    }
    const random = await randomBytesAsync(remaining)
    let suffix = ''
    for (let i = 0; i < remaining; i += 1) {
        suffix += CROCKFORD_PAIRING_ALPHABET[random[i] & 31]
    }
    return `${cleanPrefix}${suffix}`
}

export async function createCompanionHello(
    options: {
        readonly customCode?: string
        readonly strictCrockford?: boolean
    } = {}
): Promise<{
    readonly pairingCode: string
    readonly companionEphemeralKeyPair: SignalKeyPair
    readonly wrappedCompanionEphemeralPub: Uint8Array
}> {
    const normalizedCustomCode =
        options.customCode !== undefined
            ? normalizeCustomPairingCode(options.customCode, {
                  strictCrockford: options.strictCrockford
              })
            : null
    const [companionEphemeralKeyPair, salt, counter, codeBytes] = await Promise.all([
        X25519.generateKeyPair(),
        randomBytesAsync(32),
        randomBytesAsync(16),
        normalizedCustomCode !== null ? Promise.resolve(null) : randomBytesAsync(5)
    ])
    const pairingCode = normalizedCustomCode ?? encodeBytesToCrockford(codeBytes!)
    const cipherKey = await pbkdf2Sha256(
        TEXT_ENCODER.encode(pairingCode),
        salt,
        PBKDF2_ITERATIONS,
        PAIRING_AES_KEY_BYTES
    )
    const encrypted = aesCtrEncrypt(cipherKey, counter, companionEphemeralKeyPair.pubKey)

    return {
        pairingCode,
        companionEphemeralKeyPair,
        wrappedCompanionEphemeralPub: concatBytes([salt, counter, encrypted])
    }
}

export async function completeCompanionFinish(args: {
    readonly pairingCode: string
    readonly wrappedPrimaryEphemeralPub: Uint8Array
    readonly primaryIdentityPub: Uint8Array
    readonly companionEphemeralPrivKey: Uint8Array
    readonly registrationIdentityKeyPair: SignalKeyPair
}): Promise<{
    readonly wrappedKeyBundle: Uint8Array
    readonly companionIdentityPublic: Uint8Array
    readonly advSecret: Uint8Array
}> {
    if (args.wrappedPrimaryEphemeralPub.length <= 48) {
        throw new Error('invalid wrapped primary payload')
    }
    const pairingCipherKey = await pbkdf2Sha256(
        TEXT_ENCODER.encode(args.pairingCode),
        args.wrappedPrimaryEphemeralPub.subarray(0, 32),
        PBKDF2_ITERATIONS,
        PAIRING_AES_KEY_BYTES
    )
    const primaryEphemeralPub = aesCtrDecrypt(
        pairingCipherKey,
        args.wrappedPrimaryEphemeralPub.subarray(32, 48),
        args.wrappedPrimaryEphemeralPub.subarray(48)
    )
    if (primaryEphemeralPub.length === 0) {
        throw new Error('empty primary ephemeral public key')
    }

    const [sharedEphemeral, sharedIdentity, bundleSalt, bundleSecret, bundleIv] = await Promise.all(
        [
            X25519.scalarMult(args.companionEphemeralPrivKey, primaryEphemeralPub),
            X25519.scalarMult(args.registrationIdentityKeyPair.privKey, args.primaryIdentityPub),
            randomBytesAsync(32),
            randomBytesAsync(32),
            randomBytesAsync(12)
        ]
    )

    const bundleEncryptionKey = hkdf(
        sharedEphemeral,
        bundleSalt,
        WA_PAIRING_KDF_INFO.LINK_CODE_BUNDLE,
        32
    )

    const plaintextBundle = concatBytes([
        args.registrationIdentityKeyPair.pubKey,
        args.primaryIdentityPub,
        bundleSecret
    ])
    const encryptedBundle = aesGcmEncrypt(bundleEncryptionKey, bundleIv, plaintextBundle)
    const wrappedKeyBundle = concatBytes([bundleSalt, bundleIv, encryptedBundle])
    const advMaterial = concatBytes([sharedEphemeral, sharedIdentity, bundleSecret])
    const advSecret = hkdf(advMaterial, null, WA_PAIRING_KDF_INFO.ADV_SECRET, 32)

    return {
        wrappedKeyBundle,
        companionIdentityPublic: args.registrationIdentityKeyPair.pubKey,
        advSecret
    }
}
