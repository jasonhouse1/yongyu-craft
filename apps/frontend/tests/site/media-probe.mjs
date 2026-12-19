import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, unlink, rmdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { require as loadTS } from 'tsx/cjs/api'

const { createMediaPolicy } = loadTS('../../../backend/src/modules/work/public-media.ts', import.meta.url)
const { createMediaGate, mediaRevision } = loadTS('../../../backend/src/modules/work/media-authority.ts', import.meta.url)
const { checkPublication } = loadTS('../../lib/server/media/access.ts', import.meta.url)
const { createMediaService } = loadTS('../../lib/server/media/service.ts', import.meta.url)

export const hash = bytes => createHash('sha256').update(bytes).digest('hex')
export const modes = ['GET', 'HEAD', 'Range']

// 專用測試程序。HTTP 走真的前端查核函式與後端授權政策，以計數載入器代替 PG。
export async function withProbe(bytes, exercise) {
  const root = fileURLToPath(new URL('../../../../.hub/hardening-02/', import.meta.url))
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(path.join(root, 'probe-'))
  const filename = randomUUID() + '.mp4'
  const target = path.join(directory, filename)
  const url = '/media/' + filename
  const sha256 = hash(bytes)
  const row = { id: 'synthetic', status: 'published', coverImage: '', videoUrl: url }
  const at = '2020-01-01T00:00:00.000Z'
  const grant = { workId: row.id, url, sha256, kind: 'video', scope: 'public-work', approvedBy: '合成測試', approvedAt: at }
  const ledger = { version: 1, approvals: [grant], withdrawals: [] }
  const previous = createMediaPolicy(ledger)
  const withdrawn = createMediaPolicy({ ...ledger, withdrawals: [{ url, sha256, withdrawnAt: at, reason: '測試撤回' }] })
  const invalid = createMediaPolicy({ ...ledger, withdrawals: null })
  const state = { policy: previous, fault: '', checks: 0, queries: 0, beforeLoad: undefined, afterDecision: undefined }
  const first = { ...ledger, revision: 1 }
  const second = { ...first, revision: 2, withdrawals: [{ url, sha256, withdrawnAt: at, reason: '測試撤回' }] }
  const history = [mediaRevision(first).binding]
  const db = { async $queryRaw() {
    if (state.offline) throw Error('權威失聯')
    return history.slice(0, 2)
  } }
  const replica = source => {
    const gate = createMediaGate(source)
    return { resolve: (url, load) => gate.resolve(db, url, load) }
  }
  const server = createServer(async (req, res) => {
    state.checks++
    res.setHeader('Cache-Control', 'no-store')
    if (!state.legacy) res.setHeader('X-Media-Policy', 'revision-v1')
    if (req.url !== '/api/works' + url) return res.writeHead(404).end()
    if (state.fault === '429') return res.writeHead(429, { 'Retry-After': '60' }).end()
    if (state.fault === '503') return res.writeHead(503).end()
    if (state.fault === 'invalid') return res.writeHead(200).end('{}')
    if (state.fault === 'disconnect') return req.socket.destroy()
    const decision = await state.policy.resolve(url, async ids => {
      state.queries++
      if (state.fault === 'query') throw Error('合成資料庫錯誤')
      await state.beforeLoad?.()
      return ids.includes(row.id) && row.status === 'published' ? [row] : []
    }).catch(() => undefined)
    if (!decision) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(decision))
  })
  try {
    await writeFile(target, bytes, { flag: 'wx' })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    process.env.NEXT_PUBLIC_API_URL = origin
    const service = createMediaService({
      config: () => ({ directory, enabled: false }),
      async checkPublication(name, signal) {
        const decision = await checkPublication(name, signal)
        if (decision) await state.afterDecision?.()
        return decision
      },
    })
    const read = (mode, versioned = true) => service.read(new Request(origin + url + (versioned ? '?v=' + sha256 : ''), {
      method: mode === 'HEAD' ? 'HEAD' : 'GET', headers: mode === 'Range' ? { Range: 'bytes=0-1023' } : {},
    }), filename)
    await exercise({ read, row, state, previous, withdrawn, invalid, target, sha256, first, second, replica,
      revoke: () => history.unshift(mediaRevision(second).binding) })
  } finally {
    if (server.listening) {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    }
    assert.equal(path.dirname(await realpath(directory)), await realpath(root))
    await unlink(target)
    await rmdir(directory)
  }
}

export async function denied(response, status = 404) {
  assert.equal(response.status, status)
  assert.match(response.headers.get('cache-control'), /no-store/)
  assert.equal(response.headers.has('content-range'), false)
  if (response.body) {
    assert.match(response.headers.get('content-type'), /^application\/json/)
    assert.ok((await response.json()).code)
  }
}
