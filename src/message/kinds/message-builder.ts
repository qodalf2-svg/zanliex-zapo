import {
    type NativeFlowButton,
    optionalText,
    requireText,
    validateHttpUrl,
    validatePhoneNumber,
    WA_NATIVE_FLOW_MESSAGE_VERSION
} from '@message/kinds/native-flow'
import { proto, type Proto } from '@proto'

export interface WaFluentSelectRow {
    readonly id: string
    readonly title: string
    readonly header?: string
    readonly description?: string
}

export interface WaFluentSelectSection {
    readonly title?: string
    readonly highlightLabel?: string
    readonly rows: readonly WaFluentSelectRow[]
}

export interface WaLimitedTimeOfferInput {
    readonly text: string
    readonly url?: string
    readonly copyCode?: string
    readonly expirationTimeMs?: number
}

export interface WaListRowInput {
    readonly id: string
    readonly title: string
    readonly description?: string
}

export interface WaListSectionInput {
    readonly title?: string
    readonly rows: readonly WaListRowInput[]
}

export interface WaSendListInput {
    readonly title?: string
    readonly body: string
    readonly buttonText: string
    readonly footer?: string
    readonly sections: readonly WaListSectionInput[]
}

function resolveMergedMessageParamsJson(
    rawParams: Readonly<Record<string, unknown>> | string | undefined,
    limitedTimeOffer: Readonly<Record<string, unknown>> | undefined
): string | undefined {
    if (limitedTimeOffer === undefined) {
        if (rawParams === undefined) return undefined
        return typeof rawParams === 'string' ? rawParams : JSON.stringify(rawParams)
    }
    if (rawParams === undefined) {
        return JSON.stringify({ limited_time_offer: limitedTimeOffer })
    }
    if (typeof rawParams === 'string') {
        let parsed: unknown
        try {
            parsed = JSON.parse(rawParams)
        } catch {
            throw new Error(
                'MessageBuilder cannot combine limitedTimeOffer() with non-JSON messageParams()'
            )
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error(
                'MessageBuilder cannot combine limitedTimeOffer() with non-object messageParams()'
            )
        }
        return JSON.stringify({
            ...(parsed as Record<string, unknown>),
            limited_time_offer: limitedTimeOffer
        })
    }
    return JSON.stringify({ ...rawParams, limited_time_offer: limitedTimeOffer })
}

export class MessageBuilder {
    #title?: string
    #subtitle?: string
    #body?: string
    #footer?: string
    #limitedTimeOffer?: Record<string, unknown>
    #rawMessageParams?: Readonly<Record<string, unknown>> | string
    readonly #replyIds: string[] = []
    readonly #buttons: NativeFlowButton[] = []

    public title(value: string): this {
        this.#title = requireText(value, 'header title')
        return this
    }

    public subtitle(value: string): this {
        this.#subtitle = requireText(value, 'header subtitle')
        return this
    }

    public body(value: string): this {
        this.#body = requireText(value, 'body')
        return this
    }

    public text(value: string): this {
        return this.body(value)
    }

    public footer(value: string): this {
        this.#footer = requireText(value, 'footer')
        return this
    }

    public quickReply(id: string, text: string): this {
        const cleanId = requireText(id, 'quickReply id')
        const cleanText = requireText(text, 'quickReply text')
        this.#replyIds.push(cleanId)
        this.#buttons.push({
            name: 'quick_reply',
            buttonParamsJson: JSON.stringify({ display_text: cleanText, id: cleanId })
        })
        return this
    }

    public url(text: string, url: string, merchantUrl?: string): this {
        const cleanText = requireText(text, 'url button text')
        const cleanUrl = validateHttpUrl(url, 'url button')
        const cleanMerchant =
            merchantUrl !== undefined
                ? validateHttpUrl(merchantUrl, 'url button merchant')
                : cleanUrl
        this.#buttons.push({
            name: 'cta_url',
            buttonParamsJson: JSON.stringify({
                display_text: cleanText,
                url: cleanUrl,
                merchant_url: cleanMerchant
            })
        })
        return this
    }

    public call(text: string, phoneNumber: string): this {
        const cleanText = requireText(text, 'call button text')
        const cleanPhone = validatePhoneNumber(phoneNumber, 'call button')
        this.#buttons.push({
            name: 'cta_call',
            buttonParamsJson: JSON.stringify({
                display_text: cleanText,
                phone_number: cleanPhone
            })
        })
        return this
    }

    public copy(text: string, copyCode: string): this {
        const cleanText = requireText(text, 'copy button text')
        const cleanCode = requireText(copyCode, 'copy button copyCode')
        this.#buttons.push({
            name: 'cta_copy',
            buttonParamsJson: JSON.stringify({
                display_text: cleanText,
                copy_code: cleanCode
            })
        })
        return this
    }

    public singleSelect(title: string, sections: readonly WaFluentSelectSection[]): this {
        const cleanTitle = requireText(title, 'singleSelect title')
        if (!Array.isArray(sections) || sections.length === 0) {
            throw new Error('singleSelect sections must be a non-empty array')
        }
        const rowIds: string[] = []
        const normalizedSections = sections.map((section, sectionIdx) => {
            const rows: readonly WaFluentSelectRow[] = section.rows
            if (!Array.isArray(rows) || rows.length === 0) {
                throw new Error(`singleSelect section[${sectionIdx}] rows must be non-empty`)
            }
            const sectionTitle = optionalText(
                section.title,
                `singleSelect section[${sectionIdx}] title`
            )
            const highlightLabel = optionalText(
                section.highlightLabel,
                `singleSelect section[${sectionIdx}] highlightLabel`
            )
            return {
                ...(sectionTitle !== undefined ? { title: sectionTitle } : {}),
                ...(highlightLabel !== undefined ? { highlight_label: highlightLabel } : {}),
                rows: rows.map((row: WaFluentSelectRow, rowIdx: number) => {
                    const rowId = requireText(
                        row.id,
                        `singleSelect section[${sectionIdx}] row[${rowIdx}] id`
                    )
                    rowIds.push(rowId)
                    const rowHeader = optionalText(
                        row.header,
                        `singleSelect section[${sectionIdx}] row[${rowIdx}] header`
                    )
                    const rowDescription = optionalText(
                        row.description,
                        `singleSelect section[${sectionIdx}] row[${rowIdx}] description`
                    )
                    return {
                        id: rowId,
                        title: requireText(
                            row.title,
                            `singleSelect section[${sectionIdx}] row[${rowIdx}] title`
                        ),
                        ...(rowHeader !== undefined ? { header: rowHeader } : {}),
                        ...(rowDescription !== undefined ? { description: rowDescription } : {})
                    }
                })
            }
        })
        this.#replyIds.push(...rowIds)
        this.#buttons.push({
            name: 'single_select',
            buttonParamsJson: JSON.stringify({
                title: cleanTitle,
                sections: normalizedSections
            })
        })
        return this
    }

    public sendLocation(text?: string): this {
        const payload =
            text !== undefined ? { display_text: requireText(text, 'sendLocation text') } : {}
        this.#buttons.push({
            name: 'send_location',
            buttonParamsJson: JSON.stringify(payload)
        })
        return this
    }

    public limitedTimeOffer(offer: WaLimitedTimeOfferInput): this {
        const cleanText = requireText(offer.text, 'limitedTimeOffer text')
        if (
            offer.expirationTimeMs !== undefined &&
            (!Number.isFinite(offer.expirationTimeMs) || offer.expirationTimeMs <= 0)
        ) {
            throw new Error('limitedTimeOffer expirationTimeMs must be a positive finite number')
        }
        this.#limitedTimeOffer = {
            text: cleanText,
            ...(offer.url !== undefined
                ? { url: validateHttpUrl(offer.url, 'limitedTimeOffer') }
                : {}),
            ...(offer.copyCode !== undefined
                ? { copy_code: requireText(offer.copyCode, 'limitedTimeOffer copyCode') }
                : {}),
            ...(offer.expirationTimeMs !== undefined
                ? { expiration_time: offer.expirationTimeMs }
                : {})
        }
        return this
    }

    public customButton(name: string, params: Readonly<Record<string, unknown>> | string): this {
        const cleanName = requireText(name, 'customButton name')
        const buttonParamsJson = typeof params === 'string' ? params : JSON.stringify(params)
        this.#buttons.push({ name: cleanName, buttonParamsJson })
        return this
    }

    public messageParams(params: Readonly<Record<string, unknown>> | string): this {
        this.#rawMessageParams = params
        return this
    }

    public build(): Proto.IMessage {
        if (this.#body === undefined) {
            throw new Error('MessageBuilder requires body() before build()')
        }
        if (this.#buttons.length === 0) {
            throw new Error('MessageBuilder requires at least one button before build()')
        }
        if (new Set(this.#replyIds).size !== this.#replyIds.length) {
            throw new Error('MessageBuilder quickReply and singleSelect row ids must be unique')
        }

        const header =
            this.#title !== undefined || this.#subtitle !== undefined
                ? {
                      ...(this.#title !== undefined ? { title: this.#title } : {}),
                      ...(this.#subtitle !== undefined ? { subtitle: this.#subtitle } : {}),
                      hasMediaAttachment: false
                  }
                : undefined

        const messageParamsJson = resolveMergedMessageParamsJson(
            this.#rawMessageParams,
            this.#limitedTimeOffer
        )

        return {
            interactiveMessage: {
                ...(header ? { header } : {}),
                body: { text: this.#body },
                ...(this.#footer !== undefined ? { footer: { text: this.#footer } } : {}),
                nativeFlowMessage: {
                    messageVersion: WA_NATIVE_FLOW_MESSAGE_VERSION,
                    buttons: [...this.#buttons],
                    ...(messageParamsJson !== undefined ? { messageParamsJson } : {})
                }
            }
        }
    }
}

export function buildListMessage(input: WaSendListInput): Proto.IMessage {
    const description = requireText(input.body, 'list body')
    const buttonText = requireText(input.buttonText, 'list buttonText')
    if (!Array.isArray(input.sections) || input.sections.length === 0) {
        throw new Error('list sections must be a non-empty array')
    }

    const sections = input.sections.map((section, sectionIdx) => {
        const rows: readonly WaListRowInput[] = section.rows
        if (!Array.isArray(rows) || rows.length === 0) {
            throw new Error(`list section[${sectionIdx}] rows must be non-empty`)
        }
        return {
            ...(section.title !== undefined ? { title: section.title } : {}),
            rows: rows.map((row: WaListRowInput, rowIdx: number) => ({
                rowId: requireText(row.id, `list section[${sectionIdx}] row[${rowIdx}] id`),
                title: requireText(row.title, `list section[${sectionIdx}] row[${rowIdx}] title`),
                ...(row.description !== undefined ? { description: row.description } : {})
            }))
        }
    })

    return {
        listMessage: {
            ...(input.title !== undefined ? { title: requireText(input.title, 'list title') } : {}),
            description,
            buttonText,
            listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
            sections,
            ...(input.footer !== undefined
                ? { footerText: requireText(input.footer, 'list footer') }
                : {})
        }
    }
}
