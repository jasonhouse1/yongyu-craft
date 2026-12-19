import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { createMediaService } from '../lib/server/media/service'
import { LocalMediaStorage } from '../lib/server/media/storage'

const origin = 'http://127.0.0.1:4311'
test('未附掛的實檔無法由匿名或會員 GET、HEAD、Range 取得', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'rh01-'))
  try {
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'white' } }).webp().toBuffer()
    const storage = new LocalMediaStorage(directory)
    const filename = await storage.put(bytes, new AbortController().signal)
    const service = createMediaService({ config: () => ({ directory, enabled: false }) })
    const results = []
    for (const cookie of ['', 'member=synthetic']) {
      for (const [method, range] of [['GET', ''], ['HEAD', ''], ['GET', 'bytes=0-1']]) {
        const res = await service.read(new Request(origin + '/media/' + filename, {
          method, headers: { cookie, ...(range && { range }) },
        }), filename)
        const data = Buffer.from(await res.arrayBuffer())
        results.push([res.status, data.equals(bytes), res.headers.get('cache-control')])
      }
    }
    assert.deepEqual(results, Array(6).fill([404, false, 'no-store']))
  } finally { await rm(directory, { recursive: true, force: true }) }
})

for (const extension of ['webp', 'mp4']) test(extension + ' 逐次核對授權、版本與實際位元組，預覽獨立驗權', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'rh02-'))
  const filename = randomUUID() + '.' + extension
  const bytes = extension === 'mp4' ? Buffer.from('synthetic mp4 range fixture')
    : await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).webp().toBuffer()
  const digest = createHash('sha256').update(bytes).digest('hex')
  const key = randomUUID()
  let allowed = true
  const service = createMediaService({
    config: () => ({ directory, key, origin, enabled: false }),
    checkPublication: async name => allowed && name === filename ? digest : undefined,
  })
  const read = (method = 'GET', range = '', query = '') => service.read(new Request(origin + '/media/' + filename + query, {
    method, headers: range ? { range } : {},
  }), filename)
  try {
    await writeFile(path.join(directory, filename), bytes)
    for (const query of ['', '?v=' + digest]) {
      const res = await read('GET', '', query)
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('cache-control'), 'no-store')
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes)
    }
    assert.equal((await read('GET', '', '?v=stale')).status, 404)
    const head = await read('HEAD')
    assert.equal(head.status, 200)
    assert.equal(head.body, null)
    assert.equal(Number(head.headers.get('content-length')), bytes.length)
    for (const [range, start, end] of [['bytes=1-3', 1, 4], ['bytes=-2', bytes.length - 2, bytes.length],
      ['bytes=4-', 4, bytes.length]] as const) {
      const part = await read('GET', range)
      assert.equal(part.status, 206)
      assert.equal(part.headers.get('content-range'), 'bytes ' + start + '-' + (end - 1) + '/' + bytes.length)
      assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(start, end))
    }
    for (const range of ['bytes=1-0', 'bytes=0-1,3-4', 'bytes=-0', 'bytes=99999-']) {
      assert.equal((await read('GET', range)).status, 416)
    }
    allowed = false
    for (const method of ['GET', 'HEAD']) for (const range of ['', 'bytes=0-2']) {
      assert.equal((await read(method, range)).status, 404)
    }
    const preview = (headers: Record<string, string>) => service.preview(new Request(origin, { headers }), filename)
    const cookie = 'admin_key=' + key
    for (const rejected of [await preview({}), await preview({ cookie: 'member=synthetic' }),
      await preview({ cookie: cookie + '; ' + cookie }), await preview({ cookie, 'sec-fetch-site': 'cross-site' })]) {
      assert.ok([401, 403].includes(rejected.status))
      assert.equal(rejected.headers.get('cache-control'), 'private, no-store')
    }
    const privateFile = await preview({ cookie })
    assert.equal(privateFile.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(Buffer.from(await privateFile.arrayBuffer()), bytes)
    allowed = true
    await writeFile(path.join(directory, filename), '替換內容')
    assert.equal((await read()).status, 404)
    assert.equal((await read('HEAD')).status, 404)
    assert.equal((await read('GET', 'bytes=0-1')).status, 404)
  } finally { await rm(directory, { recursive: true, force: true }) }
})
