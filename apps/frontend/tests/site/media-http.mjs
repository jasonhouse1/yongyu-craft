import { randomUUID, createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { tsImport } from 'tsx/esm/api'

export async function setupMedia(dir) {
  const { createMediaPolicy } = await tsImport('../../../backend/src/modules/work/public-media.ts', import.meta.url)
  const storage = path.join(dir, 'private-media')
  mkdirSync(storage, { mode: 0o700 })
  const session = randomUUID()
  const filename = randomUUID() + '.webp'
  const url = '/media/' + filename
  const bytes = await sharp({ create: { width: 9, height: 7, channels: 3, background: 'white' } }).webp().toBuffer()
  writeFileSync(path.join(storage, filename), bytes)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const row = { id: 'sample', status: 'draft', images: [], coverImage: url }
  const grant = { workId: row.id, url, sha256, kind: 'image', scope: 'public-work',
    approvedBy: '本機測試', approvedAt: '2020-01-01T00:00:00.000Z' }
  const ledger = { version: 1, approvals: [grant], withdrawals: [] }
  const versioned = url + '?v=' + sha256
  return {
    env: { MEDIA_STORAGE_DIR: storage, ADMIN_SECRET_KEY: session, MEDIA_TRUSTED_ORIGIN: 'http://127.0.0.1:4311' },
    async resolve(route, reply) {
      const decision = await createMediaPolicy(ledger).resolve(route.slice('/api/works'.length), async () => [row])
      return decision ? reply(decision) : reply({}, 404)
    },
    async check(site) {
      const read = (route, headers = {}, method = 'GET') => fetch(site + route, { method, headers, redirect: 'manual' })
      for (const request of [read(url), read(url, {}, 'HEAD'), read(url, { range: 'bytes=2-4' })]) {
        assert.equal((await request).status, 404)
      }
      const preview = '/api/admin' + url
      const guest = await read(preview)
      assert.equal(guest.status, 401)
      assert.match(guest.headers.get('cache-control'), /private.*no-store/)
      const authorized = await read(preview, { cookie: 'admin_key=' + session })
      assert.equal(authorized.status, 200)
      assert.match(authorized.headers.get('cache-control'), /private.*no-store/)
      assert.deepEqual(Buffer.from(await authorized.arrayBuffer()), bytes)
      row.status = 'published'
      for (const route of [url, versioned]) {
        const publicFile = await read(route)
        assert.equal(publicFile.status, 200)
        assert.match(publicFile.headers.get('cache-control'), /no-store/)
        assert.deepEqual(Buffer.from(await publicFile.arrayBuffer()), bytes)
      }
      const partial = await read(versioned, { range: 'bytes=2-4' })
      assert.equal(partial.status, 206)
      assert.deepEqual(Buffer.from(await partial.arrayBuffer()), bytes.subarray(2, 5))
      ledger.withdrawals.push({ url, sha256, withdrawnAt: grant.approvedAt, reason: '測試撤回' })
      for (const route of [url, versioned]) {
        for (const [method, headers] of [['GET', {}], ['HEAD', {}], ['GET', { range: 'bytes=2-4', cookie: 'member=sample' }]]) {
          const response = await read(route, headers, method)
          assert.equal(response.status, 404)
          assert.match(response.headers.get('cache-control'), /no-store/)
        }
      }
      console.log('PASS Next HTTP 草稿、預覽、核准、分段、撤回與無快取')
    },
  }
}
