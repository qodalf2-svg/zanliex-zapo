import type { WaGroupMetadata } from '@client/coordinators/WaGroupCoordinator'
import type { WaUploadMediaType } from '@client/coordinators/WaMessageCoordinator'
import { WaClient } from '@client/WaClient'
import { ConsoleLogger } from '@infra/log/ConsoleLogger'
import type { Proto } from '@proto'
import { WA_DEFAULTS } from '@protocol/constants'
import { normalizeRecipientJid } from '@protocol/jid'
import { WA_READY_STATES } from '@protocol/stream'
import { translateAnyMessageContent } from '@socket/content'
import { bindSocketEvents, createSocketEventEmitter, credentialsToSocketUser } from '@socket/events'
import {
    resolveSocketMediaInput,
    downloadContentFromMessage as socketDownloadContentFromMessage,
    downloadMediaMessage as socketDownloadMediaMessage
} from '@socket/message'
import type {
    AnyMessageContent,
    GroupSettingUpdate,
    MiscMessageGenerationOptions,
    ParticipantAction,
    WAMessage,
    WAMessageKey,
    WAPresence,
    WaSocket,
    WaSocketAuthState,
    WaSocketConfig,
    WaSocketGroupMetadata,
    WaSocketUser
} from '@socket/types'
import { createStore } from '@store/createStore'
import type { BinaryNode } from '@transport/types'
import { readAllBytes } from '@util/bytes'

function toSocketGroupMetadata(meta: WaGroupMetadata): WaSocketGroupMetadata {
    return {
        id: meta.jid,
        subject: meta.subject,
        ...(meta.subjectOwner ? { subjectOwner: meta.subjectOwner } : {}),
        ...(meta.subjectTime !== undefined ? { subjectTime: meta.subjectTime } : {}),
        ...(meta.owner ? { owner: meta.owner } : {}),
        ...(meta.creation !== undefined ? { creation: meta.creation } : {}),
        ...(meta.desc !== undefined ? { desc: meta.desc } : {}),
        ...(meta.descId !== undefined ? { descId: meta.descId } : {}),
        ...(meta.descOwner ? { descOwner: meta.descOwner } : {}),
        restrict: meta.restrict,
        announce: meta.announce,
        ...(meta.size !== undefined ? { size: meta.size } : {}),
        ...(meta.ephemeral !== undefined ? { ephemeralDuration: meta.ephemeral } : {}),
        isCommunity: meta.isParentGroup,
        isCommunityAnnounce: meta.defaultSubgroup,
        ...(meta.linkedParentJid ? { linkedParent: meta.linkedParentJid } : {}),
        ...(meta.addressingMode ? { addressingMode: meta.addressingMode } : {}),
        participants: meta.participants.map((p) => ({
            id: p.jid,
            ...(p.lid ? { lid: p.lid } : {}),
            ...(p.phoneNumber ? { phoneNumber: p.phoneNumber } : {}),
            admin: p.isSuperAdmin ? 'superadmin' : p.isAdmin ? 'admin' : null
        }))
    }
}

function mapUploadType(type: string): WaUploadMediaType {
    switch (type) {
        case 'image':
        case 'video':
        case 'audio':
        case 'document':
        case 'sticker':
        case 'ptv':
            return type
        case 'gif':
            return 'video'
        default:
            return 'document'
    }
}

export function createSocket(
    client: WaClient,
    options: { readonly authState?: WaSocketAuthState } = {}
): WaSocket {
    const ev = createSocketEventEmitter()
    let tagCounter = 0

    const syncUser = (): WaSocketUser | undefined => {
        const user = credentialsToSocketUser(client.getCredentials())
        if (user && options.authState) {
            options.authState.creds.me = { ...user }
            options.authState.creds.registered = true
        }
        return user
    }

    const unbindEvents = bindSocketEvents(client, ev, (credentials) => {
        if (options.authState) {
            options.authState.creds.me = credentialsToSocketUser(credentials)
            options.authState.creds.registered = Boolean(credentials.meJid)
        }
    })

    const socket: WaSocket = {
        client,
        ev,
        authState: options.authState,
        get user() {
            return syncUser()
        },
        ws: {
            get readyState() {
                return client.getState().connected ? WA_READY_STATES.OPEN : WA_READY_STATES.CLOSED
            }
        },
        connect: () => client.connect(),
        logout: () => client.logout(),
        end: () => {
            void client.disconnect()
        },
        requestPairingCode: (phoneNumber, customPairingCode) =>
            customPairingCode
                ? client.requestPairingCode(phoneNumber, customPairingCode)
                : client.requestPairingCode(phoneNumber),
        sendMessage: async (
            jid: string,
            content: AnyMessageContent,
            sendOpts?: MiscMessageGenerationOptions
        ): Promise<WAMessage> => {
            const translated = await translateAnyMessageContent(jid, content, sendOpts)
            const remoteJid = normalizeRecipientJid(jid)
            let id = sendOpts?.messageId ?? ''

            if (translated.kind === 'newsletter') {
                const res = await client.newsletter.send(remoteJid, translated.content, {
                    ...(translated.stanzaId ? { stanzaId: translated.stanzaId } : {}),
                    ...(translated.contextInfo ? { contextInfo: translated.contextInfo } : {})
                })
                id = res.id
            } else if (translated.kind === 'interactive') {
                const res = await client.message.sendInteractive(
                    remoteJid,
                    translated.input,
                    translated.options
                )
                id = res.id
            } else if (translated.kind === 'list') {
                const res = await client.message.sendList(
                    remoteJid,
                    translated.input,
                    translated.options
                )
                id = res.id
            } else if (translated.kind === 'album') {
                const res = await client.message.sendAlbum(
                    remoteJid,
                    translated.input,
                    translated.options
                )
                id = res.parent.id
            } else if (translated.kind === 'carousel') {
                const res = await client.message.sendCarousel(
                    remoteJid,
                    translated.input,
                    translated.options
                )
                id = res.id
            } else {
                const res = await client.message.send(
                    remoteJid,
                    translated.content,
                    translated.options
                )
                id = res.id
            }

            return {
                key: { remoteJid, fromMe: true, id },
                messageTimestamp: Math.floor(Date.now() / 1000)
            }
        },
        relayMessage: async (
            jid: string,
            message: Proto.IMessage,
            relayOpts?: {
                readonly messageId?: string
                readonly additionalNodes?: readonly BinaryNode[]
                readonly statusJidList?: readonly string[]
            }
        ): Promise<string> => {
            const remoteJid = normalizeRecipientJid(jid)
            if (remoteJid === WA_DEFAULTS.STATUS_BROADCAST_JID && relayOpts?.statusJidList) {
                const res = await client.status.send({
                    content: message,
                    recipients: relayOpts.statusJidList
                })
                return res.id
            }
            const res = await client.message.send(remoteJid, message, {
                ...(relayOpts?.messageId ? { id: relayOpts.messageId } : {}),
                ...(relayOpts?.additionalNodes ? { customNodes: relayOpts.additionalNodes } : {})
            })
            return res.id
        },
        readMessages: async (keys: readonly WAMessageKey[]): Promise<void> => {
            for (let i = 0; i < keys.length; i += 1) {
                const key = keys[i]
                if (!key.remoteJid || !key.id) continue
                await client.message.sendReceipt(key.remoteJid, key.id, {
                    type: 'read',
                    ...(key.participant ? { participant: key.participant } : {})
                })
            }
        },
        sendReceipt: async (jid, participant, messageIds, type = 'read'): Promise<void> => {
            if (messageIds.length === 0) return
            await client.message.sendReceipt(jid, messageIds, {
                type,
                ...(participant ? { participant } : {})
            })
        },
        sendPresenceUpdate: async (type: WAPresence, toJid?: string): Promise<void> => {
            if (type === 'available' || type === 'unavailable') {
                await client.presence.send(type)
                return
            }
            if (!toJid) return
            if (type === 'recording') {
                await client.presence.sendChatstate(toJid, { state: 'composing', media: 'audio' })
                return
            }
            await client.presence.sendChatstate(toJid, {
                state: type === 'composing' ? 'composing' : 'paused'
            })
        },
        presenceSubscribe: (toJid) => client.presence.subscribe(toJid),
        groupMetadata: async (jid) =>
            toSocketGroupMetadata(await client.group.queryGroupMetadata(jid)),
        groupFetchAllParticipating: async () => {
            const groups = await client.group.queryAllGroups()
            const record: Record<string, WaSocketGroupMetadata> = {}
            for (let i = 0; i < groups.length; i += 1) {
                const mapped = toSocketGroupMetadata(groups[i])
                record[mapped.id] = mapped
            }
            return record
        },
        groupParticipantsUpdate: async (
            jid: string,
            participants: readonly string[],
            action: ParticipantAction
        ) => {
            const results =
                action === 'add'
                    ? await client.group.addParticipants(jid, participants)
                    : action === 'remove'
                      ? await client.group.removeParticipants(jid, participants)
                      : action === 'promote'
                        ? await client.group.promoteParticipants(jid, participants)
                        : await client.group.demoteParticipants(jid, participants)
            return results.map((entry) => ({
                status: entry.code !== undefined ? String(entry.code) : '200',
                jid: entry.jid
            }))
        },
        groupUpdateSubject: (jid, subject) => client.group.setSubject(jid, subject),
        groupUpdateDescription: (jid, description) =>
            client.group.setDescription(jid, description ?? null),
        groupSettingUpdate: (jid: string, setting: GroupSettingUpdate) => {
            if (setting === 'announcement')
                return client.group.setSetting(jid, 'announcement', true)
            if (setting === 'not_announcement')
                return client.group.setSetting(jid, 'announcement', false)
            if (setting === 'locked') return client.group.setSetting(jid, 'restrict', true)
            return client.group.setSetting(jid, 'restrict', false)
        },
        groupCreate: async (subject, participants) =>
            toSocketGroupMetadata(await client.group.createGroup(subject, participants)),
        groupLeave: (jid) => client.group.leaveGroup([jid]),
        groupInviteCode: (jid) => client.group.queryInviteCode(jid),
        groupRevokeInvite: async (jid) => (await client.group.revokeInvite(jid)).code,
        groupAcceptInvite: async (code) => (await client.group.joinGroupViaLink(code)).groupJid,
        groupGetInviteInfo: async (code) =>
            (await client.group.queryGroupInviteInfo(code)) as unknown as Record<string, unknown>,
        groupToggleEphemeral: (jid, expiration) =>
            client.group.setEphemeralDuration(jid, expiration),
        profilePictureUrl: async (jid, type = 'preview') => {
            const pic = await client.profile.getProfilePicture(jid, type)
            return pic.url
        },
        updateProfilePicture: async (jid, content) => {
            const resolved = await resolveSocketMediaInput(content)
            const bytes =
                resolved instanceof Uint8Array
                    ? resolved
                    : typeof resolved === 'string'
                      ? await import('node:fs/promises').then((fs) => fs.readFile(resolved))
                      : await readAllBytes(resolved)
            await client.profile.setProfilePicture(bytes, jid)
        },
        removeProfilePicture: (jid) => client.profile.deleteProfilePicture(jid),
        fetchStatus: async (jid) => client.profile.getStatus(jid),
        updateProfileStatus: (status) => client.profile.setStatus(status),
        updateProfileName: (name) => client.profile.setPushName(name),
        onWhatsApp: async (...jids) => {
            const normalized = jids.map((item) => normalizeRecipientJid(item))
            const profiles = await client.profile.getProfiles(normalized)
            return profiles.map((profile) => ({
                exists: true,
                jid: profile.jid
            }))
        },
        updateBlockStatus: (jid, action) =>
            action === 'block' ? client.privacy.blockUser(jid) : client.privacy.unblockUser(jid),
        fetchBlocklist: async () => (await client.privacy.getBlocklist()).jids,
        newsletterMetadata: (type, key) =>
            type === 'invite' ? client.newsletter.fetchByInvite(key) : client.newsletter.fetch(key),
        newsletterFollow: (jid) => client.newsletter.follow(jid),
        newsletterUnfollow: (jid) => client.newsletter.unfollow(jid),
        newsletterMute: (jid) => client.newsletter.mute({ newsletterJid: jid, mute: true }),
        newsletterUnmute: (jid) => client.newsletter.mute({ newsletterJid: jid, mute: false }),
        newsletterReactMessage: async (jid, serverId, reaction = '') => {
            const numericId =
                typeof serverId === 'string' ? Number.parseInt(serverId, 10) : serverId
            await client.newsletter.react({
                newsletterJid: jid,
                parentMessageServerId: numericId,
                reactionCode: reaction,
                revoke: reaction.length === 0
            })
        },
        newsletterCreate: (name, description, picture) =>
            client.newsletter.create({
                name,
                ...(description ? { description } : {}),
                ...(picture ? { picture } : {})
            }),
        newsletterSubscribers: async (jid) => {
            const meta = await client.newsletter.fetch(jid)
            return { subscribers: meta.subscribersCount ?? 0 }
        },
        newsletterAdminCount: async (jid) => {
            const info = await client.newsletter.fetchAdminInfo(jid)
            return info.adminCount ?? 0
        },
        waUploadToServer: async (readStream, opts) => {
            const uploaded = await client.message.upload(readStream, {
                type: mapUploadType(opts.mediaType),
                mimetype: opts.mimetype ?? 'application/octet-stream',
                timeoutMs: opts.timeoutMs
            })
            return {
                mediaUrl: uploaded.url,
                directPath: uploaded.directPath,
                ts: uploaded.mediaKeyTimestamp
            }
        },
        query: (node, timeoutMs) => client.lowlevel.query(node, timeoutMs),
        sendNode: (node) => client.lowlevel.sendNode(node),
        generateMessageTag: () => `zapo.${Date.now()}.${++tagCounter}`,
        sendAlbum: (jid, input, sendOpts) => client.message.sendAlbum(jid, input, sendOpts),
        sendCarousel: (jid, input, sendOpts) => client.message.sendCarousel(jid, input, sendOpts),
        sendInteractive: (jid, input, sendOpts) =>
            client.message.sendInteractive(jid, input, sendOpts),
        sendList: (jid, input, sendOpts) => client.message.sendList(jid, input, sendOpts),
        sendHidetag: (groupJid, content, sendOpts) =>
            client.sendHidetag(groupJid, content, sendOpts),
        downloadMediaMessage: ((
            message: WAMessage | Proto.IMessage,
            type: 'buffer' | 'stream' = 'buffer',
            dlOpts = {}
        ) =>
            type === 'stream'
                ? socketDownloadMediaMessage(message, 'stream', dlOpts)
                : socketDownloadMediaMessage(
                      message,
                      'buffer',
                      dlOpts
                  )) as WaSocket['downloadMediaMessage'],
        downloadContentFromMessage: (media, type, dlOpts = {}) =>
            socketDownloadContentFromMessage(media, type, dlOpts),
        readViewOnce: (source, rvoOpts) =>
            client.message.readViewOnce(
                (source ?? {}) as Parameters<typeof client.message.readViewOnce>[0],
                rvoOpts
            ),
        updateMediaMessage: async (message) => {
            try {
                await client.message.requestMediaReupload(
                    message as unknown as Parameters<typeof client.message.requestMediaReupload>[0]
                )
            } catch {
                // Reupload request is best-effort for compatibility callers.
            }
            return message
        },
        dispose: () => {
            unbindEvents()
            ev.removeAllListeners()
        }
    }

    return socket
}

export function makeWASocket(config: WaSocketConfig = {}): WaSocket {
    const store =
        config.auth?.store ??
        config.store ??
        createStore({
            backends: {},
            providers: {
                auth: 'memory',
                signal: 'memory',
                preKey: 'memory',
                session: 'memory',
                identity: 'memory',
                senderKey: 'memory',
                appState: 'memory',
                privacyToken: 'memory',
                messages: 'none',
                threads: 'none',
                contacts: 'none'
            }
        })
    const sessionId = config.auth?.sessionId ?? config.sessionId ?? 'default'
    const logger = config.logger ?? new ConsoleLogger('warn')
    const version = config.version ? config.version.join('.') : undefined

    const client = new WaClient(
        {
            ...config.clientOptions,
            store,
            sessionId,
            ...(version ? { version } : {}),
            ...(config.companionProfile ? { companionProfile: config.companionProfile } : {}),
            ...(config.markOnlineOnConnect !== undefined
                ? { markOnlineOnConnect: config.markOnlineOnConnect }
                : {})
        },
        logger
    )

    const socket = createSocket(client, { authState: config.auth })

    if (config.autoConnect !== false) {
        void client.connect().catch((err: unknown) => {
            const error = Object.assign(err instanceof Error ? err : new Error(String(err)), {
                output: { statusCode: 408 }
            })
            socket.ev.emit('connection.update', {
                connection: 'close',
                lastDisconnect: { error, date: new Date() }
            })
        })
    }

    return socket
}
