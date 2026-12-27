import {
    buildNativeFlowAction,
    type NativeFlowAction,
    type NativeFlowButton,
    optionalText,
    requireText,
    resolveReplyId,
    WA_NATIVE_FLOW_MESSAGE_VERSION
} from '@message/kinds/native-flow'
import type { WaMessagePublishResult } from '@message/types'
import type { Proto } from '@proto'

export interface WaInteractiveSelectRow {
    readonly title: string
    readonly id?: string
    readonly header?: string
    readonly description?: string
}

export interface WaInteractiveSelectSection {
    readonly title?: string
    readonly highlightLabel?: string
    readonly rows: readonly WaInteractiveSelectRow[]
}

export interface WaInteractiveSingleSelectButton {
    readonly type: 'single-select'
    readonly text: string
    readonly sections: readonly WaInteractiveSelectSection[]
}

export type WaInteractiveButtonInput = NativeFlowAction | WaInteractiveSingleSelectButton

export interface WaSendInteractiveInput {
    readonly header?: { readonly title: string; readonly subtitle?: string }
    readonly body: string
    readonly footer?: string
    readonly buttons: readonly WaInteractiveButtonInput[]
}

interface WaInteractiveButtonIds {
    readonly buttonIds: readonly (string | null)[]
    readonly quickReplyIds: readonly string[]
    readonly singleSelectRowIds: readonly string[]
}

export interface WaBuiltInteractiveMessage extends WaInteractiveButtonIds {
    readonly message: Proto.IMessage
}

export type WaInteractivePublishResult = WaMessagePublishResult & WaInteractiveButtonIds

function requireItems(items: readonly unknown[], field: string): void {
    if (!Array.isArray(items) || items.length === 0) {
        throw new Error(`${field} must be a non-empty array`)
    }
}

function buildSingleSelect(
    button: WaInteractiveSingleSelectButton,
    path: string,
    rowIds: string[]
): NativeFlowButton {
    const title = requireText(button.text, `${path} text`)
    requireItems(button.sections, `${path} sections`)
    const sections = Array.from(button.sections, (section, sectionIndex) => {
        const sectionPath = `${path} section[${sectionIndex}]`
        requireItems(section?.rows, `${sectionPath} rows`)
        const rows = Array.from(section.rows, (row, rowIndex) => {
            const rowPath = `${sectionPath} row[${rowIndex}]`
            const rowTitle = requireText(row?.title, `${rowPath} title`)
            const id = resolveReplyId(row.id, rowPath)
            rowIds.push(id)
            return {
                id,
                title: rowTitle,
                header: optionalText(row.header, `${rowPath} header`),
                description: optionalText(row.description, `${rowPath} description`)
            }
        })
        return {
            title: optionalText(section.title, `${sectionPath} title`),
            highlight_label: optionalText(section.highlightLabel, `${sectionPath} highlightLabel`),
            rows
        }
    })
    return { name: 'single_select', buttonParamsJson: JSON.stringify({ title, sections }) }
}

export function buildInteractiveMessage(input: WaSendInteractiveInput): WaBuiltInteractiveMessage {
    const body = requireText(input?.body, 'interactive body')
    const header =
        input.header === undefined
            ? undefined
            : {
                  title: requireText(input.header?.title, 'interactive header title'),
                  subtitle: optionalText(input.header.subtitle, 'interactive header subtitle'),
                  hasMediaAttachment: false
              }
    const footer = optionalText(input.footer, 'interactive footer')
    requireItems(input.buttons, 'interactive buttons')
    const buttonIds: (string | null)[] = []
    const quickReplyIds: string[] = []
    const singleSelectRowIds: string[] = []
    const buttons = Array.from(input.buttons, (button, index) => {
        const path = `interactive button[${index}]`
        if (button?.type === 'single-select') {
            buttonIds.push(null)
            return buildSingleSelect(button, path, singleSelectRowIds)
        }
        const { protoButton, id } = buildNativeFlowAction(button, path)
        buttonIds.push(id)
        if (id !== null) quickReplyIds.push(id)
        return protoButton
    })

    const replyIds = [...quickReplyIds, ...singleSelectRowIds]
    if (new Set(replyIds).size !== replyIds.length) {
        throw new Error('interactive quick-reply and single-select row ids must be unique')
    }
    return {
        message: {
            interactiveMessage: {
                ...(header && { header }),
                body: { text: body },
                ...(footer && { footer: { text: footer } }),
                nativeFlowMessage: { messageVersion: WA_NATIVE_FLOW_MESSAGE_VERSION, buttons }
            }
        },
        buttonIds,
        quickReplyIds,
        singleSelectRowIds
    }
}
