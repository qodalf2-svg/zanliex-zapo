import type { WaSerializedMessage } from '@client/coordinators/WaMessageCoordinator'
import {
    areSameUserJids,
    extractPhoneNumber,
    normalizeUserJidInput,
    type WaGroupAdminStatus,
    type WaResolvedLidPn,
    type WaResolveLidPnOptions,
    type WaUserJidTarget
} from '@client/messaging/lid-pn'
import type { WaIncomingMessageEvent } from '@client/types'
import type { WaSerializeMessageOptions } from '@message/kinds/serializer'

export type WaCommandCooldownScope = 'user' | 'chat' | 'chat_user'

export type WaCommandDeniedReason =
    | 'group_only'
    | 'private_only'
    | 'owner_only'
    | 'admin_only'
    | 'bot_admin_only'
    | 'cooldown'

export interface WaCommandRouterClientLike {
    on(event: 'message', listener: (event: WaIncomingMessageEvent) => void): unknown
    off(event: 'message', listener: (event: WaIncomingMessageEvent) => void): unknown
    readonly message: {
        readonly serialize: (
            event: WaIncomingMessageEvent,
            options?: WaSerializeMessageOptions
        ) => WaSerializedMessage
    }
    readonly group?: {
        readonly getAdminStatus: (
            groupJid: string,
            target?: WaUserJidTarget
        ) => Promise<WaGroupAdminStatus>
    }
    readonly resolveJid?: (
        target: WaUserJidTarget,
        options?: WaResolveLidPnOptions
    ) => Promise<WaResolvedLidPn>
}

export interface WaCommandContext<
    TClient extends WaCommandRouterClientLike = WaCommandRouterClientLike
> {
    readonly client: TClient
    readonly event: WaIncomingMessageEvent
    readonly m: WaSerializedMessage
    readonly command: string
    readonly matchedName: string
    readonly args: readonly string[]
    readonly argText: string
    readonly isOwner: boolean
    readonly isAdmin: boolean
    readonly isBotAdmin: boolean
    readonly adminStatus: WaGroupAdminStatus | null
    readonly reply: WaSerializedMessage['reply']
    readonly send: WaSerializedMessage['send']
    readonly react: WaSerializedMessage['react']
    readonly waitForReply: WaSerializedMessage['waitForReply']
}

export interface WaCommandDeniedContext<
    TClient extends WaCommandRouterClientLike = WaCommandRouterClientLike
> {
    readonly client: TClient
    readonly event: WaIncomingMessageEvent
    readonly m: WaSerializedMessage
    readonly command: WaCommandDefinition<TClient>
    readonly matchedName: string
    readonly reason: WaCommandDeniedReason
    readonly retryAfterMs?: number
    readonly adminStatus: WaGroupAdminStatus | null
    readonly reply: WaSerializedMessage['reply']
}

export interface WaCommandUnknownContext<
    TClient extends WaCommandRouterClientLike = WaCommandRouterClientLike
> {
    readonly client: TClient
    readonly event: WaIncomingMessageEvent
    readonly m: WaSerializedMessage
    readonly matchedName: string
    readonly reply: WaSerializedMessage['reply']
}

export type WaCommandHandler<
    TClient extends WaCommandRouterClientLike = WaCommandRouterClientLike
> = (ctx: WaCommandContext<TClient>) => unknown

export type WaCommandMiddleware<
    TClient extends WaCommandRouterClientLike = WaCommandRouterClientLike
> = (ctx: WaCommandContext<TClient>, next: () => Promise<void>) => unknown

export interface WaCommandDefinition<
    TClient extends WaCommandRouterClientLike = WaCommandRouterClientLike
> {
    readonly name: string
    readonly aliases?: readonly string[]
    readonly description?: string
    readonly category?: string
    readonly usage?: string
    readonly groupOnly?: boolean
    readonly privateOnly?: boolean
    readonly adminOnly?: boolean
    readonly botAdminOnly?: boolean
    readonly ownerOnly?: boolean
    readonly cooldownMs?: number
    readonly cooldownScope?: WaCommandCooldownScope
    readonly run: WaCommandHandler<TClient>
}

export interface WaCommandRouterOptions<
    TClient extends WaCommandRouterClientLike = WaCommandRouterClientLike
> extends WaSerializeMessageOptions {
    readonly owners?: readonly string[]
    readonly ignoreFromMe?: boolean
    readonly ignoreBroadcast?: boolean
    readonly ignoreNewsletter?: boolean
    readonly defaultCooldownMs?: number
    readonly cooldownScope?: WaCommandCooldownScope
    readonly maxCooldownEntries?: number
    readonly ownerBypassesCooldown?: boolean
    readonly now?: () => number
    readonly onDenied?: (ctx: WaCommandDeniedContext<TClient>) => unknown
    readonly onError?: (error: unknown, ctx: WaCommandContext<TClient>) => unknown
    readonly onUnknownCommand?: (ctx: WaCommandUnknownContext<TClient>) => unknown
}

export type WaCommandDispatchResult =
    | { readonly status: 'ignored' }
    | { readonly status: 'not_command' }
    | { readonly status: 'unknown'; readonly matchedName: string }
    | {
          readonly status: 'denied'
          readonly command: string
          readonly matchedName: string
          readonly reason: WaCommandDeniedReason
          readonly retryAfterMs?: number
      }
    | { readonly status: 'handled'; readonly command: string; readonly matchedName: string }
    | {
          readonly status: 'error'
          readonly command: string
          readonly matchedName: string
          readonly error: unknown
      }

export interface WaCommandRouter<
    TClient extends WaCommandRouterClientLike = WaCommandRouterClientLike
> {
    command(definition: WaCommandDefinition<TClient>): WaCommandRouter<TClient>
    command(name: string, run: WaCommandHandler<TClient>): WaCommandRouter<TClient>
    register(...definitions: readonly WaCommandDefinition<TClient>[]): WaCommandRouter<TClient>
    use(middleware: WaCommandMiddleware<TClient>): WaCommandRouter<TClient>
    unregister(nameOrAlias: string): boolean
    get(nameOrAlias: string): WaCommandDefinition<TClient> | undefined
    list(): readonly WaCommandDefinition<TClient>[]
    handle(client: TClient, event: WaIncomingMessageEvent): Promise<WaCommandDispatchResult>
    attach(client: TClient): () => void
    clearCooldowns(): void
}

export const DEFAULT_COMMAND_COOLDOWN_MAX_ENTRIES = 10_000

function normalizeCommandKey(name: string, caseSensitive: boolean): string {
    const trimmed = name.trim()
    if (!trimmed) {
        throw new Error('command name must not be empty')
    }
    return caseSensitive ? trimmed : trimmed.toLowerCase()
}

function normalizeOwnerList(owners: readonly string[] | undefined): readonly string[] {
    if (!owners || owners.length === 0) {
        return []
    }
    const normalized: string[] = []
    for (let i = 0; i < owners.length; i += 1) {
        const jid = normalizeUserJidInput(owners[i])
        if (jid) {
            normalized.push(jid)
        }
    }
    return normalized
}

function matchesAnyOwner(
    candidates: readonly (string | null | undefined)[],
    owners: readonly string[]
): boolean {
    for (let i = 0; i < candidates.length; i += 1) {
        const candidate = candidates[i]
        if (!candidate) {
            continue
        }
        for (let j = 0; j < owners.length; j += 1) {
            if (areSameUserJids(candidate, owners[j])) {
                return true
            }
        }
    }
    return false
}

async function resolveIsOwner<TClient extends WaCommandRouterClientLike>(
    client: TClient,
    event: WaIncomingMessageEvent,
    m: WaSerializedMessage,
    owners: readonly string[]
): Promise<boolean> {
    if (owners.length === 0) {
        return false
    }
    if (matchesAnyOwner([m.senderJid, m.senderAltJid], owners)) {
        return true
    }
    if (!client.resolveJid) {
        return false
    }
    try {
        const resolved = await client.resolveJid(event, {
            ...(m.isGroup ? { groupJid: m.chatJid } : {}),
            fetchFromServer: false
        })
        return matchesAnyOwner([resolved.pnJid, resolved.lidJid], owners)
    } catch {
        return false
    }
}

function resolveCooldownUserKey(m: WaSerializedMessage): string {
    const phone =
        (m.senderAltJid ? extractPhoneNumber(m.senderAltJid) : null) ??
        extractPhoneNumber(m.senderJid)
    if (phone) {
        return phone
    }
    return normalizeUserJidInput(m.senderJid) ?? m.senderJid
}

function buildCooldownKey(
    commandKey: string,
    scope: WaCommandCooldownScope,
    m: WaSerializedMessage
): string {
    if (scope === 'chat') {
        return `${commandKey}:c:${m.chatJid}`
    }
    const userKey = resolveCooldownUserKey(m)
    if (scope === 'chat_user') {
        return `${commandKey}:cu:${m.chatJid}:${userKey}`
    }
    return `${commandKey}:u:${userKey}`
}

function pruneExpiredCooldowns(
    cooldowns: Map<string, number>,
    nowMs: number,
    maxEntries: number
): void {
    if (cooldowns.size < maxEntries) {
        return
    }
    for (const [key, expiresAt] of cooldowns) {
        if (expiresAt <= nowMs) {
            cooldowns.delete(key)
        }
    }
    while (cooldowns.size >= maxEntries) {
        const oldest = cooldowns.keys().next().value
        if (oldest === undefined) {
            break
        }
        cooldowns.delete(oldest)
    }
}

export function createCommandRouter<
    TClient extends WaCommandRouterClientLike = WaCommandRouterClientLike
>(options: WaCommandRouterOptions<TClient> = {}): WaCommandRouter<TClient> {
    const caseSensitive = options.caseSensitiveCommand === true
    const ignoreFromMe = options.ignoreFromMe ?? true
    const ignoreBroadcast = options.ignoreBroadcast ?? true
    const ignoreNewsletter = options.ignoreNewsletter ?? true
    const defaultCooldownMs = Math.max(0, options.defaultCooldownMs ?? 0)
    const defaultCooldownScope: WaCommandCooldownScope = options.cooldownScope ?? 'user'
    const maxCooldownEntries = Math.max(
        1,
        options.maxCooldownEntries ?? DEFAULT_COMMAND_COOLDOWN_MAX_ENTRIES
    )
    const ownerBypassesCooldown = options.ownerBypassesCooldown ?? true
    const now = options.now ?? Date.now
    const owners = normalizeOwnerList(options.owners)
    const serializeOptions: WaSerializeMessageOptions = {
        ...(options.prefixes !== undefined ? { prefixes: options.prefixes } : {}),
        ...(options.caseSensitiveCommand !== undefined
            ? { caseSensitiveCommand: options.caseSensitiveCommand }
            : {})
    }

    const definitionsByCanonical = new Map<string, WaCommandDefinition<TClient>>()
    const lookupByKey = new Map<
        string,
        { canonical: string; definition: WaCommandDefinition<TClient> }
    >()
    const middlewares: WaCommandMiddleware<TClient>[] = []
    const cooldowns = new Map<string, number>()

    const registerOne = (definition: WaCommandDefinition<TClient>): void => {
        const canonical = normalizeCommandKey(definition.name, caseSensitive)
        const existing = definitionsByCanonical.get(canonical)
        if (existing) {
            unregisterInternal(canonical)
        }
        definitionsByCanonical.set(canonical, definition)
        const entry = { canonical, definition }
        lookupByKey.set(canonical, entry)
        const aliases = definition.aliases ?? []
        for (let i = 0; i < aliases.length; i += 1) {
            const aliasKey = normalizeCommandKey(aliases[i], caseSensitive)
            lookupByKey.set(aliasKey, entry)
        }
    }

    const unregisterInternal = (nameOrAlias: string): boolean => {
        const trimmed = nameOrAlias.trim()
        if (!trimmed) {
            return false
        }
        const key = caseSensitive ? trimmed : trimmed.toLowerCase()
        const found = lookupByKey.get(key)
        if (!found) {
            return false
        }
        definitionsByCanonical.delete(found.canonical)
        for (const [entryKey, entry] of lookupByKey) {
            if (entry.canonical === found.canonical) {
                lookupByKey.delete(entryKey)
            }
        }
        return true
    }

    const deny = async (
        client: TClient,
        event: WaIncomingMessageEvent,
        m: WaSerializedMessage,
        definition: WaCommandDefinition<TClient>,
        matchedName: string,
        reason: WaCommandDeniedReason,
        adminStatus: WaGroupAdminStatus | null,
        retryAfterMs?: number
    ): Promise<WaCommandDispatchResult> => {
        if (options.onDenied) {
            await options.onDenied({
                client,
                event,
                m,
                command: definition,
                matchedName,
                reason,
                ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
                adminStatus,
                reply: m.reply
            })
        }
        return {
            status: 'denied',
            command: definition.name,
            matchedName,
            reason,
            ...(retryAfterMs !== undefined ? { retryAfterMs } : {})
        }
    }

    const router: WaCommandRouter<TClient> = {
        command(
            nameOrDefinition: string | WaCommandDefinition<TClient>,
            run?: WaCommandHandler<TClient>
        ): WaCommandRouter<TClient> {
            if (typeof nameOrDefinition === 'string') {
                if (!run) {
                    throw new Error(`command "${nameOrDefinition}" requires a handler`)
                }
                registerOne({ name: nameOrDefinition, run })
                return router
            }
            registerOne(nameOrDefinition)
            return router
        },

        register(
            ...definitions: readonly WaCommandDefinition<TClient>[]
        ): WaCommandRouter<TClient> {
            for (let i = 0; i < definitions.length; i += 1) {
                registerOne(definitions[i])
            }
            return router
        },

        use(middleware: WaCommandMiddleware<TClient>): WaCommandRouter<TClient> {
            middlewares.push(middleware)
            return router
        },

        unregister(nameOrAlias: string): boolean {
            return unregisterInternal(nameOrAlias)
        },

        get(nameOrAlias: string): WaCommandDefinition<TClient> | undefined {
            const trimmed = nameOrAlias.trim()
            if (!trimmed) {
                return undefined
            }
            const key = caseSensitive ? trimmed : trimmed.toLowerCase()
            return lookupByKey.get(key)?.definition
        },

        list(): readonly WaCommandDefinition<TClient>[] {
            return [...definitionsByCanonical.values()]
        },

        clearCooldowns(): void {
            cooldowns.clear()
        },

        async handle(
            client: TClient,
            event: WaIncomingMessageEvent
        ): Promise<WaCommandDispatchResult> {
            if (ignoreFromMe && event.key.fromMe) {
                return { status: 'ignored' }
            }
            if (ignoreBroadcast && event.key.isBroadcast) {
                return { status: 'ignored' }
            }
            if (ignoreNewsletter && event.key.isNewsletter) {
                return { status: 'ignored' }
            }

            const m = client.message.serialize(event, serializeOptions)
            if (!m.command) {
                return { status: 'not_command' }
            }

            const matchedName = m.command
            const lookupKey = caseSensitive ? matchedName : matchedName.toLowerCase()
            const entry = lookupByKey.get(lookupKey)
            if (!entry) {
                if (options.onUnknownCommand) {
                    await options.onUnknownCommand({
                        client,
                        event,
                        m,
                        matchedName,
                        reply: m.reply
                    })
                }
                return { status: 'unknown', matchedName }
            }

            const { canonical, definition } = entry
            const requiresGroup =
                definition.groupOnly === true ||
                definition.adminOnly === true ||
                definition.botAdminOnly === true

            if (requiresGroup && !m.isGroup) {
                return deny(client, event, m, definition, matchedName, 'group_only', null)
            }
            if (definition.privateOnly === true && m.isGroup) {
                return deny(client, event, m, definition, matchedName, 'private_only', null)
            }

            const isOwner = await resolveIsOwner(client, event, m, owners)
            if (definition.ownerOnly === true && !isOwner) {
                return deny(client, event, m, definition, matchedName, 'owner_only', null)
            }

            let adminStatus: WaGroupAdminStatus | null = null
            if (definition.adminOnly === true || definition.botAdminOnly === true) {
                if (!client.group) {
                    throw new Error(
                        'adminOnly/botAdminOnly guard requires client.group.getAdminStatus'
                    )
                }
                adminStatus = await client.group.getAdminStatus(m.chatJid, event)
                if (definition.adminOnly === true && !adminStatus.isAdmin) {
                    return deny(
                        client,
                        event,
                        m,
                        definition,
                        matchedName,
                        'admin_only',
                        adminStatus
                    )
                }
                if (definition.botAdminOnly === true && !adminStatus.isBotAdmin) {
                    return deny(
                        client,
                        event,
                        m,
                        definition,
                        matchedName,
                        'bot_admin_only',
                        adminStatus
                    )
                }
            }

            const effectiveCooldownMs = Math.max(0, definition.cooldownMs ?? defaultCooldownMs)
            if (effectiveCooldownMs > 0 && !(ownerBypassesCooldown && isOwner)) {
                const nowMs = now()
                const scope = definition.cooldownScope ?? defaultCooldownScope
                const cooldownKey = buildCooldownKey(canonical, scope, m)
                const expiresAt = cooldowns.get(cooldownKey)
                if (expiresAt !== undefined && expiresAt > nowMs) {
                    return deny(
                        client,
                        event,
                        m,
                        definition,
                        matchedName,
                        'cooldown',
                        adminStatus,
                        expiresAt - nowMs
                    )
                }
                pruneExpiredCooldowns(cooldowns, nowMs, maxCooldownEntries)
                cooldowns.set(cooldownKey, nowMs + effectiveCooldownMs)
            }

            const ctx: WaCommandContext<TClient> = {
                client,
                event,
                m,
                command: definition.name,
                matchedName,
                args: m.args,
                argText: m.argText,
                isOwner,
                isAdmin: adminStatus?.isAdmin === true,
                isBotAdmin: adminStatus?.isBotAdmin === true,
                adminStatus,
                reply: m.reply,
                send: m.send,
                react: m.react,
                waitForReply: m.waitForReply
            }

            try {
                let index = -1
                const dispatch = async (cursor: number): Promise<void> => {
                    if (cursor <= index) {
                        throw new Error('command router middleware called next() multiple times')
                    }
                    index = cursor
                    if (cursor < middlewares.length) {
                        await middlewares[cursor](ctx, () => dispatch(cursor + 1))
                        return
                    }
                    await definition.run(ctx)
                }
                await dispatch(0)
                return { status: 'handled', command: definition.name, matchedName }
            } catch (error) {
                if (options.onError) {
                    await options.onError(error, ctx)
                }
                return { status: 'error', command: definition.name, matchedName, error }
            }
        },

        attach(client: TClient): () => void {
            const listener = (event: WaIncomingMessageEvent): void => {
                void router.handle(client, event).catch(() => undefined)
            }
            client.on('message', listener)
            return () => {
                client.off('message', listener)
            }
        }
    }

    return router
}
