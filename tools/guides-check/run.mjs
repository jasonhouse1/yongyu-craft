import { spawn } from 'node:child_process'
import { request } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'

const tool = fileURLToPath(new URL('.', import.meta.url))
const root = path.resolve(tool, '../..')
const base = 'http://127.0.0.1:4316'
await mkdir(path.join(tool, 'artifacts'), { recursive: true })
let ready = false; let exited = false; let logs = ''
const server = spawn(process.execPath, [path.join(root, 'apps/frontend/node_modules/next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', '4316'], {
  cwd: path.join(root, 'apps/frontend'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' },
})
const serverClosed = new Promise(resolve => server.once('close', resolve))
server.once('error', error => { logs += error.name; exited = true })
server.once('exit', () => { exited = true })
for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => {
  logs = (logs + chunk.toString()).slice(-32_000)
  if (logs.includes('Ready in')) ready = true
})
try {
  let available = false
  for (let attempt = 0; attempt < 80; attempt++) {
    if (exited) throw new Error('Isolated production server exited before verification')
    if (ready) available = await new Promise(resolve => {
      const probe = request(base + '/guides', response => {
        let body = ''; response.on('data', bytes => { body = (body + bytes).slice(-100_000) })
        response.on('end', () => resolve(response.statusCode === 200 && body.includes('content-001')))
      })
      probe.once('error', () => resolve(false)); probe.setTimeout(2000, () => probe.destroy()); probe.end()
    })
    if (available) break
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  assert.ok(available, 'Isolated guide did not become ready on its reserved port')
  const gate = process.argv.includes('--gate')
  if (gate) assert.ok(process.env.DESIGN_TASTE_SKILL_DIR, 'Explicit installed skill directory required for optional gate')
  const args = gate ? [path.join(process.env.DESIGN_TASTE_SKILL_DIR, 'scripts/gate.mjs'), base + '/guides', '--root', 'apps/frontend']
    : [path.join(tool, 'node_modules/@playwright/test/cli.js'), 'test', '--config', path.join(tool, 'playwright.config.mjs')]
  await new Promise((resolve, reject) => {
    const browser = spawn(process.execPath, args, {
      cwd: gate ? root : tool, windowsHide: true, stdio: 'inherit', env: { ...process.env, CONTENT_BASE_URL: base },
    })
    browser.once('error', reject); browser.once('close', code => code === 0 ? resolve() : reject(new Error(gate ? 'Design gate has findings; inspect its GATE result' : 'Guide browser verification failed')))
  })
} finally {
  if (!exited) server.kill('SIGTERM')
  await serverClosed
  await writeFile(path.join(tool, 'artifacts/server.log'), logs)
}
