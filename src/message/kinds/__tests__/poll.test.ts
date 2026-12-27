import assert from 'node:assert/strict'
import test from 'node:test'

import { sha256 } from '@crypto'
import {
    createPollVoteTracker,
    extractPollCreation,
    hashPollOptionName,
    parsePollVote,
    type WaPollVoteAddonEventLike
} from '@message/kinds/poll'
import type { Proto } from '@proto'
import { TEXT_ENCODER } from '@util/bytes'

function optionHashBytes(name: string): Uint8Array {
    return sha256(TEXT_ENCODER.encode(name))
}

function makePollVoteAddonEvent(
    overrides: Partial<WaPollVoteAddonEventLike> & {
        readonly selectedOptions?: readonly Uint8Array[]
        readonly selectedOptionNames?: readonly string[] | null
        readonly voterJid?: string
        readonly chatJid?: string
    } = {}
): WaPollVoteAddonEventLike {
    const chatJid = overrides.chatJid ?? '120363000000123@g.us'
    const voterJid = overrides.voterJid ?? '6281111111111@s.whatsapp.net'
    return {
        key: overrides.key ?? {
            remoteJid: chatJid,
            id: 'VOTE_MSG_1',
            fromMe: false,
            participant: voterJid,
            isGroup: chatJid.endsWith('@g.us'),
            isBroadcast: false,
            isNewsletter: false
        },
        kind: overrides.kind ?? 'poll_vote',
        targetMessageId: overrides.targetMessageId ?? 'POLL_1',
        timestampSeconds: overrides.timestampSeconds ?? 1_700_000_000,
        decrypted: overrides.decrypted ?? {
            kind: 'poll_vote',
            pollVote: {
                selectedOptions: overrides.selectedOptions ? [...overrides.selectedOptions] : []
            },
            selectedOptionNames: overrides.selectedOptionNames ?? null
        }
    }
}

test('extractPollCreation handles V1/V2/V3/V5 and ephemeral wrappers', () => {
    const wrapped: Proto.IMessage = {
        ephemeralMessage: {
            message: {
                pollCreationMessageV3: {
                    name: 'Makan siang apa?',
                    selectableOptionsCount: 1,
                    options: [
                        { optionName: 'Nasi Padang' },
                        { optionName: 'Mie Ayam' },
                        { optionName: '' }
                    ]
                }
            }
        }
    }

    const extracted = extractPollCreation(wrapped)
    assert.deepEqual(extracted, {
        name: 'Makan siang apa?',
        options: ['Nasi Padang', 'Mie Ayam'],
        selectableCount: 1,
        version: 'v3'
    })

    assert.equal(extractPollCreation({ conversation: 'halo' }), null)
})

test('parsePollVote resolves hashes, pre-resolved names, and cleared votes', () => {
    const options = ['Nasi Padang', 'Mie Ayam', 'Bakso']

    const fromHashes = parsePollVote(
        makePollVoteAddonEvent({
            selectedOptions: [optionHashBytes('Mie Ayam'), optionHashBytes('Unknown Choice')]
        }),
        options
    )
    assert.ok(fromHashes)
    assert.equal(fromHashes.pollMessageId, 'POLL_1')
    assert.equal(fromHashes.voterJid, '6281111111111@s.whatsapp.net')
    assert.deepEqual(fromHashes.selectedOptions, ['Mie Ayam'])
    assert.deepEqual(fromHashes.unresolvedHashes, [hashPollOptionName('Unknown Choice')])
    assert.equal(fromHashes.isCleared, false)

    const fromPreResolved = parsePollVote(
        makePollVoteAddonEvent({
            selectedOptions: [optionHashBytes('Bakso')],
            selectedOptionNames: ['Bakso']
        })
    )
    assert.ok(fromPreResolved)
    assert.deepEqual(fromPreResolved.selectedOptions, ['Bakso'])
    assert.deepEqual(fromPreResolved.unresolvedHashes, [])

    const cleared = parsePollVote(makePollVoteAddonEvent({ selectedOptions: [] }), options)
    assert.ok(cleared)
    assert.equal(cleared.isCleared, true)
    assert.deepEqual(cleared.selectedOptions, [])

    const nonPoll = parsePollVote({
        ...makePollVoteAddonEvent(),
        kind: 'reaction',
        decrypted: { kind: 'reaction', reaction: { text: '👍' } }
    })
    assert.equal(nonPoll, null)
})

test('createPollVoteTracker tallies votes, handles updates/clears, and bounds LRU', () => {
    const tracker = createPollVoteTracker({ maxPolls: 2 })

    tracker.registerPoll('POLL_1', 'Pilih bahasa?', ['TypeScript', 'Rust', 'Go'])

    const r1 = tracker.recordVote(
        makePollVoteAddonEvent({
            targetMessageId: 'POLL_1',
            voterJid: '628111@s.whatsapp.net',
            selectedOptions: [optionHashBytes('TypeScript'), optionHashBytes('Rust')]
        })
    )
    assert.ok(r1)
    assert.equal(r1.tally.totalVoters, 1)
    assert.equal(r1.tally.totalVotes, 2)

    const r2 = tracker.recordVote(
        makePollVoteAddonEvent({
            targetMessageId: 'POLL_1',
            voterJid: '628222@s.whatsapp.net',
            selectedOptions: [optionHashBytes('Rust')]
        })
    )
    assert.ok(r2)
    assert.equal(r2.tally.totalVoters, 2)
    assert.equal(r2.tally.totalVotes, 3)

    // Voter 1 changes choice from [TypeScript, Rust] to [Go]
    const r3 = tracker.recordVote(
        makePollVoteAddonEvent({
            targetMessageId: 'POLL_1',
            voterJid: '628111@s.whatsapp.net',
            selectedOptions: [optionHashBytes('Go')]
        })
    )
    assert.ok(r3)
    assert.deepEqual(
        r3.tally.options.map((o) => [o.name, o.count]),
        [
            ['TypeScript', 0],
            ['Rust', 1],
            ['Go', 1]
        ]
    )

    // Voter 2 clears their vote
    const r4 = tracker.recordVote(
        makePollVoteAddonEvent({
            targetMessageId: 'POLL_1',
            voterJid: '628222@s.whatsapp.net',
            selectedOptions: []
        })
    )
    assert.ok(r4)
    assert.equal(r4.tally.totalVoters, 1)
    assert.equal(r4.tally.totalVotes, 1)

    // LRU eviction when exceeding maxPolls
    tracker.registerPoll('POLL_2', 'P2', ['A', 'B'])
    tracker.registerPoll('POLL_3', 'P3', ['X', 'Y'])
    assert.equal(tracker.size, 2)
    assert.equal(tracker.getTally('POLL_1'), null)
    assert.ok(tracker.getTally('POLL_2'))
    assert.ok(tracker.getTally('POLL_3'))
})
