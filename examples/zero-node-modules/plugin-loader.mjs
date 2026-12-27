import { existsSync, watch as fsWatch } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

function isPluginFile(fileName) {
    if (!fileName || fileName.startsWith('.') || fileName.startsWith('_')) {
        return false
    }
    return fileName.endsWith('.mjs') || fileName.endsWith('.js')
}

function normalizeCommands(plugin) {
    const raw = []
    if (Array.isArray(plugin.command)) {
        raw.push(...plugin.command)
    } else if (typeof plugin.command === 'string') {
        raw.push(plugin.command)
    }
    if (Array.isArray(plugin.aliases)) {
        raw.push(...plugin.aliases)
    } else if (typeof plugin.aliases === 'string') {
        raw.push(plugin.aliases)
    }
    return [...new Set(raw.map((c) => String(c).trim().toLowerCase()).filter(Boolean))]
}

export function createPluginManager(options) {
    const dir = path.resolve(options.dir)
    const logger = options.logger
    const debounceMs = Math.max(20, Number(options.debounceMs ?? 150))
    const entries = new Map()
    const timers = new Map()
    let seq = 0
    let watcher = null
    let closed = false

    const importFresh = async (fullPath) => {
        const info = await stat(fullPath)
        seq += 1
        const url = `${pathToFileURL(fullPath).href}?v=${Math.trunc(info.mtimeMs)}-${seq}`
        const mod = await import(url)
        const plugin = mod.default ?? mod
        if (!plugin || typeof plugin.run !== 'function') {
            return null
        }
        return {
            file: path.basename(fullPath),
            path: fullPath,
            name: String(plugin.name ?? path.basename(fullPath, path.extname(fullPath))),
            commands: normalizeCommands(plugin),
            plugin,
            loadedAt: Date.now()
        }
    }

    const reloadFile = async (fileName) => {
        const base = path.basename(String(fileName ?? ''))
        if (!isPluginFile(base)) {
            return { status: 'ignored', file: base }
        }
        const fullPath = path.join(dir, base)
        if (!existsSync(fullPath)) {
            const existed = entries.delete(base)
            if (existed) {
                logger?.info?.('plugin unloaded', { file: base })
                options.onUnload?.(base)
            }
            return { status: existed ? 'unloaded' : 'missing', file: base }
        }
        try {
            const loaded = await importFresh(fullPath)
            if (!loaded) {
                entries.delete(base)
                return { status: 'skipped', file: base }
            }
            const action = entries.has(base) ? 'reloaded' : 'loaded'
            entries.set(base, loaded)
            logger?.info?.(`plugin ${action}`, {
                file: base,
                commands: loaded.commands.join(',')
            })
            options.onReload?.(loaded, action)
            return { status: action, file: base, entry: loaded }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            logger?.error?.('plugin reload failed (keeping previous version if loaded)', {
                file: base,
                message
            })
            options.onError?.(base, error)
            return { status: 'error', file: base, error }
        }
    }

    const loadAll = async () => {
        if (!existsSync(dir)) {
            entries.clear()
            return { loaded: 0, failed: 0, plugins: [] }
        }
        const files = (await readdir(dir)).filter(isPluginFile).sort()
        const present = new Set(files)
        for (const existing of [...entries.keys()]) {
            if (!present.has(existing)) {
                entries.delete(existing)
            }
        }
        let loaded = 0
        let failed = 0
        for (const file of files) {
            const res = await reloadFile(file)
            if (res.status === 'loaded' || res.status === 'reloaded') {
                loaded += 1
            } else if (res.status === 'error') {
                failed += 1
            }
        }
        return { loaded, failed, plugins: list() }
    }

    const list = () =>
        [...entries.values()]
            .sort((a, b) => a.file.localeCompare(b.file))
            .map((item) => item.plugin)

    const findByCommand = (command) => {
        const key = String(command ?? '')
            .trim()
            .toLowerCase()
        if (!key) {
            return null
        }
        for (const item of entries.values()) {
            if (item.commands.includes(key)) {
                return item.plugin
            }
        }
        return null
    }

    const scheduleReload = (fileName) => {
        if (closed || !isPluginFile(fileName)) {
            return
        }
        const prev = timers.get(fileName)
        if (prev) {
            clearTimeout(prev)
        }
        const timer = setTimeout(() => {
            timers.delete(fileName)
            if (!closed) {
                void reloadFile(fileName)
            }
        }, debounceMs)
        timer.unref?.()
        timers.set(fileName, timer)
    }

    const watch = () => {
        if (closed || watcher || !existsSync(dir)) {
            return Boolean(watcher)
        }
        try {
            watcher = fsWatch(dir, (_eventType, filename) => {
                if (typeof filename === 'string' && filename.length > 0) {
                    scheduleReload(path.basename(filename))
                }
            })
            watcher.on('error', (error) => {
                logger?.warn?.('plugin watcher error', {
                    message: error instanceof Error ? error.message : String(error)
                })
            })
            watcher.unref?.()
            return true
        } catch (error) {
            logger?.warn?.('plugin hot-reload watch unavailable', {
                message: error instanceof Error ? error.message : String(error)
            })
            return false
        }
    }

    const close = () => {
        closed = true
        for (const timer of timers.values()) {
            clearTimeout(timer)
        }
        timers.clear()
        if (watcher) {
            try {
                watcher.close()
            } catch {}
            watcher = null
        }
    }

    return {
        dir,
        loadAll,
        reloadFile,
        list,
        findByCommand,
        watch,
        close,
        size: () => entries.size
    }
}
