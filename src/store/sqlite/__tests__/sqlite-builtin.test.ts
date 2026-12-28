import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createStore } from '@store/createStore'
import { openSqliteConnection } from '@store/sqlite/connection'
import { createSingleFileStore } from '@store/sqlite/createSingleFileStore'
import { createSqliteStore } from '@store/sqlite/createSqliteStore'

async function hasAnySqliteDriver(): Promise<boolean> {
    try {
        const connection = await openSqliteConnection({
            path: ':memory:',
            sessionId: 'driver-probe',
            driver: 'auto'
        })
        connection.close()
        return true
    } catch {
        return false
    }
}

test('built-in createSqliteStore persists credentials and contacts', async (t) => {
    if (!(await hasAnySqliteDriver())) {
        t.skip('no SQLite driver available on this runtime')
        return
    }
    const dir = await mkdtemp(join(tmpdir(), 'zapo-core-sqlite-'))
    const path = join(dir, 'state.sqlite')
    const store = createStore({
        backends: {
            sqlite: createSqliteStore({ path })
        },
        providers: {
            auth: 'sqlite',
            signal: 'sqlite',
            preKey: 'sqlite',
            session: 'sqlite',
            identity: 'sqlite',
            senderKey: 'sqlite',
            appState: 'sqlite',
            privacyToken: 'sqlite',
            messages: 'none',
            threads: 'none',
            contacts: 'sqlite'
        }
    })

    try {
        const session = store.session('core-test')
        await session.contacts.upsert({
            jid: '6281234567890@s.whatsapp.net',
            displayName: 'Zanliex',
            lastUpdatedMs: 1234
        })
        const saved = await session.contacts.getByJid('6281234567890@s.whatsapp.net')
        assert.equal(saved?.displayName, 'Zanliex')
        assert.equal(saved?.lastUpdatedMs, 1234)
    } finally {
        await store.destroy()
        await rm(dir, { recursive: true, force: true })
    }
})

test('built-in createSingleFileStore validates paths and supports driver override', async (t) => {
    assert.throws(() => createSingleFileStore(''), /database file path/)
    assert.throws(() => createSingleFileStore(':memory:'), /database file path/)

    if (!(await hasAnySqliteDriver())) {
        t.skip('no SQLite driver available on this runtime')
        return
    }

    const dir = await mkdtemp(join(tmpdir(), 'zapo-core-single-file-'))
    const path = join(dir, '.auth', 'session.sqlite')
    const store = createSingleFileStore({ path, mailbox: true, driver: 'auto' })

    try {
        const session = store.session('default')
        await session.contacts.upsert({
            jid: '6289876543210@s.whatsapp.net',
            lastUpdatedMs: 5678
        })
        const saved = await session.contacts.getByJid('6289876543210@s.whatsapp.net')
        assert.equal(saved?.lastUpdatedMs, 5678)
    } finally {
        await store.destroy()
        await rm(dir, { recursive: true, force: true })
    }
})

test('built-in openSqliteConnection opens an in-memory database', async (t) => {
    if (!(await hasAnySqliteDriver())) {
        t.skip('no SQLite driver available on this runtime')
        return
    }
    const connection = await openSqliteConnection({
        path: ':memory:',
        sessionId: 'mem-probe',
        driver: 'auto'
    })
    try {
        const row = connection.get<{ readonly ok: number }>('SELECT 1 AS ok')
        assert.equal(row?.ok, 1)
    } finally {
        connection.close()
    }
})
