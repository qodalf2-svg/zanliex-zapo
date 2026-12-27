export default {
    name: 'whoami',
    command: ['whoami', 'id'],
    description: 'Resolve sender LID/PN and group admin status',
    async run({ client, event, m }) {
        const resolved = await client.resolveJid(event, {
            groupJid: m.isGroup ? m.chatJid : undefined
        })

        const lines = [
            `chat: ${m.chatJid}`,
            `sender: ${m.senderJid}`,
            `lid: ${resolved.lidJid ?? '-'}`,
            `pn: ${resolved.pnJid ?? '-'}`,
            `phone: ${resolved.phoneNumber ?? '-'}`
        ]

        if (m.isGroup) {
            const status = await client.group.getAdminStatus(m.chatJid, event)
            lines.push(`isAdmin: ${status.isAdmin}`)
            lines.push(`isBotAdmin: ${status.isBotAdmin}`)
        }

        await m.reply(lines.join('\n'))
    }
}
