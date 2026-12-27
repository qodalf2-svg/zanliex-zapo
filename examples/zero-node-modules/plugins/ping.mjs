export default {
    name: 'ping',
    command: ['ping', 'p'],
    description: 'Check bot latency and runtime memory',
    async run({ m }) {
        const start = performance.now()
        const rssMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1)
        const elapsed = (performance.now() - start).toFixed(2)
        await m.reply(
            [
                `pong (${elapsed} ms)`,
                `node: ${process.version}`,
                `ram: ${rssMb} MB`,
                'node_modules: 0'
            ].join('\n')
        )
    }
}
