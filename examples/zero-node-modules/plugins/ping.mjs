export default {
    name: 'ping',
    command: ['ping', 'p'],
    description: 'Check bot latency, RAM, and Rust backend status',
    async run({ cryptoBackend, m, mediaCore, nativeTarget }) {
        const start = performance.now()
        const rssMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1)
        const elapsed = (performance.now() - start).toFixed(2)
        await m.reply(
            [
                `pong (${elapsed} ms)`,
                `node: ${process.version}`,
                `target: ${nativeTarget}`,
                `ram: ${rssMb} MB`,
                `crypto: ${cryptoBackend}`,
                `media-core: ${mediaCore ? 'rust-active' : 'off'}`,
                'node_modules: 0'
            ].join('\n')
        )
    }
}
