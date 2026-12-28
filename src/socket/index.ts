import { makeWASocket } from '@socket/socket'

export {
    fetchLatestWaVersion,
    makeCacheableSignalKeyStore,
    makeInMemoryStore,
    useSingleFileAuthState,
    useSqliteAuthState,
    type WaInMemoryStore,
    type WaInMemoryStoreOptions,
    type UseSqliteAuthStateResult
} from '@socket/auth'
export {
    Browsers,
    DisconnectReason,
    mapDisconnectStatusCode,
    proto,
    S_WHATSAPP_NET,
    WAMessageStatus,
    WAMessageStubType,
    type DisconnectReasonCode
} from '@socket/constants'
export { translateAnyMessageContent, type TranslatedSendAction } from '@socket/content'
export {
    bindSocketEvents,
    createSocketEventEmitter,
    credentialsToSocketUser,
    incomingEventToWAMessage
} from '@socket/events'
export {
    areJidsSameUser,
    getAllBinaryNodeChildren,
    getBinaryNodeChild,
    getBinaryNodeChildBuffer,
    getBinaryNodeChildren,
    getBinaryNodeChildString,
    getBinaryNodeChildUInt,
    isJidBroadcast,
    isJidGroup,
    isJidMetaAi,
    isJidNewsletter,
    isJidStatusBroadcast,
    isJidUser,
    isLidUser,
    jidDecode,
    jidEncode,
    jidNormalizedUser,
    type FullJid
} from '@socket/jid'
export {
    BufferJSON,
    downloadContentFromMessage,
    downloadMediaMessage,
    extractMessageContent,
    extractTimestampSeconds,
    generateMessageID,
    generateMessageIDV2,
    generateWAMessageFromContent,
    getContentType,
    normalizeMessageContent,
    prepareWAMessageMedia,
    resolveSocketMediaInput
} from '@socket/message'
export { buildViewOnceRepostContent, extractViewOnce } from '@message/kinds/view-once'
export type {
    WaExtractViewOnceOptions,
    WaReadViewOnceResult,
    WaViewOnceMediaKind,
    WaViewOncePayload,
    WaViewOnceSource
} from '@message/kinds/view-once'
export type { WaCompanionProfile } from '@auth/types'
export { createSocket, makeWASocket } from '@socket/socket'
export type {
    AnyMessageContent,
    WaSocketAuthState,
    WaSocketButtonInput,
    WaSocket,
    WaSocketContact,
    WaSocketEventEmitter,
    WaSocketEventKey,
    WaSocketEventMap,
    WaSocketGroupMetadata,
    WaSocketGroupParticipant,
    WaSocketInteractiveButtonInput,
    WaSocketLastDisconnect,
    WaSocketListSection,
    WaSocketMediaInput,
    WaSocketMediaType,
    WaSocketConfig,
    WaSocketUser,
    WaSocketUploadResult,
    CallUpdateEvent,
    ConnectionState,
    DownloadableMessage,
    GroupParticipantsUpdateEvent,
    GroupSettingUpdate,
    LongLike,
    MessageReceiptUpdateEvent,
    MessagesUpsertEvent,
    MessageUpdateEvent,
    MiscMessageGenerationOptions,
    ParticipantAction,
    PresenceUpdateEvent,
    WAMessage,
    WAMessageKey,
    WaMediaUploadFunction,
    WAPresence
} from '@socket/types'

export default makeWASocket
