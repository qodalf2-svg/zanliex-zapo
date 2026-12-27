import type {
    WaAppStateMutationCoordinator,
    WaSetStatusPrivacyInput
} from '@client/coordinators/WaAppStateMutationCoordinator'
import type { WaSendMessageOptions } from '@client/types'
import { applyContextInfo } from '@message/context-info'
import type {
    WaMessageBuildResult,
    WaMessagePublishResult,
    WaSendMediaMessage,
    WaSendMessageContent
} from '@message/types'
import { proto, type Proto } from '@proto'
import { WA_DEFAULTS } from '@protocol/defaults'
import { isGroupJid, isLidJid, isUserJid, normalizeRecipientJid } from '@protocol/jid'
import type { WaStatusDistributionSetting } from '@protocol/status'
import { mergeMetaNodeAttrs } from '@transport/node/builders/message'
import type { BinaryNode } from '@transport/types'

export interface WaStatusCoordinatorOptions {
    readonly appStateMutations: WaAppStateMutationCoordinator
    readonly buildMessageContent: (
        content: WaSendMessageContent,
        ctx?: { readonly to: string }
    ) => Promise<WaMessageBuildResult>
    readonly publishStatusMessage: (input: {
        readonly message: Proto.IMessage
        readonly recipients: readonly string[]
        readonly statusSetting?: WaStatusDistributionSetting
        readonly options?: WaSendMessageOptions
    }) => Promise<WaMessagePublishResult>
    readonly sendMessage?: (
        to: string,
        content: WaSendMessageContent,
        options?: WaSendMessageOptions
    ) => Promise<WaMessagePublishResult>
}

/**
 * Audience marker for a status. Both variants render with the purple
 * audience ring in receiving clients; `custom-list` additionally shows the
 * list name and emoji to viewers. The marker travels in the message's
 * `contextInfo.statusAudienceMetadata` - it labels the status, it does not
 * restrict delivery. The recipient list stays the caller's responsibility.
 */
export type WaStatusAudience =
    | { readonly type: 'close-friends' }
    | {
          readonly type: 'custom-list'
          /** List name shown to viewers, for example `Family`. */
          readonly name: string
          /** Single emoji shown next to the list name, for example `🏠`. */
          readonly emoji: string
      }

/** One status-mention notice that could not be delivered after the status published. */
export interface WaStatusMentionFailure {
    readonly jid: string
    readonly error: string
}

/**
 * Result of a status publish. `mentionFailures` is present only when
 * `mentionedUsers` was given and at least one mention notice failed; the
 * status itself still published.
 */
export interface WaSendStatusResult extends WaMessagePublishResult {
    readonly mentionFailures?: readonly WaStatusMentionFailure[]
}

export interface WaSendStatusInput {
    readonly content: WaSendMessageContent
    readonly recipients: readonly string[]
    readonly statusSetting?: WaStatusDistributionSetting
    /** Audience marker; omit for a plain status. */
    readonly audience?: WaStatusAudience
    /**
     * Contacts or groups to mention in this status. Each target gets a
     * status-mention notice after the status publishes. Validated and
     * deduplicated before anything is sent.
     */
    readonly mentionedUsers?: readonly string[]
    readonly options?: WaSendMessageOptions
}

/** Text group status, styled like a personal text status. */
export interface WaGroupStatusTextContent {
    readonly type: 'text'
    readonly text: string
    /** Background color as a packed ARGB value (`0xAARRGGBB`). */
    readonly backgroundArgb?: number
    /** Text color as a packed ARGB value (`0xAARRGGBB`). */
    readonly textArgb?: number
    readonly font?: Proto.Message.ExtendedTextMessage.FontType
}

/**
 * Content accepted by {@link WaStatusCoordinator.sendGroupStatus}: styled
 * text, or the typed image/video/audio media shapes (audio with `ptt: true`
 * posts a voice-note status). Media is encrypted and uploaded exactly like a
 * group message send.
 */
export type WaGroupStatusContent =
    | WaGroupStatusTextContent
    | Extract<WaSendMediaMessage, { readonly type: 'image' | 'video' | 'audio' }>

export interface WaSendGroupStatusOptions extends WaSendMessageOptions {
    /** Audience marker; omit for a plain group status (green ring). */
    readonly audience?: WaStatusAudience
    /**
     * Contacts or groups to mention in this status. Each target gets a
     * status-mention notice after the status publishes. Validated and
     * deduplicated before anything is sent.
     */
    readonly mentionedUsers?: readonly string[]
}

function buildAudienceMetadata(
    audience: WaStatusAudience | undefined
): Proto.ContextInfo.IStatusAudienceMetadata | undefined {
    if (!audience) return undefined
    if (audience.type === 'close-friends') {
        return {
            audienceType: proto.ContextInfo.StatusAudienceMetadata.AudienceType.CLOSE_FRIENDS
        }
    }
    if (!audience.name.trim() || !audience.emoji.trim()) {
        throw new Error('custom-list status audience requires a name and an emoji')
    }
    return {
        audienceType: proto.ContextInfo.StatusAudienceMetadata.AudienceType.CUSTOM_LIST,
        listName: audience.name,
        listEmoji: audience.emoji
    }
}

function normalizeMentionedUsers(mentionedUsers: readonly string[] | undefined): readonly string[] {
    if (!mentionedUsers || mentionedUsers.length === 0) return []
    const seen = new Set<string>()
    const normalized: string[] = []
    for (const entry of mentionedUsers) {
        const jid = normalizeRecipientJid(entry)
        if (!isUserJid(jid) && !isLidJid(jid) && !isGroupJid(jid)) {
            throw new Error(`mentionedUsers requires user or group jids: ${entry}`)
        }
        if (seen.has(jid)) continue
        seen.add(jid)
        normalized.push(jid)
    }
    return normalized
}

function buildMentionedUsersNode(mentionedUsers: readonly string[]): BinaryNode {
    return {
        tag: 'meta',
        attrs: {},
        content: [
            {
                tag: 'mentioned_users',
                attrs: {},
                content: mentionedUsers.map((jid) => ({ tag: 'to', attrs: { jid } }))
            }
        ]
    }
}

function buildGroupStatusTextMessage(content: WaGroupStatusTextContent): Proto.IMessage {
    if (typeof content.text !== 'string' || !content.text.trim()) {
        throw new Error('sendGroupStatus text requires non-empty text')
    }
    return {
        extendedTextMessage: {
            text: content.text,
            backgroundArgb: content.backgroundArgb,
            textArgb: content.textArgb,
            font: content.font
        }
    }
}

/**
 * Coordinates the status surface: distribution privacy, per-contact mute,
 * personal status send/revoke, and group status. Accessed via
 * {@link WaClient.status}.
 */
export interface WaStatusCoordinator {
    /** Updates the account-wide status privacy setting (see {@link WaSetStatusPrivacyInput}). */
    readonly setPrivacy: (input: WaSetStatusPrivacyInput) => Promise<void>
    /** Mutes or unmutes a specific contact's status broadcasts. */
    readonly setUserMuted: (jid: string, muted: boolean) => Promise<void>
    /** Publishes a status broadcast to the given recipients. */
    readonly send: (input: WaSendStatusInput) => Promise<WaSendStatusResult>
    /** Revokes a previously-published status broadcast. */
    readonly revokeStatus: (input: {
        readonly messageId: string
        readonly recipients: readonly string[]
        readonly statusSetting?: WaStatusDistributionSetting
        readonly options?: WaSendMessageOptions
    }) => Promise<WaMessagePublishResult>
    /**
     * Posts a status inside a group. Only that group's members see it and it
     * expires after 24 hours, like a personal status. On the wire it is a
     * regular group message wrapped in `groupStatusMessageV2`, with
     * `contextInfo.isGroupStatus` on the inner message and a
     * `<meta is_group_status="true"/>` stanza node.
     *
     * With `options.audience` set, the status carries the audience marker
     * (purple ring, plus list name/emoji for a custom list). The personal
     * status `status_setting` stanza attribute must never ride a group
     * stanza: the server nacks it with error 479 (SMAX_INVALID).
     *
     * @throws when `groupJid` is not a group JID, a custom-list audience is
     * missing its name/emoji, or a mentioned user is not a user/group JID.
     * @example
     * ```ts
     * await client.status.sendGroupStatus(groupJid, {
     *     type: 'text',
     *     text: 'hello group',
     *     backgroundArgb: 0xff128c7e
     * })
     * await client.status.sendGroupStatus(
     *     groupJid,
     *     { type: 'image', media: photoBytes, mimetype: 'image/jpeg', caption: 'hi' },
     *     { audience: { type: 'custom-list', name: 'Family', emoji: '🏠' } }
     * )
     * ```
     */
    readonly sendGroupStatus: (
        groupJid: string,
        content: WaGroupStatusContent,
        options?: WaSendGroupStatusOptions
    ) => Promise<WaSendStatusResult>
}

/** Builds a {@link WaStatusCoordinator} from its dependencies. */
export function createStatusCoordinator(options: WaStatusCoordinatorOptions): WaStatusCoordinator {
    const sendMentionNotices = async (
        statusId: string,
        sourceRemoteJid: string,
        mentionedUsers: readonly string[]
    ): Promise<readonly WaStatusMentionFailure[]> => {
        const failures: WaStatusMentionFailure[] = []
        for (const targetJid of mentionedUsers) {
            const isGroup = isGroupJid(targetJid)
            const inner = {
                message: {
                    protocolMessage: {
                        key: {
                            remoteJid: sourceRemoteJid,
                            fromMe: true,
                            id: statusId
                        },
                        type: proto.Message.ProtocolMessage.Type.STATUS_MENTION_MESSAGE
                    }
                }
            }
            try {
                if (!options.sendMessage)
                    throw new Error('status mentions require a message sender')
                await options.sendMessage(
                    targetJid,
                    isGroup
                        ? { groupStatusMentionMessage: inner }
                        : { statusMentionMessage: inner },
                    {
                        customNodes: [
                            {
                                tag: 'meta',
                                attrs: isGroup
                                    ? { is_group_status_mention: 'true' }
                                    : { is_status_mention: 'true' }
                            }
                        ]
                    }
                )
            } catch (error) {
                failures.push({
                    jid: targetJid,
                    error: error instanceof Error ? error.message : String(error)
                })
            }
        }
        return failures
    }

    const withMentionFailures = async (
        published: WaMessagePublishResult,
        upload: WaMessageBuildResult['upload'],
        sourceRemoteJid: string,
        mentionedUsers: readonly string[]
    ): Promise<WaSendStatusResult> => {
        const result: WaSendStatusResult = upload ? { ...published, upload } : published
        if (mentionedUsers.length === 0) return result
        const mentionFailures = await sendMentionNotices(
            published.id,
            sourceRemoteJid,
            mentionedUsers
        )
        return mentionFailures.length > 0 ? { ...result, mentionFailures } : result
    }

    return {
        setPrivacy: (input) => options.appStateMutations.setStatusPrivacy(input),
        setUserMuted: (jid, muted) => options.appStateMutations.setUserStatusMute(jid, muted),
        send: async (input) => {
            const audienceMetadata = buildAudienceMetadata(input.audience)
            const mentionedUsers = normalizeMentionedUsers(input.mentionedUsers)
            const built = await options.buildMessageContent(input.content)
            const converted =
                built.message.conversation && !built.message.extendedTextMessage
                    ? {
                          ...built.message,
                          conversation: null,
                          extendedTextMessage: {
                              text: built.message.conversation
                          }
                      }
                    : built.message
            const message = audienceMetadata
                ? applyContextInfo(converted, {
                      raw: { statusAudienceMetadata: audienceMetadata }
                  })
                : converted
            const customNodes =
                mentionedUsers.length > 0
                    ? mergeMetaNodeAttrs(
                          [
                              ...(input.options?.customNodes ?? []),
                              buildMentionedUsersNode(mentionedUsers)
                          ],
                          {}
                      )
                    : input.options?.customNodes
            const published = await options.publishStatusMessage({
                message,
                recipients: input.recipients,
                statusSetting: input.statusSetting,
                options: customNodes ? { ...input.options, customNodes } : input.options
            })
            return withMentionFailures(
                published,
                built.upload,
                WA_DEFAULTS.STATUS_BROADCAST_JID,
                mentionedUsers
            )
        },
        revokeStatus: async (input) => {
            const message: Proto.IMessage = {
                protocolMessage: {
                    type: proto.Message.ProtocolMessage.Type.REVOKE,
                    key: {
                        remoteJid: WA_DEFAULTS.STATUS_BROADCAST_JID,
                        fromMe: true,
                        id: input.messageId
                    }
                }
            }
            return options.publishStatusMessage({
                message,
                recipients: input.recipients,
                statusSetting: input.statusSetting,
                options: input.options
            })
        },
        sendGroupStatus: async (groupJid, content, sendOptions) => {
            const recipientJid = normalizeRecipientJid(groupJid)
            if (!isGroupJid(recipientJid)) {
                throw new Error(`sendGroupStatus requires a group jid: ${recipientJid}`)
            }
            if (!options.sendMessage) throw new Error('sendGroupStatus requires a message sender')
            const audienceMetadata = buildAudienceMetadata(sendOptions?.audience)
            const mentionedUsers = normalizeMentionedUsers(sendOptions?.mentionedUsers)
            const built: WaMessageBuildResult =
                content.type === 'text'
                    ? { message: buildGroupStatusTextMessage(content) }
                    : await options.buildMessageContent(content, { to: recipientJid })
            const inner = applyContextInfo(built.message, {
                raw: {
                    isGroupStatus: true,
                    ...(audienceMetadata ? { statusAudienceMetadata: audienceMetadata } : {})
                }
            })
            const restOptions: WaSendMessageOptions = { ...sendOptions }
            delete (restOptions as Record<string, unknown>).audience
            delete (restOptions as Record<string, unknown>).mentionedUsers
            const nodesToMerge: BinaryNode[] = [...(restOptions.customNodes ?? [])]
            if (mentionedUsers.length > 0) {
                nodesToMerge.push(buildMentionedUsersNode(mentionedUsers))
            }
            const published = await options.sendMessage(
                recipientJid,
                { groupStatusMessageV2: { message: inner } },
                {
                    ...restOptions,
                    disableGroupEphemeralAutoInject: true,
                    customNodes: mergeMetaNodeAttrs(nodesToMerge, { is_group_status: 'true' })
                }
            )
            return withMentionFailures(published, built.upload, recipientJid, mentionedUsers)
        }
    }
}
