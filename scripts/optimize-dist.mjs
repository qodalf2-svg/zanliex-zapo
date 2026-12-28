import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    statSync,
    writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '..')
const distDir = path.join(projectRoot, 'dist')
const specOutDir = path.join(distDir, '_spec')
const require = createRequire(import.meta.url)

const SPEC_MODULES = ['proto', 'abprops', 'mex', 'appstate', 'version']
const SPEC_BRIDGE_BASES = ['proto', 'abprops-spec', 'mex', 'appstate-spec', 'version-spec']
const RESERVED_EXPORTS = new Set([
    'default',
    '__esModule',
    'await',
    'break',
    'case',
    'catch',
    'class',
    'const',
    'continue',
    'debugger',
    'delete',
    'do',
    'else',
    'enum',
    'export',
    'extends',
    'false',
    'finally',
    'for',
    'function',
    'if',
    'implements',
    'import',
    'in',
    'instanceof',
    'interface',
    'let',
    'new',
    'null',
    'package',
    'private',
    'protected',
    'public',
    'return',
    'static',
    'super',
    'switch',
    'this',
    'throw',
    'true',
    'try',
    'typeof',
    'var',
    'void',
    'while',
    'with',
    'yield'
])
const VALID_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/

function loadEsbuild() {
    try {
        return require('esbuild')
    } catch {
        const tsxPath = require.resolve('tsx')
        return createRequire(tsxPath)('esbuild')
    }
}

function loadTypescript() {
    return require('typescript')
}

function listFiles(dirPath, ext, out = []) {
    for (const entry of readdirSync(dirPath)) {
        const fullPath = path.join(dirPath, entry)
        const stats = statSync(fullPath)
        if (stats.isDirectory()) {
            listFiles(fullPath, ext, out)
        } else if (fullPath.endsWith(ext)) {
            out.push(fullPath)
        }
    }
    return out
}

const NO_SPACE_AROUND = new Set([';', ',', ':', '{', '}', '(', ')', '[', ']'])

function compactDts(ts, source, keepComments = false) {
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard)
    scanner.setText(source)

    const chunks = []
    let atLineStart = true
    let prevNeedsSpace = false
    let prevText = ''

    while (true) {
        const token = scanner.scan()
        if (token === ts.SyntaxKind.EndOfFileToken) {
            break
        }
        if (token === ts.SyntaxKind.NewLineTrivia) {
            if (!atLineStart) {
                chunks.push('\n')
                atLineStart = true
                prevNeedsSpace = false
                prevText = '\n'
            }
            continue
        }
        if (token === ts.SyntaxKind.WhitespaceTrivia) {
            if (!atLineStart) {
                prevNeedsSpace = true
            }
            continue
        }
        if (
            token === ts.SyntaxKind.SingleLineCommentTrivia ||
            token === ts.SyntaxKind.MultiLineCommentTrivia
        ) {
            const text = scanner.getTokenText()
            if (text.startsWith('/// <') || keepComments) {
                chunks.push(text, '\n')
                atLineStart = true
                prevNeedsSpace = false
                prevText = '\n'
            } else if (!atLineStart) {
                prevNeedsSpace = true
            }
            continue
        }

        const text = scanner.getTokenText()
        const needsSpace =
            prevNeedsSpace &&
            !atLineStart &&
            !NO_SPACE_AROUND.has(prevText) &&
            !NO_SPACE_AROUND.has(text)
        if (needsSpace) {
            chunks.push(' ')
        }
        chunks.push(text)
        atLineStart = false
        prevNeedsSpace = false
        prevText = text
    }

    return chunks.join('').trimEnd() + '\n'
}

function compactDistDts(ts) {
    const dtsFiles = listFiles(distDir, '.d.ts').filter(
        (filePath) => !filePath.startsWith(specOutDir + path.sep)
    )
    for (const filePath of dtsFiles) {
        const source = readFileSync(filePath, 'utf8')
        writeFileSync(filePath, compactDts(ts, source, true), 'utf8')
    }
}

async function emitOptimizedSpec(esbuild, ts) {
    for (const name of SPEC_MODULES) {
        const srcDir = path.join(projectRoot, 'spec', name)
        const dstDir = path.join(specOutDir, name)
        mkdirSync(dstDir, { recursive: true })

        const srcJs = path.join(srcDir, 'index.js')
        const dstJs = path.join(dstDir, 'index.js')
        if (name === 'proto') {
            // spec/proto/index.js is already pre-minified as a single-line bundle.
            copyFileSync(srcJs, dstJs)
        } else {
            const code = readFileSync(srcJs, 'utf8')
            const result = await esbuild.transform(code, {
                loader: 'js',
                minify: true,
                target: 'node20'
            })
            writeFileSync(dstJs, result.code, 'utf8')
        }

        const srcDts = path.join(srcDir, 'index.d.ts')
        const dstDts = path.join(dstDir, 'index.d.ts')
        writeFileSync(dstDts, compactDts(ts, readFileSync(srcDts, 'utf8')), 'utf8')

        const versionJson = path.join(srcDir, 'version.json')
        if (existsSync(versionJson)) {
            const raw = JSON.parse(readFileSync(versionJson, 'utf8'))
            writeFileSync(path.join(dstDir, 'version.json'), JSON.stringify(raw), 'utf8')
        }
    }
}

function rewriteSpecBridges() {
    for (const base of SPEC_BRIDGE_BASES) {
        const jsPath = path.join(distDir, `${base}.js`)
        if (existsSync(jsPath)) {
            const src = readFileSync(jsPath, 'utf8')
            const rewritten = src.replace(
                /require\((['"])\.\.\/spec\/([a-z0-9_-]+)\1\)/g,
                'require("./_spec/$2/index.js")'
            )
            writeFileSync(jsPath, rewritten, 'utf8')
        }

        const dtsPath = path.join(distDir, `${base}.d.ts`)
        if (existsSync(dtsPath)) {
            const src = readFileSync(dtsPath, 'utf8')
            const rewritten = src.replace(
                /from\s+(['"])\.\.\/spec\/([a-z0-9_-]+)\1/g,
                "from './_spec/$2/index'"
            )
            writeFileSync(dtsPath, rewritten, 'utf8')
        }
    }
}

async function minifyCjsDist(esbuild) {
    const jsFiles = listFiles(distDir, '.js').filter(
        (filePath) => !filePath.startsWith(specOutDir + path.sep)
    )

    for (const filePath of jsFiles) {
        const code = readFileSync(filePath, 'utf8')
        const result = await esbuild.transform(code, {
            loader: 'js',
            minify: true,
            target: 'node20'
        })
        writeFileSync(filePath, result.code, 'utf8')
    }
}

function emitThinEsmWrappers() {
    const pkg = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))
    const esmDir = path.join(distDir, 'esm')
    mkdirSync(esmDir, { recursive: true })
    writeFileSync(path.join(esmDir, 'package.json'), '{"type":"module"}\n', 'utf8')

    for (const [subpath, target] of Object.entries(pkg.exports ?? {})) {
        if (!target || typeof target !== 'object' || !target.import || !target.require) {
            continue
        }

        const cjsPath = path.resolve(projectRoot, target.require)
        const esmPath = path.resolve(projectRoot, target.import)
        if (!existsSync(cjsPath)) {
            throw new Error(`missing CJS target for export "${subpath}": ${cjsPath}`)
        }

        const mod = require(cjsPath)
        const namedExports = Object.keys(mod)
            .filter((key) => !RESERVED_EXPORTS.has(key) && VALID_IDENTIFIER.test(key))
            .sort()

        let relImport = path.relative(path.dirname(esmPath), cjsPath).replaceAll(path.sep, '/')
        if (!relImport.startsWith('.')) {
            relImport = `./${relImport}`
        }

        const lines = [`import m from '${relImport}'`]
        if (namedExports.length > 0) {
            lines.push(`export const {${namedExports.join(',')}}=m`)
        }
        const hasExplicitDefault = Object.prototype.hasOwnProperty.call(mod, 'default')
        lines.push(hasExplicitDefault ? 'export default m.default' : 'export default m')

        mkdirSync(path.dirname(esmPath), { recursive: true })
        writeFileSync(esmPath, `${lines.join('\n')}\n`, 'utf8')
    }
}

async function main() {
    const esbuild = loadEsbuild()
    const ts = loadTypescript()

    await emitOptimizedSpec(esbuild, ts)
    rewriteSpecBridges()
    await minifyCjsDist(esbuild)
    compactDistDts(ts)
    emitThinEsmWrappers()
}

await main()
