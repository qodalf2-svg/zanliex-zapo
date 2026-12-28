import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '..')
const require = createRequire(import.meta.url)

function parseArgs(argv) {
    let outFile = path.join(projectRoot, 'dist', 'bundle', 'zapo.mjs')
    let minify = true
    let copyStarter = false

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i]
        if (arg === '--out' && argv[i + 1]) {
            outFile = path.resolve(argv[i + 1])
            i += 1
        } else if (arg === '--no-minify') {
            minify = false
        } else if (arg === '--copy-starter') {
            copyStarter = true
        }
    }

    return { outFile, minify, copyStarter }
}

function loadEsbuild() {
    try {
        return require('esbuild')
    } catch {
        const tsxPath = require.resolve('tsx')
        const tsxRequire = createRequire(tsxPath)
        return tsxRequire('esbuild')
    }
}

function formatSize(bytes) {
    if (bytes >= 1024 * 1024) {
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    }
    return `${(bytes / 1024).toFixed(1)} KB`
}

async function main() {
    const { outFile, minify, copyStarter } = parseArgs(process.argv.slice(2))
    const esbuild = loadEsbuild()

    mkdirSync(path.dirname(outFile), { recursive: true })

    // Native crypto and optional CJS modules probe require() inside ESM output.
    const banner = [
        "import { createRequire as __zapoCreateRequire } from 'node:module'",
        'const require = __zapoCreateRequire(import.meta.url)'
    ].join('\n')

    const entryContents = [
        "export * from './src/index.ts'",
        "export * from './src/store/sqlite/index.ts'",
        "export { Browsers, DisconnectReason, S_WHATSAPP_NET, WAMessageStatus, WAMessageStubType, areJidsSameUser, createBaileysSocket, downloadContentFromMessage, extractMessageContent, fetchLatestBaileysVersion, generateMessageID, generateMessageIDV2, generateWAMessageFromContent, getAllBinaryNodeChildren, getBinaryNodeChild, getBinaryNodeChildBuffer, getBinaryNodeChildString, getBinaryNodeChildUInt, getBinaryNodeChildren, getContentType, isJidBroadcast, isJidGroup, isJidMetaAi, isJidNewsletter, isJidStatusBroadcast, isJidUser, isLidUser, jidDecode, jidEncode, jidNormalizedUser, makeCacheableSignalKeyStore, makeInMemoryStore, makeWASocket, normalizeMessageContent, prepareWAMessageMedia, useSingleFileAuthState, useSqliteAuthState } from './src/baileys/index.ts'",
        "export { default as BundledWebSocket } from 'ws'"
    ].join('\n')

    await esbuild.build({
        stdin: {
            contents: entryContents,
            resolveDir: projectRoot,
            loader: 'ts'
        },
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node22',
        minify,
        treeShaking: true,
        tsconfig: path.join(projectRoot, 'tsconfig.json'),
        outfile: outFile,
        banner: { js: banner },
        external: [
            'better-sqlite3',
            'bun:sqlite',
            'node:sqlite',
            'pino',
            'pino-pretty',
            'bufferutil',
            'utf-8-validate',
            '@zapo-js/native'
        ],
        logLevel: 'warning'
    })

    const rawSize = statSync(outFile).size
    const gzipSize = gzipSync(readFileSync(outFile)).length
    console.log(
        `[zapo] bundle ready: ${path.relative(projectRoot, outFile)} (${formatSize(rawSize)}, gzip ${formatSize(gzipSize)})`
    )

    if (copyStarter) {
        const starterTarget = path.join(
            projectRoot,
            'examples',
            'zero-node-modules',
            'lib',
            'zapo.mjs'
        )
        mkdirSync(path.dirname(starterTarget), { recursive: true })
        copyFileSync(outFile, starterTarget)
        console.log(`[zapo] copied bundle to ${path.relative(projectRoot, starterTarget)}`)
    }
}

await main()
