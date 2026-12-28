import type {
    BaileysAuthState,
    BaileysContact,
    BaileysEventEmitter,
    WAMessage
} from '@baileys/types'
import { createSingleFileStore, type WaSingleFileStoreOptions } from '@store/sqlite'
import { fetchLatestWaWebVersion } from '@transport/wa-version-fetcher'

export interface UseSqliteAuthStateResult {
    readonly state: BaileysAuthState
    readonly saveCreds: () => Promise<void>
    readonly close: () => Promise<void>
}

export function useSqliteAuthState(
    pathOrOptions: string | WaSingleFileStoreOptions = '.auth/session.sqlite',
    sessionId = 'default'
): UseSqliteAuthStateResult {
    const resolvedOptions: WaSingleFileStoreOptions =
        typeof pathOrOptions === 'string'
            ? { path: pathOrOptions, driver: 'auto' }
            : { driver: 'auto', ...pathOrOptions }
    const store = createSingleFileStore(resolvedOptions)
    const state: BaileysAuthState = {
        store,
        sessionId,
        creds: { registered: false },
        keys: {
            get: () => ({}),
            set: () => undefined
        },
        close: () => store.destroy()
    }
    return {
        state,
        // WaClient persists credentials automatically on every state change.
        saveCreds: () => Promise.resolve(),
        close: () => store.destroy()
    }
}

export const useSingleFileAuthState = useSqliteAuthState

export async function fetchLatestBaileysVersion(): Promise<{
    readonly version: readonly [number, number, number]
    readonly isLatest: boolean
}> {
    const latest = await fetchLatestWaWebVersion()
    return { version: latest.parts, isLatest: true }
}

export function makeCacheableSignalKeyStore<T>(keys: T): T {
    return keys
}

export interface BaileysInMemoryStoreOptions {
    readonly maxMessagesPerChat?: number
}

export interface BaileysInMemoryStore {
    readonly messages: Map<string, Map<string, WAMessage>>
    readonly contacts: Record<string, BaileysContact>
    bind(ev: BaileysEventEmitter): () => void
    loadMessage(jid: string, id: string): Promise<WAMessage | undefined>
}

export function makeInMemoryStore(options: BaileysInMemoryStoreOptions = {}): BaileysInMemoryStore {
    const maxPerChat = Math.max(1, options.maxMessagesPerChat ?? 250)
    const messages = new Map<string, Map<string, WAMessage>>()
    const contacts: Record<string, BaileysContact> = {}

    const remember = (msg: WAMessage): void => {
        const jid = msg.key.remoteJid
        const id = msg.key.id
        if (!jid || !id) return
        let chatMap = messages.get(jid)
        if (!chatMap) {
            chatMap = new Map<string, WAMessage>()
            messages.set(jid, chatMap)
        }
        chatMap.set(id, msg)
        if (chatMap.size > maxPerChat) {
            const oldestKey = chatMap.keys().next().value
            if (oldestKey !== undefined) {
                chatMap.delete(oldestKey)
            }
        }
        if (msg.pushName) {
            const authorJid = msg.key.participant ?? jid
            contacts[authorJid] = {
                ...contacts[authorJid],
                id: authorJid,
                notify: msg.pushName
            }
        }
    }

    return {
        messages,
        contacts,
        bind(ev) {
            const onUpsert = (payload: { readonly messages: WAMessage[] }): void => {
                for (let i = 0; i < payload.messages.length; i += 1) {
                    remember(payload.messages[i])
                }
            }
            ev.on('messages.upsert', onUpsert)
            return () => {
                ev.off('messages.upsert', onUpsert)
            }
        },
        loadMessage(jid, id) {
            return Promise.resolve(messages.get(jid)?.get(id))
        }
    }
}
