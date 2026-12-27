import { randomUUID } from 'node:crypto'

import type { Proto } from '@proto'

export const WA_NATIVE_FLOW_MESSAGE_VERSION = 1

export type NativeFlowButton = Proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton

export interface WaInteractiveQuickReplyButton {
    readonly type: 'quick-reply'
    readonly text: string
    readonly id?: string
}

export interface WaInteractiveUrlButton {
    readonly type: 'url'
    readonly text: string
    readonly url: string
}

export interface WaInteractiveCopyButton {
    readonly type: 'copy'
    readonly text: string
    readonly copyCode: string
}

export type NativeFlowAction =
    | WaInteractiveQuickReplyButton
    | WaInteractiveUrlButton
    | WaInteractiveCopyButton

export function requireText(value: unknown, field: string): string {
    if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`${field} must be non-empty`)
    }
    return value
}

export function optionalText(value: string | undefined, field: string): string | undefined {
    return value === undefined ? undefined : requireText(value, field)
}

export function resolveReplyId(
    id: string | undefined,
    path: string,
    generateId: () => string = randomUUID
): string {
    if (id !== undefined && typeof id !== 'string') {
        throw new Error(`${path} id must be a string`)
    }
    return id?.trim() ? id : generateId()
}

export function validateHttpUrl(value: string, path: string): string {
    if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`${path} url must be a valid http or https URL`)
    }
    const trimmed = value.trim()
    let parsed: URL
    try {
        parsed = new URL(trimmed)
    } catch {
        throw new Error(`${path} url is not a valid URL`)
    }
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
        throw new Error(`${path} url must use http or https protocol`)
    }
    return trimmed
}

const PHONE_PATTERN = /^\+?[\d\s().-]+$/
const PHONE_MIN_DIGITS = 7
const PHONE_MAX_DIGITS = 15

function hasBalancedParentheses(value: string): boolean {
    let depth = 0
    for (let i = 0; i < value.length; i += 1) {
        const ch = value[i]
        if (ch === '(') {
            depth += 1
        } else if (ch === ')') {
            depth -= 1
            if (depth < 0) return false
        }
    }
    return depth === 0
}

export function validatePhoneNumber(value: unknown, path: string): string {
    if (typeof value !== 'string') {
        throw new Error(`${path} phoneNumber must be a valid phone number`)
    }
    const trimmed = value.trim()
    if (trimmed.length === 0 || !PHONE_PATTERN.test(trimmed) || !hasBalancedParentheses(trimmed)) {
        throw new Error(`${path} phoneNumber is invalid`)
    }
    const digits = trimmed.replace(/\D/g, '')
    if (digits.length < PHONE_MIN_DIGITS || digits.length > PHONE_MAX_DIGITS) {
        throw new Error(
            `${path} phoneNumber must contain between ${PHONE_MIN_DIGITS} and ${PHONE_MAX_DIGITS} digits`
        )
    }
    return trimmed
}

export function buildNativeFlowAction(
    button: NativeFlowAction,
    path: string,
    generateId?: () => string
): { readonly protoButton: NativeFlowButton; readonly id: string | null } {
    const text = requireText(button?.text, `${path} text`)
    switch (button.type) {
        case 'quick-reply': {
            const id = resolveReplyId(button.id, path, generateId)
            return {
                id,
                protoButton: {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({ display_text: text, id })
                }
            }
        }
        case 'url': {
            const url = validateHttpUrl(button.url, path)
            return {
                id: null,
                protoButton: {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({ display_text: text, url, merchant_url: url })
                }
            }
        }
        case 'copy': {
            const code = requireText(button.copyCode, `${path} copyCode`)
            return {
                id: null,
                protoButton: {
                    name: 'cta_copy',
                    buttonParamsJson: JSON.stringify({ display_text: text, copy_code: code })
                }
            }
        }
        default:
            throw new Error(
                `${path} has unsupported type: ${String((button as { readonly type?: unknown }).type)}`
            )
    }
}
