import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { createStore } from '@store/createStore'
import type { WaStore } from '@store/types'
import { isBunRuntime } from '@util/index'

import { createSqliteStore } from './createSqliteStore'
import type { WaSqliteDriver } from './types'

export interface WaSingleFileStoreOptions {
    readonly path?: string
    readonly mailbox?: boolean
    readonly driver?: WaSqliteDriver
}

export function createSingleFileStore(options: string | WaSingleFileStoreOptions = {}): WaStore {
    const {
        path = '.auth/session.sqlite',
        mailbox = false,
        driver = isBunRuntime() ? 'bun' : 'node'
    } = typeof options === 'string' ? { path: options } : options
    if (typeof path !== 'string' || !path.trim() || path === ':memory:') {
        throw new Error('createSingleFileStore requires a database file path')
    }
    const filename = resolve(path)
    mkdirSync(dirname(filename), { recursive: true, mode: 0o700 })
    try {
        closeSync(openSync(filename, 'ax', 0o600))
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }

    const sqlite = createSqliteStore({
        path: filename,
        driver,
        pragmas: {
            journal_mode: 'DELETE',
            synchronous: 'FULL',
            cache_size: -2000,
            mmap_size: 0
        }
    })
    const archive = mailbox === true ? 'sqlite' : 'none'
    return createStore({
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
            messages: archive,
            threads: archive,
            contacts: archive
        }
    })
}
