import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'

// rc.5 and rc.1 use different session implementations. Build the last rc.5
// runtime from its own locked sources, without ever loading it on rc.1.
const revision = '31eb6224ca74b3fa7e6adcb6f09d13131a3bfcc9'
const cache = resolve('node_modules', '.study-tree', revision)

async function buildLegacy() {
  if (!existsSync(join(cache, 'built'))) {
    await mkdir(cache, { recursive: true })
    const archive = execFileSync('git', ['archive', revision, 'package.json', 'package-lock.json',
      'scripts/build-runtime.mjs', 'runtime', 'src'], { maxBuffer: 32 * 1024 * 1024 })
    execFileSync('tar', ['-xf', '-'], { cwd: cache, input: archive })
    const options = { cwd: cache, stdio: 'inherit', windowsHide: true }
    const npm = process.env.npm_execpath
    if (npm) execFileSync(process.execPath, [npm, 'ci', '--no-audit', '--no-fund'], options)
    else execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--no-audit', '--no-fund'],
      { ...options, shell: process.platform === 'win32' })
    execFileSync(process.execPath, ['--input-type=module', '-e',
      "import { buildRuntime } from './scripts/build-runtime.mjs'; await buildRuntime()"], options)
    await writeFile(join(cache, 'built'), revision)
  }
  await cp(join(cache, 'dist'), 'dist/rc5', { recursive: true })
  // Session data is part of SessionStore on rc.5. Its separate service exists only on rc.1.
  await writeFile('dist/rc5/runtime/session-data-persisted.js', 'export default function apply() {}\n')
}

export async function buildCompat(metafile) {
  await buildLegacy()
  await mkdir('dist/runtime', { recursive: true })
  await writeFile('dist/runtime/version.js',
    "import * as session from '@deepseek-ai/dsh-session'\nexport const legacy = typeof session.SessionStore === 'function'\n")
  for (const [file, entry] of Object.entries(metafile.outputs)) {
    if (!entry.entryPoint) continue
    const path = relative('dist/rc1', file).split(sep).join('/')
    const prefix = dirname(path) === '.' ? './' : '../'
    const named = entry.exports.filter(name => name !== 'default')
    const lines = [
      "import { legacy } from '" + prefix + "runtime/version.js'",
      "const mod = await (legacy ? import('" + prefix + "rc5/" + path + "') : import('" + prefix + "rc1/" + path + "'))",
    ]
    if (entry.exports.includes('default')) lines.push('export default mod.default')
    if (named.length) lines.push('export const { ' + named.join(', ') + ' } = mod')
    await writeFile(join('dist', path), lines.join('\n') + '\n')
  }
}
