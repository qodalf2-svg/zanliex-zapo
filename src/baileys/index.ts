import { makeWASocket } from '@baileys/socket'

export {
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    makeInMemoryStore,
    useSingleFileAuthState,
    useSqliteAuthState,
    type BaileysInMemoryStore,
    type BaileysInMemoryStoreOptions,
    type UseSqliteAuthStateResult
} from '@baileys/auth'
export {
    Browsers,
    DisconnectReason,
    mapDisconnectStatusCode,
    proto,
    S_WHATSAPP_NET,
    WAMessageStatus,
    WAMessageStubType,
    type DisconnectReasonCode
} from '@baileys/constants'
export { translateAnyMessageContent, type TranslatedSendAction } from '@baileys/content'
export {
    bindBaileysEvents,
    createBaileysEventEmitter,
    credentialsToSocketUser,
    incomingEventToWAMessage
} from '@baileys/events'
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
} from '@baileys/jid'
export {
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
    resolveBaileysMediaInput
} from '@baileys/message'
export { createBaileysSocket, makeWASocket } from '@baileys/socket'
export type {
    AnyMessageContent,
    BaileysAuthState,
    BaileysButtonInput,
    BaileysCompatSocket,
    BaileysContact,
    BaileysEventEmitter,
    BaileysEventKey,
    BaileysEventMap,
    BaileysGroupMetadata,
    BaileysGroupParticipant,
    BaileysInteractiveButtonInput,
    BaileysLastDisconnect,
    BaileysListSection,
    BaileysMediaInput,
    BaileysMediaType,
    BaileysSocketConfig,
    BaileysSocketUser,
    BaileysUploadResult,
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
} from '@baileys/types'

export default makeWASocket
