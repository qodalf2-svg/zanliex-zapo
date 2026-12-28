import {
    isBotJid,
    isBroadcastJid,
    isGroupJid,
    isLidJid,
    isNewsletterJid,
    isStatusBroadcastJid,
    isUserJid,
    parseJidFull
} from '@protocol/jid'
import {
    findNodeChild,
    getNodeBytesContent,
    getNodeChildren,
    getNodeChildrenByTag,
    getNodeTextContent
} from '@transport/node/helpers'
import type { BinaryNode } from '@transport/types'

export interface FullJid {
    readonly user: string
    readonly server: string
    readonly device?: number
    readonly domainType?: number
}

export function jidDecode(jid?: string | null): FullJid | undefined {
    if (!jid) return undefined
    try {
        const parsed = parseJidFull(jid)
        const server = parsed.address.server ?? 's.whatsapp.net'
        return {
            user: parsed.address.user,
            server,
            ...(parsed.address.device > 0 ? { device: parsed.address.device } : {})
        }
    } catch {
        return undefined
    }
}

export function jidEncode(
    user: string | number | null | undefined,
    server: string,
    device?: number
): string {
    const base = user ? `${user}` : ''
    const dev = device !== undefined && device > 0 ? `:${device}` : ''
    return `${base}${dev}@${server}`
}

export function jidNormalizedUser(jid?: string | null): string {
    if (!jid) return ''
    const decoded = jidDecode(jid)
    if (!decoded) return jid
    const server = decoded.server === 'c.us' ? 's.whatsapp.net' : decoded.server
    return `${decoded.user}@${server}`
}

export function areJidsSameUser(jid1?: string | null, jid2?: string | null): boolean {
    if (!jid1 || !jid2) return false
    const a = jidDecode(jid1)
    const b = jidDecode(jid2)
    return a !== undefined && b !== undefined && a.user === b.user
}

export function isJidGroup(jid?: string | null): boolean {
    return typeof jid === 'string' && isGroupJid(jid)
}

export function isJidUser(jid?: string | null): boolean {
    return typeof jid === 'string' && isUserJid(jid)
}

export function isLidUser(jid?: string | null): boolean {
    return typeof jid === 'string' && isLidJid(jid)
}

export function isJidBroadcast(jid?: string | null): boolean {
    return typeof jid === 'string' && isBroadcastJid(jid)
}

export function isJidStatusBroadcast(jid?: string | null): boolean {
    return typeof jid === 'string' && isStatusBroadcastJid(jid)
}

export function isJidNewsletter(jid?: string | null): boolean {
    return typeof jid === 'string' && isNewsletterJid(jid)
}

export function isJidMetaAi(jid?: string | null): boolean {
    return typeof jid === 'string' && isBotJid(jid)
}

export function getBinaryNodeChild(
    node: BinaryNode | undefined,
    childTag: string
): BinaryNode | undefined {
    if (!node) return undefined
    return findNodeChild(node, childTag)
}

export function getBinaryNodeChildren(
    node: BinaryNode | undefined,
    childTag: string
): BinaryNode[] {
    if (!node) return []
    return [...getNodeChildrenByTag(node, childTag)]
}

export function getAllBinaryNodeChildren(node: BinaryNode | undefined): BinaryNode[] {
    if (!node) return []
    return [...getNodeChildren(node)]
}

export function getBinaryNodeChildBuffer(
    node: BinaryNode | undefined,
    childTag: string
): Buffer | undefined {
    const child = getBinaryNodeChild(node, childTag)
    if (!child) return undefined
    const bytes = getNodeBytesContent(child)
    return bytes ? Buffer.from(bytes) : undefined
}

export function getBinaryNodeChildString(
    node: BinaryNode | undefined,
    childTag: string
): string | undefined {
    const child = getBinaryNodeChild(node, childTag)
    if (!child) return undefined
    return getNodeTextContent(child)
}

export function getBinaryNodeChildUInt(
    node: BinaryNode | undefined,
    childTag: string,
    length: number
): number | undefined {
    const buff = getBinaryNodeChildBuffer(node, childTag)
    if (!buff || buff.length < length) return undefined
    let value = 0
    for (let i = 0; i < length; i += 1) {
        value = value * 256 + buff[i]
    }
    return value
}
