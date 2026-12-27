import assert from 'node:assert/strict'
import test from 'node:test'

import {
    buildChatThemeMessage,
    buildChatThemeSetting,
    buildClearChatThemeMessage,
    extractChatThemeSetting,
    formatArgbColor,
    isUploadableCustomWallpaper,
    parseArgbColor
} from '@message/kinds/chat-theme'
import { proto } from '@proto'

test('parseArgbColor and formatArgbColor handle 3, 6, 8 digit hex and uint32 values', () => {
    assert.equal(parseArgbColor('#abc'), 0xffaabbcc)
    assert.equal(parseArgbColor('1e293b'), 0xff1e293b)
    assert.equal(parseArgbColor('#801e293b'), 0x801e293b)
    assert.equal(parseArgbColor(0xff00ff88), 0xff00ff88)
    assert.equal(formatArgbColor(0x801e293b), '#801E293B')
    assert.equal(formatArgbColor(0x00000001), '#00000001')

    assert.throws(() => parseArgbColor('#12345'), /invalid ARGB hex color/)
    assert.throws(() => parseArgbColor(-1), /32-bit range/)
    assert.throws(() => formatArgbColor(0x1_0000_0000), /32-bit range/)
})

test('buildChatThemeMessage encodes solid color wallpaper and round-trips through proto', () => {
    const msg = buildChatThemeMessage({
        colorSchemeId: 'ocean_blue',
        settingTimestampMs: 1700000000000,
        wallpaper: {
            type: 'solid',
            light: '#e0f2fe',
            dark: '#0f172a',
            doodle: true,
            doodleLight: '#38bdf8',
            doodleDark: '#1e293b'
        }
    })

    const encoded = proto.Message.encode(msg).finish()
    const decoded = proto.Message.decode(encoded)
    const parsed = extractChatThemeSetting(decoded)

    assert.ok(parsed)
    assert.equal(parsed.clearTheme, false)
    assert.equal(parsed.colorSchemeId, 'ocean_blue')
    assert.equal(parsed.settingTimestampMs, 1700000000000)
    assert.deepEqual(parsed.wallpaper, {
        type: 'solid',
        lightArgb: 0xffe0f2fe,
        darkArgb: 0xff0f172a,
        lightHex: '#FFE0F2FE',
        darkHex: '#FF0F172A',
        doodle: true,
        doodleLightArgb: 0xff38bdf8,
        doodleDarkArgb: 0xff1e293b,
        doodleLightHex: '#FF38BDF8',
        doodleDarkHex: '#FF1E293B'
    })
})

test('buildChatThemeMessage supports default, stock, animated, custom, and clearTheme', () => {
    const defMsg = buildChatThemeMessage({
        wallpaper: { type: 'default', doodle: false },
        settingTimestampMs: 100
    })
    assert.deepEqual(extractChatThemeSetting(defMsg)?.wallpaper, {
        type: 'default',
        doodle: false
    })

    const stockMsg = buildChatThemeMessage({
        wallpaper: { type: 'stock', stockImageId: 'forest_01', dimLevel: 35 },
        settingTimestampMs: 200
    })
    assert.deepEqual(extractChatThemeSetting(stockMsg)?.wallpaper, {
        type: 'stock',
        stockImageId: 'forest_01',
        dimLevel: 35
    })

    const animMsg = buildChatThemeMessage({
        wallpaper: { type: 'animated', animatedWallpaperId: 'aurora_v2', dimLevel: 20 },
        settingTimestampMs: 300
    })
    assert.deepEqual(extractChatThemeSetting(animMsg)?.wallpaper, {
        type: 'animated',
        animatedWallpaperId: 'aurora_v2',
        dimLevel: 20
    })

    const key = new Uint8Array([1, 2, 3, 4])
    const encSha = new Uint8Array([5, 6, 7, 8])
    const sha = new Uint8Array([9, 10, 11, 12])
    const customMsg = buildChatThemeMessage({
        colorSchemeId: 'violet',
        wallpaper: {
            type: 'custom',
            directPath: '/v/t62.7118-24/sample',
            mediaKey: key,
            fileEncSha256: encSha,
            fileSha256: sha,
            dimLevel: 40
        },
        settingTimestampMs: 400
    })
    const parsedCustom = extractChatThemeSetting({ message: customMsg })
    assert.equal(parsedCustom?.colorSchemeId, 'violet')
    assert.equal(parsedCustom?.wallpaper?.type, 'custom')
    if (parsedCustom?.wallpaper?.type === 'custom') {
        assert.equal(parsedCustom.wallpaper.directPath, '/v/t62.7118-24/sample')
        assert.deepEqual(parsedCustom.wallpaper.mediaKey, key)
        assert.equal(parsedCustom.wallpaper.dimLevel, 40)
    }

    const clearMsg = buildClearChatThemeMessage(500)
    const parsedClear = extractChatThemeSetting(clearMsg)
    assert.deepEqual(parsedClear, {
        clearTheme: true,
        settingTimestampMs: 500
    })
})

test('buildChatThemeSetting validates invalid inputs and uploadable custom wallpapers', () => {
    assert.throws(
        () => buildChatThemeSetting({}),
        /requires colorSchemeId, wallpaper, or clearTheme/
    )
    assert.throws(
        () =>
            buildChatThemeSetting({
                wallpaper: { type: 'stock', stockImageId: '   ' }
            }),
        /stockImageId/
    )
    assert.throws(
        () =>
            buildChatThemeSetting({
                wallpaper: { type: 'stock', stockImageId: 's1', dimLevel: 150 }
            }),
        /dimLevel/
    )
    assert.equal(
        isUploadableCustomWallpaper({
            type: 'custom',
            media: new Uint8Array([1, 2, 3])
        }),
        true
    )
    assert.equal(
        isUploadableCustomWallpaper({
            type: 'custom',
            directPath: '/p',
            mediaKey: new Uint8Array([1]),
            fileEncSha256: new Uint8Array([2]),
            fileSha256: new Uint8Array([3])
        }),
        false
    )
    assert.equal(
        extractChatThemeSetting({
            protocolMessage: {
                type: proto.Message.ProtocolMessage.Type.REVOKE
            }
        }),
        null
    )
})
