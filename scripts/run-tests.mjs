import { rolldown } from 'rolldown'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync('scripts').filter(f => f.endsWith('-unit-test.ts')).sort().map(f => join('scripts', f))
const dir = mkdtempSync(join(tmpdir(), 'timebox-tests-'))
try {
  for (const file of files) {
    const output = join(dir, file.replaceAll('/', '_') + '.mjs')
    const bundle = await rolldown({ input: resolve(file), platform: 'node', logLevel: 'warn' })
    await bundle.write({ file: output, format: 'esm' })
    await bundle.close()
    console.log('== ' + file)
    const result = spawnSync(process.execPath, [output], { stdio: 'inherit' })
    if (result.status !== 0) process.exitCode = 1
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
