import type { Readable } from 'node:stream'

import type { WaAuthCredentials, WaCompanionProfile } from '@auth/types'
import type { WaReadViewOnceOptions } from '@client/coordinators/WaMessageCoordinator'
import type { WaNewsletterMetadata } from '@client/newsletter/types'
import type { WaClientOptions, WaDownloadMediaOptions, WaSendMessageOptions } from '@client/types'
import type { WaClient } from '@client/WaClient'
import type { Logger } from '@infra/log/types'
import type { WaStickerExifMetadata } from '@media/sticker/exif'
import type { WaSendAlbumInput } from '@message/kinds/album'
import type { WaSendCarouselInput } from '@message/kinds/carousel'
import type { WaSendInteractiveInput } from '@message/kinds/interactive'
import type { WaSendListInput } from '@message/kinds/message-builder'
import type { WaReadViewOnceResult, WaViewOnceSource } from '@message/kinds/view-once'
import type { WaSendMessageContent } from '@message/types'
import type { Proto } from '@proto'
import type { WaStore } from '@store/types'
import type { BinaryNode } from '@transport/types'

export type WaSocketMediaInput =
    | Uint8Array
    | Buffer
    | ArrayBuffer
    | Readable
    | string
    | { readonly url: string | URL }
    | { readonly stream: Readable }

export interface WAMessageKey {
    remoteJid?: string | null
    fromMe?: boolean | null
    id?: string | null
    participant?: string | null
    remoteJidAlt?: string
    participantAlt?: string
}

export interface WAMessage {
    key: WAMessageKey
    message?: Proto.IMessage | null
    messageTimestamp?: number | LongLike | null
    pushName?: string | null
    status?: number | null
    broadcast?: boolean
    messageStubType?: number | null
    messageStubParameters?: string[] | null
}

export interface LongLike {
    toNumber(): number
}

export type WaSocketMediaType =
    | 'image'
    | 'video'
    | 'audio'
    | 'document'
    | 'sticker'
    | 'ptv'
    | 'gif'
    | 'thumbnail-link'
    | 'product-catalog-image'
    | 'md-app-state'
    | 'md-msg-hist'

export interface DownloadableMessage {
    readonly mediaKey?: Uint8Array | null
    readonly directPath?: string | null
    readonly url?: string | null
    readonly fileSha256?: Uint8Array | null
    readonly fileEncSha256?: Uint8Array | null
    readonly fileLength?: number | LongLike | null
    readonly mimetype?: string | null
}

export type WAPresence = 'unavailable' | 'available' | 'composing' | 'recording' | 'paused'

export type ParticipantAction = 'add' | 'remove' | 'promote' | 'demote'

export type GroupSettingUpdate = 'announcement' | 'not_announcement' | 'locked' | 'unlocked'

export interface WaSocketGroupParticipant {
    id: string
    lid?: string
    phoneNumber?: string
    admin: 'admin' | 'superadmin' | null
}

export interface WaSocketGroupMetadata {
    id: string
    subject: string
    subjectOwner?: string
    subjectTime?: number
    owner?: string
    creation?: number
    desc?: string
    descId?: string
    descOwner?: string
    restrict?: boolean
    announce?: boolean
    size?: number
    ephemeralDuration?: number
    isCommunity?: boolean
    isCommunityAnnounce?: boolean
    linkedParent?: string
    addressingMode?: 'lid' | 'pn'
    participants: WaSocketGroupParticipant[]
}

export interface WaSocketContact {
    id: string
    name?: string
    notify?: string
    verifiedName?: string
    lid?: string
}

export interface WaSocketAuthState {
    readonly store: WaStore
    readonly sessionId: string
    readonly creds: {
        me?: { id: string; name?: string; lid?: string }
        registered: boolean
    }
    readonly keys: {
        readonly get: () => Record<string, never>
        readonly set: () => void
    }
    readonly close?: () => Promise<void>
}

export interface WaSocketLastDisconnect {
    readonly error: Error & { readonly output: { readonly statusCode: number } }
    readonly date: Date
}

export interface ConnectionState {
    readonly connection?: 'open' | 'connecting' | 'close'
    readonly lastDisconnect?: WaSocketLastDisconnect
    readonly isNewLogin?: boolean
    readonly qr?: string
    readonly receivedPendingNotifications?: boolean
}

export interface MessagesUpsertEvent {
    readonly messages: WAMessage[]
    readonly type: 'notify' | 'append'
}

export interface MessageUpdateEvent {
    readonly key: WAMessageKey
    readonly update: Partial<WAMessage>
}

export interface MessageReceiptUpdateEvent {
    readonly key: WAMessageKey
    readonly receipt: {
        readonly userJid: string
        readonly receiptTimestamp?: number
        readonly readTimestamp?: number
        readonly playedTimestamp?: number
    }
}

export interface GroupParticipantsUpdateEvent {
    readonly id: string
    readonly author?: string
    readonly participants: string[]
    readonly action: ParticipantAction
}

export interface PresenceUpdateEvent {
    readonly id: string
    readonly presences: Record<
        string,
        {
            readonly lastKnownPresence: WAPresence
            readonly lastSeen?: number
        }
    >
}

export interface CallUpdateEvent {
    readonly chatId: string
    readonly from: string
    readonly id: string
    readonly date: Date
    readonly offline: boolean
    readonly status: string
    readonly isVideo: boolean
    readonly isGroup: boolean
    readonly groupJid?: string
}

export interface WaSocketEventMap {
    'connection.update': ConnectionState
    'creds.update': WaAuthCredentials | Record<string, unknown>
    'messages.upsert': MessagesUpsertEvent
    'messages.update': MessageUpdateEvent[]
    'message-receipt.update': MessageReceiptUpdateEvent[]
    'group-participants.update': GroupParticipantsUpdateEvent
    'groups.update': Partial<WaSocketGroupMetadata>[]
    'presence.update': PresenceUpdateEvent
    call: CallUpdateEvent[]
}

export type WaSocketEventKey = keyof WaSocketEventMap

export interface WaSocketEventEmitter {
    on<K extends WaSocketEventKey>(event: K, listener: (arg: WaSocketEventMap[K]) => void): void
    off<K extends WaSocketEventKey>(event: K, listener: (arg: WaSocketEventMap[K]) => void): void
    once<K extends WaSocketEventKey>(event: K, listener: (arg: WaSocketEventMap[K]) => void): void
    emit<K extends WaSocketEventKey>(event: K, arg: WaSocketEventMap[K]): boolean
    removeAllListeners<K extends WaSocketEventKey>(event?: K): void
    process(handler: (events: Partial<WaSocketEventMap>) => void | Promise<void>): () => void
}

export interface WaSocketButtonInput {
    readonly buttonId?: string
    readonly id?: string
    readonly buttonText?: { readonly displayText?: string }
    readonly text?: string
    readonly displayText?: string
    readonly type?: number
}

export interface WaSocketInteractiveButtonInput {
    readonly name?: string
    readonly buttonParamsJson?: string
    readonly type?: 'quick-reply' | 'url' | 'copy'
    readonly text?: string
    readonly id?: string
    readonly url?: string
    readonly copyCode?: string
}

export interface WaSocketListSection {
    readonly title?: string
    readonly rows: readonly {
        readonly title: string
        readonly rowId?: string
        readonly id?: string
        readonly description?: string
    }[]
}

export interface AnyMessageContent {
    readonly text?: string
    readonly caption?: string
    readonly footer?: string
    readonly title?: string
    readonly subtitle?: string
    readonly buttonText?: string
    readonly image?: WaSocketMediaInput
    readonly video?: WaSocketMediaInput
    readonly audio?: WaSocketMediaInput
    readonly document?: WaSocketMediaInput
    readonly sticker?: WaSocketMediaInput
    readonly mimetype?: string
    readonly fileName?: string
    readonly ptt?: boolean
    readonly ptv?: boolean
    readonly gifPlayback?: boolean
    readonly seconds?: number
    readonly waveform?: Uint8Array
    readonly jpegThumbnail?: Uint8Array | string
    readonly viewOnce?: boolean
    readonly isAnimated?: boolean
    readonly exif?: WaStickerExifMetadata
    readonly packName?: string
    readonly author?: string
    readonly mentions?: readonly string[]
    readonly contextInfo?: Proto.IContextInfo
    readonly linkPreview?: boolean
    readonly edit?: WAMessageKey
    readonly react?: {
        readonly text: string
        readonly key: WAMessageKey
    }
    readonly delete?: WAMessageKey
    readonly forward?: WAMessage
    readonly force?: boolean
    readonly poll?: {
        readonly name: string
        readonly values: readonly string[]
        readonly selectableCount?: number
    }
    readonly location?: {
        readonly degreesLatitude: number
        readonly degreesLongitude: number
        readonly name?: string
        readonly address?: string
    }
    readonly contacts?: {
        readonly displayName?: string
        readonly contacts: readonly {
            readonly vcard: string
            readonly displayName?: string
        }[]
    }
    readonly pin?: WAMessageKey
    readonly keep?: WAMessageKey
    readonly type?: number
    readonly time?: number
    readonly buttons?: readonly WaSocketButtonInput[]
    readonly interactiveButtons?: readonly WaSocketInteractiveButtonInput[]
    readonly sections?: readonly WaSocketListSection[]
    readonly album?: WaSendAlbumInput
    readonly carousel?: WaSendCarouselInput
    readonly interactive?: WaSendInteractiveInput
    readonly list?: WaSendListInput
    readonly raw?: WaSendMessageContent
}

export interface MiscMessageGenerationOptions {
    readonly quoted?: WAMessage
    readonly ephemeralExpiration?: number
    readonly messageId?: string
    readonly additionalNodes?: readonly BinaryNode[]
    readonly statusJidList?: readonly string[]
    readonly broadcast?: boolean
    readonly timestamp?: Date
}

export interface WaSocketUploadResult {
    readonly mediaUrl: string
    readonly directPath: string
    readonly meta_hmac?: string
    readonly ts?: number
    readonly fbid?: number
}

export type WaMediaUploadFunction = (
    readStream: Readable | Buffer | Uint8Array | string,
    opts: {
        readonly mediaType: WaSocketMediaType
        readonly fileEncSha256B64?: string
        readonly timeoutMs?: number
        readonly mimetype?: string
    }
) => Promise<WaSocketUploadResult>

export interface WaSocketConfig {
    readonly auth?: WaSocketAuthState
    readonly store?: WaStore
    readonly sessionId?: string
    readonly logger?: Logger
    readonly browser?: readonly [string, string, string]
    readonly version?: readonly [number, number, number]
    readonly markOnlineOnConnect?: boolean
    readonly printQRInTerminal?: boolean
    readonly autoConnect?: boolean
    readonly companionProfile?: WaCompanionProfile
    readonly clientOptions?: Partial<WaClientOptions>
}

export interface WaSocketUser {
    id: string
    name?: string
    lid?: string
}

export interface WaSocket {
    readonly client: WaClient
    readonly ev: WaSocketEventEmitter
    readonly authState: WaSocketAuthState | undefined
    readonly user: WaSocketUser | undefined
    readonly ws: { readonly readyState: number }
    connect(): Promise<void>
    logout(): Promise<void>
    end(error?: Error): void
    requestPairingCode(phoneNumber: string, customPairingCode?: string): Promise<string>
    sendMessage(
        jid: string,
        content: AnyMessageContent,
        options?: MiscMessageGenerationOptions
    ): Promise<WAMessage>
    relayMessage(
        jid: string,
        message: Proto.IMessage,
        options?: {
            readonly messageId?: string
            readonly additionalNodes?: readonly BinaryNode[]
            readonly statusJidList?: readonly string[]
        }
    ): Promise<string>
    readMessages(keys: readonly WAMessageKey[]): Promise<void>
    sendReceipt(
        jid: string,
        participant: string | undefined,
        messageIds: readonly string[],
        type?: 'read' | 'read-self' | 'played'
    ): Promise<void>
    sendPresenceUpdate(type: WAPresence, toJid?: string): Promise<void>
    presenceSubscribe(toJid: string): Promise<void>
    groupMetadata(jid: string): Promise<WaSocketGroupMetadata>
    groupFetchAllParticipating(): Promise<Record<string, WaSocketGroupMetadata>>
    groupParticipantsUpdate(
        jid: string,
        participants: readonly string[],
        action: ParticipantAction
    ): Promise<readonly { readonly status: string; readonly jid: string }[]>
    groupUpdateSubject(jid: string, subject: string): Promise<void>
    groupUpdateDescription(jid: string, description?: string | null): Promise<void>
    groupSettingUpdate(jid: string, setting: GroupSettingUpdate): Promise<void>
    groupCreate(subject: string, participants: readonly string[]): Promise<WaSocketGroupMetadata>
    groupLeave(jid: string): Promise<void>
    groupInviteCode(jid: string): Promise<string>
    groupRevokeInvite(jid: string): Promise<string>
    groupAcceptInvite(code: string): Promise<string>
    groupGetInviteInfo(code: string): Promise<Record<string, unknown>>
    groupToggleEphemeral(jid: string, expiration: number): Promise<void>
    profilePictureUrl(jid: string, type?: 'image' | 'preview'): Promise<string | undefined>
    updateProfilePicture(jid: string, content: WaSocketMediaInput): Promise<void>
    removeProfilePicture(jid: string): Promise<void>
    fetchStatus(jid: string): Promise<{ readonly status?: string | null } | undefined>
    updateProfileStatus(status: string): Promise<void>
    updateProfileName(name: string): Promise<void>
    onWhatsApp(
        ...jids: readonly string[]
    ): Promise<readonly { readonly exists: boolean; readonly jid: string; readonly lid?: string }[]>
    updateBlockStatus(jid: string, action: 'block' | 'unblock'): Promise<void>
    fetchBlocklist(): Promise<readonly string[]>
    newsletterMetadata(type: 'invite' | 'jid', key: string): Promise<WaNewsletterMetadata>
    newsletterFollow(jid: string): Promise<void>
    newsletterUnfollow(jid: string): Promise<void>
    newsletterMute(jid: string): Promise<void>
    newsletterUnmute(jid: string): Promise<void>
    newsletterReactMessage(jid: string, serverId: string | number, reaction?: string): Promise<void>
    newsletterCreate(
        name: string,
        description?: string,
        picture?: Uint8Array
    ): Promise<WaNewsletterMetadata>
    newsletterSubscribers(jid: string): Promise<{ readonly subscribers: number }>
    newsletterAdminCount(jid: string): Promise<number>
    waUploadToServer: WaMediaUploadFunction
    query(node: BinaryNode, timeoutMs?: number): Promise<BinaryNode>
    sendNode(node: BinaryNode): Promise<void>
    generateMessageTag(): string
    sendAlbum(
        jid: string,
        input: WaSendAlbumInput,
        options?: WaSendMessageOptions
    ): Promise<unknown>
    sendCarousel(
        jid: string,
        input: WaSendCarouselInput,
        options?: WaSendMessageOptions
    ): Promise<unknown>
    sendInteractive(
        jid: string,
        input: WaSendInteractiveInput,
        options?: WaSendMessageOptions
    ): Promise<unknown>
    sendList(jid: string, input: WaSendListInput, options?: WaSendMessageOptions): Promise<unknown>
    sendHidetag(
        groupJid: string,
        content: WaSendMessageContent,
        options?: WaSendMessageOptions
    ): Promise<unknown>
    downloadMediaMessage(
        message: WAMessage | Proto.IMessage,
        type?: 'buffer',
        options?: WaDownloadMediaOptions
    ): Promise<Buffer>
    downloadMediaMessage(
        message: WAMessage | Proto.IMessage,
        type: 'stream',
        options?: WaDownloadMediaOptions
    ): Promise<Readable>
    downloadContentFromMessage(
        media: DownloadableMessage,
        type: WaSocketMediaType,
        options?: WaDownloadMediaOptions
    ): Promise<Readable>
    readViewOnce(
        source: WaViewOnceSource,
        options?: WaReadViewOnceOptions
    ): Promise<WaReadViewOnceResult>
    updateMediaMessage(message: WAMessage): Promise<WAMessage>
    dispose(): void
}
