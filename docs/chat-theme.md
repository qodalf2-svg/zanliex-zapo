# Chat Theme & Custom Wallpaper

`zanliex-zapo` wraps WhatsApp's `ProtocolMessage.Type.CHAT_THEME_SETTING` proto so you can apply bubble color schemes, solid-color wallpapers, stock/animated wallpapers, or uploaded custom image wallpapers with one call.

## Set a Chat Theme or Wallpaper

```ts
// Solid color wallpaper + color scheme
await client.message.setChatTheme(chatJid, {
    colorSchemeId: 'ocean_blue',
    wallpaper: {
        type: 'solid',
        light: '#E0F2FE',
        dark: '#0F172A',
        doodle: true,
        doodleLight: '#38BDF8',
        doodleDark: '#1E293B'
    }
})

// Upload a local image as a custom wallpaper
await client.message.setChatTheme(chatJid, {
    colorSchemeId: 'violet',
    wallpaper: {
        type: 'custom',
        media: './wallpapers/night.jpg',
        mimetype: 'image/jpeg',
        dimLevel: 35
    }
})

// Reset theme and wallpaper back to WhatsApp defaults
await client.message.clearChatTheme(chatJid)
```

## Wallpaper Variants

| `type`     | Fields                                                                         |
| :--------- | :----------------------------------------------------------------------------- |
| `default`  | `doodle?: boolean`                                                             |
| `solid`    | `light`, `dark?`, `doodle?`, `doodleLight?`, `doodleDark?` (hex or 32-bit int) |
| `stock`    | `stockImageId`, `dimLevel?` (`0..100`)                                         |
| `animated` | `animatedWallpaperId`, `dimLevel?` (`0..100`)                                  |
| `custom`   | `media` + `mimetype?` (auto-uploaded) or pre-uploaded `directPath`/`mediaKey`  |

## Parsing Incoming Theme Changes

```ts
import { extractChatThemeSetting } from 'zanliex-zapo'

client.on('protocol_message', (event) => {
    const theme = extractChatThemeSetting(event)
    if (!theme) return
    console.log('chat theme updated:', theme)
})
```
