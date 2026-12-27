import { unwrapMessage } from '@message/encode/content'
import type { Proto } from '@proto'

export type WaInteractiveResponseKind = 'native_flow' | 'button' | 'template' | 'list'

export interface WaInteractiveResponse {
    readonly kind: WaInteractiveResponseKind
    readonly id: string
    readonly text?: string
    readonly name?: string
    readonly params?: Readonly<Record<string, unknown>>
    readonly paramsJson?: string
    readonly selectedIndex?: number
    readonly selectedCarouselCardIndex?: number
}

export type WaInteractiveResponseSource =
    | Proto.IMessage
    | { readonly message?: Proto.IMessage | null }
    | null
    | undefined

function unwrapResponseMessage(source: WaInteractiveResponseSource): Proto.IMessage | null {
    if (!source || typeof source !== 'object') {
        return null
    }
    const root: Proto.IMessage | null | undefined =
        'message' in source ? source.message : (source as Proto.IMessage)
    if (!root) {
        return null
    }
    let current = unwrapMessage(root)
    for (let depth = 0; depth < 8; depth += 1) {
        const next =
            current.viewOnceMessageV2Extension?.message ?? current.editedMessage?.message ?? null
        if (!next) {
            return current
        }
        current = unwrapMessage(next)
    }
    return current
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> | undefined {
    if (!raw || typeof raw !== 'string') {
        return undefined
    }
    try {
        const parsed: unknown = JSON.parse(raw)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>
        }
        return undefined
    } catch {
        return undefined
    }
}

function readStringField(
    obj: Readonly<Record<string, unknown>> | undefined,
    keys: readonly string[]
): string {
    if (!obj) {
        return ''
    }
    for (let index = 0; index < keys.length; index += 1) {
        const value = obj[keys[index]]
        if (typeof value === 'string' && value.length > 0) {
            return value
        }
    }
    return ''
}

export function extractInteractiveResponse(
    source: WaInteractiveResponseSource
): WaInteractiveResponse | null {
    const msg = unwrapResponseMessage(source)
    if (!msg) {
        return null
    }

    const interactive = msg.interactiveResponseMessage
    if (interactive) {
        const flow = interactive.nativeFlowResponseMessage
        const paramsJson = flow?.paramsJson ?? undefined
        const params = parseJsonObject(paramsJson)
        const id = readStringField(params, ['id', 'selected_id', 'selectedId', 'row_id', 'rowId'])
        const text = interactive.body?.text ?? undefined
        return {
            kind: 'native_flow',
            id,
            ...(text !== undefined ? { text } : {}),
            ...(flow?.name ? { name: flow.name } : {}),
            ...(params ? { params } : {}),
            ...(paramsJson !== undefined ? { paramsJson } : {})
        }
    }

    const buttonReply = msg.buttonsResponseMessage
    if (buttonReply) {
        return {
            kind: 'button',
            id: buttonReply.selectedButtonId ?? '',
            ...(buttonReply.selectedDisplayText ? { text: buttonReply.selectedDisplayText } : {})
        }
    }

    const templateReply = msg.templateButtonReplyMessage
    if (templateReply) {
        return {
            kind: 'template',
            id: templateReply.selectedId ?? '',
            ...(templateReply.selectedDisplayText
                ? { text: templateReply.selectedDisplayText }
                : {}),
            ...(typeof templateReply.selectedIndex === 'number'
                ? { selectedIndex: templateReply.selectedIndex }
                : {}),
            ...(typeof templateReply.selectedCarouselCardIndex === 'number'
                ? { selectedCarouselCardIndex: templateReply.selectedCarouselCardIndex }
                : {})
        }
    }

    const listReply = msg.listResponseMessage
    if (listReply) {
        return {
            kind: 'list',
            id: listReply.singleSelectReply?.selectedRowId ?? '',
            ...(listReply.title ? { text: listReply.title } : {})
        }
    }

    return null
}

export function extractButtonId(source: WaInteractiveResponseSource): string | undefined {
    const res = extractInteractiveResponse(source)
    return res && res.id.length > 0 ? res.id : undefined
}
