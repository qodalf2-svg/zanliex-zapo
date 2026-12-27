export * from '@auth/types'
export { WaAuthClient } from '@auth/WaAuthClient'
export {
    CROCKFORD_PAIRING_ALPHABET,
    formatPairingCode,
    generateCustomPairingCode,
    isValidCustomPairingCode,
    normalizeCustomPairingCode,
    PAIRING_CODE_LENGTH,
    type WaCustomPairingCodeOptions
} from '@auth/pairing/pairing-code-crypto'
export {
    normalizePairingPhoneNumber,
    type WaRequestPairingCodeOptions
} from '@auth/pairing/WaPairingFlow'
