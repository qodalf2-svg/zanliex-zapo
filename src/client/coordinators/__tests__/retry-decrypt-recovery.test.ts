import assert from 'node:assert/strict'
import test from 'node:test'

import { WaRetryCoordinator } from '@client/coordinators/WaRetryCoordinator'
import type { WaIncomingMessageEvent } from '@client/types'
import { createNoopLogger } from '@infra/log/types'
import { writeRandomPadMax16 } from '@message/encode/padding'
import { handleIncomingMessageAck } from '@message/primitives/incoming'
import type { PeerDataOperationRequester } from '@message/primitives/peer-data-operation'
import { proto, type Proto } from '@proto'
import { RETRY_REASON } from '@retry/constants'
import type {
    WaDecryptFailureEvent,
    WaDecryptGiveUpEvent,
    WaDecryptRecoveredEvent,
    WaDecryptRecoveryOptions,
    WaRetryDecryptFailureContext
} from '@retry/types'
import type { SignalAddress } from '@signal/types'
import { WaRetryMemoryStore } from '@store/memory/retry.store'
import type { BinaryNode } from '@transport/types'

interface RecoveryHarnessOptions {
    readonly decryptRecovery?: WaDecryptRecoveryOptions
    readonly resolvePeerAlternateUserJid?: (userJid: string) => Promise<string | null>
    readonly missingRegistration?: boolean
    readonly throwOnFailureListener?: boolean
    readonly withPlaceholderResend?: boolean
}

function createRecoveryHarness(options: RecoveryHarnessOptions = {}) {
    let nowMs = 1_700_000_000_000
    const sentNodes: BinaryNode[] = []
    const deletedSessions: string[] = []
    const deletedSenderKeys: Array<{ readonly target: SignalAddress; readonly groupId?: string }> =
        []
    const failureEvents: WaDecryptFailureEvent[] = []
    const recoveredEvents: WaDecryptRecoveredEvent[] = []
    const giveUpEvents: WaDecryptGiveUpEvent[] = []
    const emittedMessages: WaIncomingMessageEvent[] = []
    const placeholderResolvers: Array<
        (
            results: readonly Proto.Message.PeerDataOperationRequestResponseMessage.IPeerDataOperationResult[]
        ) => void
    > = []

    const peerDataOperation: PeerDataOperationRequester | undefined = options.withPlaceholderResend
        ? {
              request: async () =>
                  new Promise((resolve) => {
                      placeholderResolvers.push(resolve)
                  }),
              send: async () => ({ messageId: 'unused' })
          }
        : undefined

    const retryStore = new WaRetryMemoryStore(60_000)
    const coordinator = new WaRetryCoordinator({
        logger: createNoopLogger(),
        retryStore,
        signalStore: {
            getRegistrationInfo: async () =>
                options.missingRegistration
                    ? null
                    : {
                          registrationId: 1234,
                          identityKeyPair: {
                              pubKey: new Uint8Array(32).fill(1),
                              privKey: new Uint8Array(32).fill(2)
                          }
                      },
            getSignedPreKey: async () => ({
                keyId: 7,
                keyPair: {
                    pubKey: new Uint8Array(32).fill(3),
                    privKey: new Uint8Array(32).fill(4)
                },
                signature: new Uint8Array(64).fill(5)
            })
        } as never,
        preKeyStore: {
            getOrGenSinglePreKey: async () => ({
                keyId: 11,
                keyPair: {
                    pubKey: new Uint8Array(32).fill(6),
                    privKey: new Uint8Array(32).fill(7)
                }
            }),
            markKeyAsUploaded: async () => undefined
        } as never,
        sessionStore: {
            getSession: async () => null,
            deleteSession: async (address: SignalAddress) => {
                deletedSessions.push(`${address.user}|${address.server}|${address.device}`)
            }
        } as never,
        senderKeyStore: {
            deleteDeviceSenderKey: async (target: SignalAddress, groupId?: string) => {
                deletedSenderKeys.push({ target, groupId })
                return 1
            },
            markForgetSenderKey: async () => 1
        } as never,
        signalProtocol: {} as never,
        sessionResolver: {} as never,
        signalDeviceSync: {} as never,
        messageClient: {} as never,
        sendNode: async (node) => {
            sentNodes.push(node)
        },
        getCurrentCredentials: () =>
            ({
                meJid: '6281111111111:1@s.whatsapp.net',
                meLid: '100000000000001:1@lid'
            }) as never,
        peerDataOperation,
        emitIncomingMessage: (event) => emittedMessages.push(event),
        decryptRecovery: options.decryptRecovery,
        resolvePeerAlternateUserJid: options.resolvePeerAlternateUserJid,
        emitDecryptFailure: (event) => {
            failureEvents.push(event)
            if (options.throwOnFailureListener) {
                throw new Error('listener boom')
            }
        },
        emitDecryptRecovered: (event) => recoveredEvents.push(event),
        emitDecryptGiveUp: (event) => giveUpEvents.push(event),
        now: () => nowMs
    })

    const flush = async () => {
        for (let i = 0; i < 6; i += 1) {
            await new Promise<void>((resolve) => setImmediate(resolve))
        }
    }

    const flushPlaceholder = async () => {
        const internals = coordinator as unknown as {
            flushPlaceholderBatch: () => Promise<void>
        }
        await internals.flushPlaceholderBatch()
    }

    return {
        coordinator,
        sentNodes,
        deletedSessions,
        deletedSenderKeys,
        failureEvents,
        recoveredEvents,
        giveUpEvents,
        emittedMessages,
        advanceMs: (ms: number) => {
            nowMs += ms
        },
        flush,
        flushPlaceholder,
        resolveNextPlaceholder: (
            results: readonly Proto.Message.PeerDataOperationRequestResponseMessage.IPeerDataOperationResult[]
        ) => {
            const resolver = placeholderResolvers.shift()
            if (!resolver) {
                throw new Error('no pending placeholder resend request')
            }
            resolver(results)
        }
    }
}

function makeDirectFailure(
    stanzaId: string,
    from = '200000000000002:2@lid',
    extraAttrs: Record<string, string> = {}
): WaRetryDecryptFailureContext {
    return {
        messageNode: {
            tag: 'message',
            attrs: { id: stanzaId, from, type: 'text', ...extraAttrs }
        },
        stanzaId,
        from,
        encType: 'msg'
    }
}

function makeGroupSkmsgFailure(
    stanzaId: string,
    groupJid = '120363000000000000@g.us',
    participant = '200000000000002:3@lid'
): WaRetryDecryptFailureContext {
    return {
        messageNode: {
            tag: 'message',
            attrs: { id: stanzaId, from: groupJid, participant, type: 'text' }
        },
        stanzaId,
        from: groupJid,
        participant,
        encType: 'skmsg'
    }
}

test('1:1 corrupted decrypt resets primary and alternate LID/PN sessions on keyed retry', async () => {
    const h = createRecoveryHarness({
        resolvePeerAlternateUserJid: async (userJid) =>
            userJid === '200000000000002@lid' ? '6289999999999@s.whatsapp.net' : null
    })

    await h.coordinator.onDecryptFailure(makeDirectFailure('m-direct-1'), new Error('Invalid MAC'))
    await h.flush()

    assert.equal(h.deletedSessions.length, 0)
    assert.equal(h.deletedSenderKeys.length, 0)
    assert.equal(h.failureEvents.length, 1)
    assert.equal(h.failureEvents[0].scope, 'direct')
    assert.equal(h.failureEvents[0].action, 'retry_receipt')
    assert.equal(h.failureEvents[0].sessionReset, false)
    assert.equal(h.failureEvents[0].reasonCode, RETRY_REASON.SignalErrorBadMac)
    assert.equal(h.failureEvents[0].reasonName, 'SignalErrorBadMac')

    await h.coordinator.onDecryptFailure(makeDirectFailure('m-direct-1'), new Error('Invalid MAC'))
    await h.flush()

    assert.deepEqual(h.deletedSessions, [
        '200000000000002|lid|2',
        '200000000000002|lid_pq|2',
        '6289999999999|s.whatsapp.net|2'
    ])
    assert.equal(h.deletedSenderKeys.length, 0)
    assert.equal(h.failureEvents.length, 2)
    assert.equal(h.failureEvents[1].action, 'session_reset_and_retry')
    assert.equal(h.failureEvents[1].sessionReset, true)
    assert.equal(h.failureEvents[1].retryCount, 2)
    const retryReceipts = h.sentNodes.filter((n) => n.tag === 'receipt')
    assert.equal(retryReceipts.length, 2)
    assert.equal(
        (retryReceipts[1].content as BinaryNode[]).some((c) => c.tag === 'keys'),
        true
    )
})

test('group skmsg BadMac resets only local sender key and never deletes 1:1 session', async () => {
    const h = createRecoveryHarness()

    await h.coordinator.onDecryptFailure(
        makeGroupSkmsgFailure('m-grp-1'),
        new Error('invalid message mac')
    )
    await h.flush()

    assert.equal(h.deletedSessions.length, 0)
    assert.equal(h.deletedSenderKeys.length, 1)
    assert.equal(h.deletedSenderKeys[0].groupId, '120363000000000000@g.us')
    assert.deepEqual(h.deletedSenderKeys[0].target, {
        user: '200000000000002',
        server: 'lid',
        device: 3
    })
    assert.equal(h.failureEvents.length, 1)
    assert.equal(h.failureEvents[0].scope, 'group')
    assert.equal(h.failureEvents[0].encType, 'skmsg')
    assert.equal(h.failureEvents[0].action, 'sender_key_reset_and_retry')
    assert.equal(h.failureEvents[0].sessionReset, true)
})

test('group pkmsg wrapper failure resets 1:1 participant session at retry 2 without touching sender key', async () => {
    const h = createRecoveryHarness()
    const ctx: WaRetryDecryptFailureContext = {
        messageNode: {
            tag: 'message',
            attrs: {
                id: 'm-grp-pk',
                from: '120363000000000000@g.us',
                participant: '200000000000002:4@lid',
                participant_pn: '6288888888888@s.whatsapp.net'
            }
        },
        stanzaId: 'm-grp-pk',
        from: '120363000000000000@g.us',
        participant: '200000000000002:4@lid',
        encType: 'pkmsg'
    }

    await h.coordinator.onDecryptFailure(ctx, new Error('invalid session'))
    await h.flush()
    assert.equal(h.deletedSessions.length, 0)

    await h.coordinator.onDecryptFailure(ctx, new Error('invalid session'))
    await h.flush()
    assert.equal(h.deletedSenderKeys.length, 0)
    assert.deepEqual(h.deletedSessions, [
        '200000000000002|lid|4',
        '200000000000002|lid_pq|4',
        '6288888888888|s.whatsapp.net|4'
    ])
    assert.equal(h.failureEvents[1].action, 'session_reset_and_retry')
})

test('per-peer cooldown suppresses burst storms, isolates other peers, and resets on decrypt success', async () => {
    const h = createRecoveryHarness({
        decryptRecovery: {
            peerBurstThreshold: 2,
            peerBurstWindowMs: 10_000,
            peerCooldownMs: 15_000
        }
    })

    await h.coordinator.onDecryptFailure(makeDirectFailure('b-1'), new Error('no session'))
    await h.flush()
    await h.coordinator.onDecryptFailure(makeDirectFailure('b-2'), new Error('no session'))
    await h.flush()
    await h.coordinator.onDecryptFailure(makeDirectFailure('b-3'), new Error('no session'))
    await h.flush()

    assert.equal(h.failureEvents.length, 3)
    assert.equal(h.failureEvents[0].action, 'retry_receipt')
    assert.equal(h.failureEvents[1].action, 'retry_receipt')
    assert.equal(h.failureEvents[2].action, 'cooldown_suppressed')
    assert.equal(h.failureEvents[2].cooldownRemainingMs, 15_000)

    const receipts = h.sentNodes.filter((n) => n.tag === 'receipt')
    const acks = h.sentNodes.filter((n) => n.tag === 'ack')
    assert.equal(receipts.length, 2)
    assert.equal(acks.length, 3)

    await h.coordinator.onDecryptFailure(
        makeDirectFailure('other-1', '300000000000003:1@lid'),
        new Error('no session')
    )
    await h.flush()
    assert.equal(h.failureEvents[3].action, 'retry_receipt')

    h.advanceMs(2_500)
    h.coordinator.onDecryptSuccess({
        stanzaId: 'b-1',
        from: '200000000000002:2@lid',
        encType: 'pkmsg'
    })
    assert.equal(h.recoveredEvents.length, 1)
    assert.equal(h.recoveredEvents[0].stanzaId, 'b-1')
    assert.equal(h.recoveredEvents[0].via, 'retry_resend')
    assert.equal(h.recoveredEvents[0].attempts, 1)
    assert.equal(h.recoveredEvents[0].elapsedMs, 2_500)
    assert.equal(h.recoveredEvents[0].lastReasonCode, RETRY_REASON.SignalErrorNoSession)

    await h.coordinator.onDecryptFailure(makeDirectFailure('b-4'), new Error('no session'))
    await h.flush()
    assert.equal(h.failureEvents[4].action, 'retry_receipt')
})

test('cooldown expires automatically after peerCooldownMs elapses', async () => {
    const h = createRecoveryHarness({
        decryptRecovery: {
            peerBurstThreshold: 1,
            peerBurstWindowMs: 5_000,
            peerCooldownMs: 10_000
        }
    })

    await h.coordinator.onDecryptFailure(makeDirectFailure('c-1'), new Error('invalid mac'))
    await h.flush()
    await h.coordinator.onDecryptFailure(makeDirectFailure('c-2'), new Error('invalid mac'))
    await h.flush()
    assert.equal(h.failureEvents[1].action, 'cooldown_suppressed')

    h.advanceMs(10_001)
    await h.coordinator.onDecryptFailure(makeDirectFailure('c-3'), new Error('invalid mac'))
    await h.flush()
    assert.equal(h.failureEvents[2].action, 'retry_receipt')
})

test('cooldown starts a fresh burst window even when peerCooldownMs < peerBurstWindowMs', async () => {
    const h = createRecoveryHarness({
        decryptRecovery: {
            peerBurstThreshold: 1,
            peerBurstWindowMs: 10_000,
            peerCooldownMs: 2_000
        }
    })

    await h.coordinator.onDecryptFailure(makeDirectFailure('s-1'), new Error('invalid mac'))
    await h.flush()
    assert.equal(h.failureEvents[0].action, 'retry_receipt')

    await h.coordinator.onDecryptFailure(makeDirectFailure('s-1'), new Error('invalid mac'))
    await h.flush()
    assert.equal(h.failureEvents[1].action, 'cooldown_suppressed')

    h.advanceMs(2_001)
    await h.coordinator.onDecryptFailure(makeDirectFailure('s-2'), new Error('invalid mac'))
    await h.flush()
    assert.equal(h.failureEvents[2].action, 'retry_receipt')

    h.coordinator.onDecryptSuccess({
        stanzaId: 's-1',
        from: '200000000000002:2@lid',
        encType: 'msg'
    })
    assert.equal(h.recoveredEvents.length, 1)
    assert.equal(h.recoveredEvents[0].attempts, 1)
})

test('exceeding MAX_RETRY_ATTEMPTS and missing registration emit decrypt_giveup', async () => {
    const h = createRecoveryHarness({ decryptRecovery: { peerCooldownMs: 0 } })
    for (let i = 0; i < 6; i += 1) {
        await h.coordinator.onDecryptFailure(makeDirectFailure('m-max'), new Error('invalid mac'))
        await h.flush()
    }

    assert.equal(h.giveUpEvents.length, 1)
    assert.equal(h.giveUpEvents[0].stanzaId, 'm-max')
    assert.equal(h.giveUpEvents[0].cause, 'max_retries')
    assert.equal(h.giveUpEvents[0].retryCount, 6)
    assert.equal(h.failureEvents[h.failureEvents.length - 1].action, 'give_up')

    const noReg = createRecoveryHarness({ missingRegistration: true })
    await noReg.coordinator.onDecryptFailure(makeDirectFailure('m-noreg'), new Error('no session'))
    await noReg.flush()
    assert.equal(noReg.giveUpEvents.length, 1)
    assert.equal(noReg.giveUpEvents[0].cause, 'missing_registration')
})

test('autoResetCorruptedState=false skips session and sender-key deletion', async () => {
    const h = createRecoveryHarness({
        decryptRecovery: { autoResetCorruptedState: false }
    })

    await h.coordinator.onDecryptFailure(
        makeGroupSkmsgFailure('m-noreset-g'),
        new Error('invalid message mac')
    )
    await h.flush()
    await h.coordinator.onDecryptFailure(makeDirectFailure('m-noreset-d'), new Error('invalid mac'))
    await h.flush()
    await h.coordinator.onDecryptFailure(makeDirectFailure('m-noreset-d'), new Error('invalid mac'))
    await h.flush()

    assert.equal(h.deletedSessions.length, 0)
    assert.equal(h.deletedSenderKeys.length, 0)
    assert.equal(h.failureEvents[2].action, 'retry_receipt_with_keys')
    assert.equal(h.failureEvents[2].sessionReset, false)
})

test('placeholder resend emits decrypt_recovered with via=placeholder_resend', async () => {
    const h = createRecoveryHarness({
        decryptRecovery: { peerCooldownMs: 0 },
        withPlaceholderResend: true
    })

    for (let i = 0; i < 4; i += 1) {
        await h.coordinator.onDecryptFailure(makeDirectFailure('m-ph-1'), new Error('no session'))
        await h.flush()
    }
    assert.equal(h.failureEvents[3].action, 'placeholder_resend')

    h.advanceMs(4_000)
    const flushPromise = h.flushPlaceholder()
    const bytes = proto.WebMessageInfo.encode({
        key: { id: 'm-ph-1', remoteJid: '200000000000002@lid', fromMe: false },
        messageTimestamp: 1_700_000_000,
        message: { conversation: 'recovered via placeholder' }
    }).finish()
    h.resolveNextPlaceholder([{ placeholderMessageResendResponse: { webMessageInfoBytes: bytes } }])
    await flushPromise

    assert.equal(h.emittedMessages.length, 1)
    assert.equal(h.recoveredEvents.length, 1)
    assert.equal(h.recoveredEvents[0].stanzaId, 'm-ph-1')
    assert.equal(h.recoveredEvents[0].via, 'placeholder_resend')
    assert.equal(h.recoveredEvents[0].attempts, 4)
    assert.equal(h.recoveredEvents[0].elapsedMs, 4_000)
})

test('handleIncomingMessageAck wires decrypt failure -> resend success -> decrypt_recovered end-to-end', async () => {
    const h = createRecoveryHarness({ throwOnFailureListener: true })
    const plaintext = await writeRandomPadMax16(
        proto.Message.encode({ conversation: 'hello again' }).finish()
    )
    let attempt = 0
    const ackOptions: Parameters<typeof handleIncomingMessageAck>[1] = {
        logger: createNoopLogger(),
        sendNode: async (node) => {
            h.sentNodes.push(node)
        },
        signalProtocol: {
            decryptMessage: async () => {
                attempt += 1
                if (attempt === 1) {
                    throw new Error('invalid message mac')
                }
                return plaintext
            }
        } as never,
        onDecryptFailure: (context, error) => h.coordinator.onDecryptFailure(context, error),
        onDecryptSuccess: (context) => h.coordinator.onDecryptSuccess(context),
        emitIncomingMessage: (event) => h.emittedMessages.push(event)
    }

    const inboundNode: BinaryNode = {
        tag: 'message',
        attrs: { id: 'm-e2e-1', from: '200000000000002:2@lid', type: 'text' },
        content: [{ tag: 'enc', attrs: { type: 'msg', v: '2' }, content: new Uint8Array([1, 2]) }]
    }

    await handleIncomingMessageAck(inboundNode, ackOptions)
    await h.flush()

    assert.equal(h.failureEvents.length, 1)
    assert.equal(h.failureEvents[0].encType, 'msg')
    assert.equal(
        h.sentNodes.some((n) => n.tag === 'ack'),
        true
    )

    h.advanceMs(1_200)
    await handleIncomingMessageAck(inboundNode, ackOptions)

    assert.equal(h.emittedMessages.length, 1)
    assert.equal(h.recoveredEvents.length, 1)
    assert.equal(h.recoveredEvents[0].stanzaId, 'm-e2e-1')
    assert.equal(h.recoveredEvents[0].via, 'retry_resend')
    assert.equal(h.recoveredEvents[0].elapsedMs, 1_200)
})
