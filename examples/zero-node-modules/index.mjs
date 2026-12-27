import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function configureNativeRustAddon() {
    if (process.env.ZAPO_NATIVE_PATH) {
        return
    }
    const candidates = [
        path.join(__dirname, 'lib', 'zapo-native.node'),
        path.resolve(__dirname, '..', '..', 'dist', 'bundle', 'zapo-native.node')
    ]
    for (const candidate of candidates) {
        if (existsSync(candidate)) {
            process.env.ZAPO_NATIVE_PATH = candidate
            return
        }
    }
}

async function startRustMediaCore() {
    const binPath = path.join(__dirname, 'lib', 'media-core')
    if (!existsSync(binPath)) {
        return null
    }
    const port = Number(process.env.MEDIA_CORE_PORT ?? '18791')
    const url = `http://127.0.0.1:${port}`
    const child = spawn(binPath, [], {
        env: {
            ...process.env,
            MEDIA_CORE_PORT: String(port)
        },
        stdio: 'ignore'
    })
    child.unref()

    let ready = false
    for (let i = 0; i < 15; i += 1) {
        try {
            const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(400) })
            if (res.ok) {
                ready = true
                break
            }
        } catch {
            await new Promise((r) => setTimeout(r, 100))
        }
    }

    if (!ready) {
        try {
            child.kill('SIGTERM')
        } catch {}
        return null
    }

    const postJson = async (endpoint, payload) => {
        const res = await fetch(`${url}${endpoint}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        })
        if (!res.ok) {
            throw new Error(`media-core ${endpoint} failed (${res.status})`)
        }
        return res.json()
    }

    return {
        url,
        health: () => fetch(`${url}/health`).then((r) => r.json()),
        fetchMedia: (payload) => postJson('/fetch', payload),
        thumb: (payload) => postJson('/thumb', payload),
        stop: () => {
            try {
                child.kill('SIGTERM')
            } catch {}
        }
    }
}

async function loadZapoBundle() {
    const candidates = [
        path.join(__dirname, 'lib', 'zapo.mjs'),
        path.resolve(__dirname, '..', '..', 'dist', 'bundle', 'zapo.mjs')
    ]
    for (const candidate of candidates) {
        if (existsSync(candidate)) {
            return import(pathToFileURL(candidate).href)
        }
    }
    throw new Error(
        'Missing lib/zapo.mjs. Build it once with `npm run build:bundle -- --copy-starter` and copy lib/zapo.mjs here.'
    )
}

async function loadPlugins(pluginsDir) {
    const plugins = []
    if (!existsSync(pluginsDir)) {
        return plugins
    }
    const entries = await readdir(pluginsDir)
    for (const entry of entries.sort()) {
        if (!entry.endsWith('.mjs') && !entry.endsWith('.js')) {
            continue
        }
        const mod = await import(pathToFileURL(path.join(pluginsDir, entry)).href)
        const plugin = mod.default ?? mod
        if (plugin && typeof plugin.run === 'function') {
            plugins.push(plugin)
        }
    }
    return plugins
}

function createZeroDepsStore(zapo, authPath) {
    const sqlite = zapo.createSqliteStore({
        path: authPath,
        driver: 'auto',
        pragmas: {
            cache_size: -2000,
            mmap_size: 0
        }
    })
    return zapo.createStore({
        backends: { sqlite },
        providers: {
            auth: 'sqlite',
            signal: 'sqlite',
            preKey: 'sqlite',
            session: 'sqlite',
            identity: 'sqlite',
            senderKey: 'sqlite',
            appState: 'sqlite',
            privacyToken: 'sqlite',
            messages: 'sqlite',
            threads: 'sqlite',
            contacts: 'sqlite'
        }
    })
}

async function main() {
    configureNativeRustAddon()
    const zapo = await loadZapoBundle()
    const cryptoBackend =
        typeof zapo.getNativeCryptoBackendKind === 'function'
            ? zapo.getNativeCryptoBackendKind()
            : 'js'
    const mediaCore = await startRustMediaCore()

    const authPath = path.resolve(__dirname, '.auth', 'session.sqlite')
    await mkdir(path.dirname(authPath), { recursive: true })

    const prefixes = (process.env.BOT_PREFIXES ?? '.,!,/')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    const plugins = await loadPlugins(path.join(__dirname, 'plugins'))

    const logger = new zapo.ConsoleLogger(process.env.LOG_LEVEL ?? 'info')
    const store = createZeroDepsStore(zapo, authPath)
    const client = new zapo.WaClient(
        {
            store,
            sessionId: process.env.SESSION_ID ?? 'default',
            deviceBrowser: 'Chrome',
            deviceOsDisplayName: 'Linux',
            history: {
                enabled: process.env.HISTORY_SYNC === '1'
            }
        },
        logger
    )

    let pairingRequested = false
    const pairPhone = process.env.PAIR_PHONE?.replace(/\D/g, '')
    const pairCustomCode = process.env.PAIR_CODE?.trim() || undefined

    client.on('connection', (event) => {
        logger.info('connection', { status: event.status })
    })

    client.on('auth_qr', ({ qr }) => {
        if (pairPhone) {
            return
        }
        console.log(`\n[QR] Scan payload:\n${qr}\n`)
    })

    client.on('auth_pairing_required', () => {
        if (!pairPhone || pairingRequested) {
            return
        }
        pairingRequested = true
        void client.auth
            .requestPairingCode(pairPhone, true, pairCustomCode)
            .then((code) => {
                console.log(`\n[PAIRING CODE] ${code}\n`)
            })
            .catch((error) => {
                pairingRequested = false
                logger.error('pairing code request failed', { message: String(error) })
            })
    })

    client.on('auth_paired', ({ credentials }) => {
        logger.info('paired', { meJid: credentials.meJid ?? 'unknown' })
    })

    client.on('message', async (event) => {
        const m = client.message.serialize(event, { prefixes })
        if (!m.command || m.fromMe) {
            return
        }

        const plugin = plugins.find((item) => {
            const cmds = Array.isArray(item.command) ? item.command : [item.command]
            return cmds.includes(m.command)
        })
        if (!plugin) {
            return
        }

        try {
            await plugin.run({
                client,
                cryptoBackend,
                event,
                m,
                mediaCore,
                plugins,
                prefixes,
                zapo
            })
        } catch (error) {
            logger.error('plugin failed', {
                plugin: plugin.name ?? m.command,
                message: error instanceof Error ? error.message : String(error)
            })
            await m.reply('Terjadi error saat menjalankan command.').catch(() => undefined)
        }
    })

    const shutdown = async () => {
        mediaCore?.stop()
        await client.disconnect().catch(() => undefined)
        process.exit(0)
    }
    process.on('SIGINT', () => void shutdown())
    process.on('SIGTERM', () => void shutdown())

    console.log(
        `[bot] loaded ${plugins.length} plugin(s) | 0 node_modules | crypto: ${cryptoBackend} | media-core: ${mediaCore ? 'active' : 'off'}`
    )
    await client.connect()
}

await main()
