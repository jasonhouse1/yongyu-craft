import { constants } from 'node:fs'
import { open, lstat } from 'node:fs/promises'
import { fail, verifyChain, fingerprint } from './path-policy.mjs'

export const MAX_REFERENCE_BYTES = 2 * 1024 * 1024
export const MAX_REFERENCES = 10_000
export const uuidFile = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/u
export async function readReferences(filename) {
  await verifyChain(filename, 'file')
  const first = await lstat(filename, { bigint: true })
  if (first.size > BigInt(MAX_REFERENCE_BYTES)) fail('REFERENCE_BYTES')
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    if (fingerprint(await handle.stat({ bigint: true })) !== fingerprint(first)) fail('REFERENCE_CHANGED')
    const chunks = []; let bytes = 0
    for (;;) {
      const buffer = Buffer.alloc(64 * 1024); const result = await handle.read(buffer, 0, buffer.length, null)
      if (!result.bytesRead) break
      bytes += result.bytesRead; if (bytes > MAX_REFERENCE_BYTES) fail('REFERENCE_BYTES')
      chunks.push(buffer.subarray(0, result.bytesRead))
    }
    if (fingerprint(await handle.stat({ bigint: true })) !== fingerprint(first) || fingerprint(await lstat(filename, { bigint: true })) !== fingerprint(first)) fail('REFERENCE_CHANGED')
    let input
    try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) } catch { fail('REFERENCE_JSON') }
    return parseReferences(input)
  } finally { await handle.close() }
}
export function parseReferences(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Array.isArray(input.works) || input.works.length > 5000 || !['complete_works', 'partial_works', 'unknown'].includes(input.coverage)) fail('REFERENCE_SHAPE')
  const urls = []; let count = 0
  const add = value => {
    if (value === null || value === undefined || value === '') return
    if (typeof value !== 'string' || value.length > 2048) fail('REFERENCE_SHAPE')
    if (++count > MAX_REFERENCES) fail('REFERENCE_COUNT')
    urls.push(value)
  }
  for (const work of input.works) {
    if (!work || typeof work !== 'object' || Array.isArray(work)) fail('REFERENCE_SHAPE')
    add(work.coverImage)
    if (work.images !== undefined) {
      if (!Array.isArray(work.images) || work.images.length > 100) fail('REFERENCE_SHAPE')
      for (const image of work.images) {
        if (!image || typeof image !== 'object' || Array.isArray(image) || typeof image.url !== 'string' || !image.url) fail('REFERENCE_SHAPE')
        add(image.url)
      }
    }
  }
  return { coverage: input.coverage, works: input.works.length, occurrences: count, urls: [...new Set(urls)].sort() }
}
export function mapReference(value) {
  if (/[\u0000-\u0020\u007f\\]/u.test(value)) fail('REFERENCE_PATH')
  if (/^https?:\/\//iu.test(value)) {
    let u; try { u = new URL(value) } catch { fail('REFERENCE_PATH') }
    if (u.username || u.password) fail('REFERENCE_PATH')
    return { kind: 'external_unverified' }
  }
  if (!value.startsWith('/') || value.startsWith('//') || /[?#]/u.test(value)) fail('REFERENCE_PATH')
  let decoded; try { decoded = decodeURIComponent(value) } catch { fail('REFERENCE_PATH') }
  if (/%|[\u0000-\u001f\u007f\\]/u.test(decoded) || /%2f|%5c/iu.test(value)) fail('REFERENCE_PATH')
  const parts = decoded.split('/')
  if (parts.some((p, i) => i > 0 && (!p || p === '.' || p === '..' || p.includes(':') || /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:[ .]|$)/iu.test(p)))) fail('REFERENCE_PATH')
  if (decoded.startsWith('/media/')) {
    const relative = decoded.slice(7); if (!uuidFile.test(relative)) fail('REFERENCE_PATH')
    return { kind: 'local', root: 'media', relative }
  }
  if (decoded.startsWith('/images/works/')) return { kind: 'local', root: 'public', relative: decoded.slice(1) }
  return { kind: 'unmapped_local' }
}
