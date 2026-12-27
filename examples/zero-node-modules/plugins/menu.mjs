export default {
    name: 'menu',
    command: ['menu', 'help'],
    description: 'Show available commands',
    async run({ m, plugins, prefixes }) {
        const prefix = prefixes[0] ?? '!'
        const lines = plugins.map((plugin) => {
            const cmds = Array.isArray(plugin.command) ? plugin.command : [plugin.command]
            const label = cmds.map((cmd) => `${prefix}${cmd}`).join(', ')
            return `- ${label} — ${plugin.description ?? ''}`
        })
        await m.reply(['*Zero-node_modules Bot Menu*', '', ...lines].join('\n'))
    }
}
