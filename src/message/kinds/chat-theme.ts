import type { Readable } from 'node:stream'

import { proto, type Proto } from '@proto'

export type WaArgbColorInput = number | string

export interface WaDefaultChatWallpaperInput {
    readonly type: 'default'
    readonly doodle?: boolean
}

export interface WaSolidColorChatWallpaperInput {
    readonly type: 'solid'
    readonly light: WaArgbColorInput
    readonly dark?: WaArgbColorInput
    readonly doodle?: boolean
    readonly doodleLight?: WaArgbColorInput
    readonly doodleDark?: WaArgbColorInput
}

export interface WaStockImageChatWallpaperInput {
    readonly type: 'stock'
    readonly stockImageId: string
    readonly dimLevel?: number
}

export interface WaAnimatedChatWallpaperInput {
    readonly type: 'animated'
    readonly animatedWallpaperId: string
    readonly dimLevel?: number
}

export interface WaUploadedCustomImageWallpaperInput {
    readonly type: 'custom'
    readonly directPath: string
    readonly mediaKey: Uint8Array
    readonly fileEncSha256: Uint8Array
    readonly fileSha256: Uint8Array
    readonly dimLevel?: number
}

export interface WaUploadableCustomImageWallpaperInput {
    readonly type: 'custom'
    readonly media: Uint8Array | string | Readable
    readonly mimetype?: string
    readonly dimLevel?: number
}

export type WaChatWallpaperBuildInput =
    | WaDefaultChatWallpaperInput
    | WaSolidColorChatWallpaperInput
    | WaStockImageChatWallpaperInput
    | WaAnimatedChatWallpaperInput
    | WaUploadedCustomImageWallpaperInput

export type WaChatWallpaperInput = WaChatWallpaperBuildInput | WaUploadableCustomImageWallpaperInput

export interface WaChatThemeBuildInput {
    readonly colorSchemeId?: string
    readonly wallpaper?: WaChatWallpaperBuildInput
    readonly clearTheme?: boolean
    readonly settingTimestampMs?: number
}

export interface WaChatThemeInput {
    readonly colorSchemeId?: string
    readonly wallpaper?: WaChatWallpaperInput
    readonly clearTheme?: boolean
    readonly settingTimestampMs?: number
}

export type WaParsedChatWallpaper =
    | {
          readonly type: 'default'
          readonly doodle?: boolean
      }
    | {
          readonly type: 'solid'
          readonly lightArgb?: number
          readonly darkArgb?: number
          readonly lightHex?: string
          readonly darkHex?: string
          readonly doodle?: boolean
          readonly doodleLightArgb?: number
          readonly doodleDarkArgb?: number
          readonly doodleLightHex?: string
          readonly doodleDarkHex?: string
      }
    | {
          readonly type: 'stock'
          readonly stockImageId: string
          readonly dimLevel?: number
      }
    | {
          readonly type: 'animated'
          readonly animatedWallpaperId: string
          readonly dimLevel?: number
      }
    | {
          readonly type: 'custom'
          readonly directPath: string
          readonly mediaKey?: Uint8Array
          readonly fileEncSha256?: Uint8Array
          readonly fileSha256?: Uint8Array
          readonly dimLevel?: number
      }

export interface WaParsedChatThemeSetting {
    readonly clearTheme: boolean
    readonly colorSchemeId?: string
    readonly settingTimestampMs?: number
    readonly wallpaper?: WaParsedChatWallpaper
}

export function parseArgbColor(input: WaArgbColorInput): number {
    if (typeof input === 'number') {
        if (!Number.isInteger(input) || input < 0 || input > 0xffffffff) {
            throw new Error(`ARGB color integer out of 32-bit range: ${String(input)}`)
        }
        return input >>> 0
    }
    if (typeof input !== 'string') {
        throw new Error('ARGB color must be a hex string or 32-bit integer')
    }
    const hex = input.trim().replace(/^#/, '')
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
        const r = hex[0] + hex[0]
        const g = hex[1] + hex[1]
        const b = hex[2] + hex[2]
        return Number.parseInt(`ff${r}${g}${b}`, 16) >>> 0
    }
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
        return Number.parseInt(`ff${hex}`, 16) >>> 0
    }
    if (/^[0-9a-fA-F]{8}$/.test(hex)) {
        return Number.parseInt(hex, 16) >>> 0
    }
    throw new Error(`invalid ARGB hex color: "${input}" (expected #RGB, #RRGGBB, or #AARRGGBB)`)
}

export function formatArgbColor(argb: number): string {
    if (!Number.isInteger(argb) || argb < 0 || argb > 0xffffffff) {
        throw new Error(`ARGB color integer out of 32-bit range: ${String(argb)}`)
    }
    return `#${(argb >>> 0).toString(16).padStart(8, '0').toUpperCase()}`
}

function validateDimLevel(dimLevel: number | undefined): number | undefined {
    if (dimLevel === undefined) {
        return undefined
    }
    if (!Number.isFinite(dimLevel) || dimLevel < 0 || dimLevel > 100) {
        throw new Error(`wallpaper dimLevel must be between 0 and 100, got ${String(dimLevel)}`)
    }
    return Math.round(dimLevel)
}

function requireNonEmpty(value: string, label: string): string {
    const trimmed = value.trim()
    if (!trimmed) {
        throw new Error(`${label} must be a non-empty string`)
    }
    return trimmed
}

function validateNonEmptyBytes(bytes: Uint8Array, label: string): Uint8Array {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
        throw new Error(`${label} must be a non-empty Uint8Array`)
    }
    return bytes
}

export function isUploadableCustomWallpaper(
    wallpaper: WaChatWallpaperInput | undefined
): wallpaper is WaUploadableCustomImageWallpaperInput {
    return (
        wallpaper !== undefined &&
        wallpaper.type === 'custom' &&
        'media' in wallpaper &&
        wallpaper.media !== undefined
    )
}

export function buildChatThemeSetting(
    input: WaChatThemeBuildInput
): Proto.Message.IChatThemeSetting {
    const timestampMs = input.settingTimestampMs ?? Date.now()
    if (!Number.isFinite(timestampMs) || timestampMs < 0) {
        throw new Error('settingTimestampMs must be a non-negative finite number')
    }

    if (input.clearTheme) {
        return {
            clearTheme: true,
            settingTimestampMs: Math.trunc(timestampMs)
        }
    }

    const colorSchemeId =
        input.colorSchemeId !== undefined
            ? requireNonEmpty(input.colorSchemeId, 'colorSchemeId')
            : undefined

    if (colorSchemeId === undefined && input.wallpaper === undefined) {
        throw new Error('chat theme requires colorSchemeId, wallpaper, or clearTheme: true')
    }

    const setting: Proto.Message.ChatThemeSetting.$Properties = {
        settingTimestampMs: Math.trunc(timestampMs),
        ...(colorSchemeId !== undefined ? { colorSchemeId } : {})
    }

    const wp = input.wallpaper
    if (!wp) {
        return setting
    }

    switch (wp.type) {
        case 'default':
            setting.defaultWallpaper = {
                ...(wp.doodle !== undefined ? { isDoodleEnabled: wp.doodle } : {})
            }
            break
        case 'solid': {
            const light = parseArgbColor(wp.light)
            const dark = wp.dark !== undefined ? parseArgbColor(wp.dark) : light
            setting.solidColor = {
                backgroundLightArgb: light,
                backgroundDarkArgb: dark,
                ...(wp.doodle !== undefined ? { isDoodleEnabled: wp.doodle } : {}),
                ...(wp.doodleLight !== undefined
                    ? { doodleLightArgb: parseArgbColor(wp.doodleLight) }
                    : {}),
                ...(wp.doodleDark !== undefined
                    ? { doodleDarkArgb: parseArgbColor(wp.doodleDark) }
                    : {})
            }
            break
        }
        case 'stock': {
            const dimLevel = validateDimLevel(wp.dimLevel)
            setting.stockImage = {
                stockImageId: requireNonEmpty(wp.stockImageId, 'stockImageId'),
                ...(dimLevel !== undefined ? { dimLevel } : {})
            }
            break
        }
        case 'animated': {
            const dimLevel = validateDimLevel(wp.dimLevel)
            setting.animatedWallpaper = {
                animatedWallpaperId: requireNonEmpty(wp.animatedWallpaperId, 'animatedWallpaperId'),
                ...(dimLevel !== undefined ? { dimLevel } : {})
            }
            break
        }
        case 'custom': {
            const dimLevel = validateDimLevel(wp.dimLevel)
            setting.customImage = {
                directPath: requireNonEmpty(wp.directPath, 'directPath'),
                mediaKey: validateNonEmptyBytes(wp.mediaKey, 'mediaKey'),
                fileEncSha256: validateNonEmptyBytes(wp.fileEncSha256, 'fileEncSha256'),
                fileSha256: validateNonEmptyBytes(wp.fileSha256, 'fileSha256'),
                ...(dimLevel !== undefined ? { dimLevel } : {})
            }
            break
        }
    }

    return setting
}

export function buildChatThemeMessage(input: WaChatThemeBuildInput): Proto.IMessage {
    return {
        protocolMessage: {
            type: proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING,
            chatThemeSetting: buildChatThemeSetting(input)
        }
    }
}

export function buildClearChatThemeMessage(settingTimestampMs?: number): Proto.IMessage {
    return buildChatThemeMessage({
        clearTheme: true,
        settingTimestampMs
    })
}

export function extractChatThemeSetting(
    input:
        | Proto.IMessage
        | Proto.Message.IProtocolMessage
        | {
              readonly message?: Proto.IMessage | null
              readonly protocolMessage?: Proto.Message.IProtocolMessage | null
          }
        | null
        | undefined
): WaParsedChatThemeSetting | null {
    if (!input) {
        return null
    }
    const protocol =
        'chatThemeSetting' in input
            ? (input as Proto.Message.IProtocolMessage)
            : 'protocolMessage' in input && input.protocolMessage
              ? input.protocolMessage
              : 'message' in input && input.message?.protocolMessage
                ? input.message.protocolMessage
                : null

    if (!protocol || !protocol.chatThemeSetting) {
        return null
    }
    if (
        protocol.type !== undefined &&
        protocol.type !== null &&
        protocol.type !== proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING
    ) {
        return null
    }

    const raw = protocol.chatThemeSetting
    let wallpaper: WaParsedChatWallpaper | undefined

    if (raw.defaultWallpaper) {
        wallpaper = {
            type: 'default',
            ...(raw.defaultWallpaper.isDoodleEnabled !== undefined &&
            raw.defaultWallpaper.isDoodleEnabled !== null
                ? { doodle: raw.defaultWallpaper.isDoodleEnabled }
                : {})
        }
    } else if (raw.solidColor) {
        const sc = raw.solidColor
        wallpaper = {
            type: 'solid',
            ...(typeof sc.backgroundLightArgb === 'number'
                ? {
                      lightArgb: sc.backgroundLightArgb >>> 0,
                      lightHex: formatArgbColor(sc.backgroundLightArgb >>> 0)
                  }
                : {}),
            ...(typeof sc.backgroundDarkArgb === 'number'
                ? {
                      darkArgb: sc.backgroundDarkArgb >>> 0,
                      darkHex: formatArgbColor(sc.backgroundDarkArgb >>> 0)
                  }
                : {}),
            ...(typeof sc.isDoodleEnabled === 'boolean' ? { doodle: sc.isDoodleEnabled } : {}),
            ...(typeof sc.doodleLightArgb === 'number'
                ? {
                      doodleLightArgb: sc.doodleLightArgb >>> 0,
                      doodleLightHex: formatArgbColor(sc.doodleLightArgb >>> 0)
                  }
                : {}),
            ...(typeof sc.doodleDarkArgb === 'number'
                ? {
                      doodleDarkArgb: sc.doodleDarkArgb >>> 0,
                      doodleDarkHex: formatArgbColor(sc.doodleDarkArgb >>> 0)
                  }
                : {})
        }
    } else if (raw.stockImage?.stockImageId) {
        wallpaper = {
            type: 'stock',
            stockImageId: raw.stockImage.stockImageId,
            ...(typeof raw.stockImage.dimLevel === 'number'
                ? { dimLevel: raw.stockImage.dimLevel }
                : {})
        }
    } else if (raw.animatedWallpaper?.animatedWallpaperId) {
        wallpaper = {
            type: 'animated',
            animatedWallpaperId: raw.animatedWallpaper.animatedWallpaperId,
            ...(typeof raw.animatedWallpaper.dimLevel === 'number'
                ? { dimLevel: raw.animatedWallpaper.dimLevel }
                : {})
        }
    } else if (raw.customImage?.directPath) {
        wallpaper = {
            type: 'custom',
            directPath: raw.customImage.directPath,
            ...(raw.customImage.mediaKey ? { mediaKey: raw.customImage.mediaKey } : {}),
            ...(raw.customImage.fileEncSha256
                ? { fileEncSha256: raw.customImage.fileEncSha256 }
                : {}),
            ...(raw.customImage.fileSha256 ? { fileSha256: raw.customImage.fileSha256 } : {}),
            ...(typeof raw.customImage.dimLevel === 'number'
                ? { dimLevel: raw.customImage.dimLevel }
                : {})
        }
    }

    return {
        clearTheme: Boolean(raw.clearTheme),
        ...(raw.colorSchemeId ? { colorSchemeId: raw.colorSchemeId } : {}),
        ...(raw.settingTimestampMs !== undefined && raw.settingTimestampMs !== null
            ? { settingTimestampMs: Number(raw.settingTimestampMs) }
            : {}),
        ...(wallpaper ? { wallpaper } : {})
    }
}
