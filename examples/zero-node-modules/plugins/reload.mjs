export default {
    name: 'reload',
    command: ['reload', 'rl'],
    description: 'Reload all plugins in plugins/ without restarting the bot',
    async run({ m, pluginManager }) {
        if (!pluginManager) {
            await m.reply('Plugin manager is not available.')
            return
        }
        const result = await pluginManager.loadAll()
        await m.reply(
            `Reloaded ${result.loaded} plugin(s)` +
                (result.failed > 0 ? ` (${result.failed} failed — kept previous version)` : '.')
        )
    }
}
