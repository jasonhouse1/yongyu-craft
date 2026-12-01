import path from 'node:path'
import { lstat, realpath, opendir } from 'node:fs/promises'
import { AuditError, fail, within, normalized, safeRelative, fingerprint } from './path-policy.mjs'
import { uuidFile } from './references.mjs'

export const LIMITS = Object.freeze({ entries: 10_000, directories: 1000, depth: 8, errors: 50, durationMs: 15_000 })
export function boundedLimits(requested = {}) {
  const result = { ...LIMITS }
  for (const [key, value] of Object.entries(requested)) {
    if (!(key in LIMITS) || !Number.isSafeInteger(value) || value < 1 || value > LIMITS[key]) fail('INVALID_LIMITS')
    result[key] = value
  }
  return result
}
export async function scanRoots(roots, requestedLimits) {
  const limits = boundedLimits(requestedLimits); const deadline = performance.now() + limits.durationMs
  const files = []; const errors = []; let entries = 0; let directories = 0; let stopped = false
  function error(code, root, relative) {
    if (errors.length < limits.errors) errors.push({ code, root, relative: safeRelative(relative) })
    if (errors.length >= limits.errors) stopped = true
  }
  function budget() { if (performance.now() > deadline) fail('SCAN_DEADLINE') }
  async function walk(root, relative, depth) {
    if (stopped) return
    budget()
    if (depth > limits.depth) fail('DEPTH_LIMIT')
    if (++directories > limits.directories) fail('DIRECTORY_LIMIT')
    const full = path.join(root.path, relative)
    try {
      const first = await lstat(full, { bigint: true })
      if (first.isSymbolicLink() || !first.isDirectory()) { error('LINK_OR_DIRECTORY_CHANGED', root.name, relative); return }
      const canonical = await realpath(full)
      if (!within(root.path, canonical) || normalized(canonical) !== normalized(full)) { error('PATH_ESCAPE', root.name, relative); return }
      const children = []
      for await (const entry of await opendir(full, { bufferSize: 32 })) {
        budget(); if (++entries > limits.entries) fail('ENTRY_LIMIT')
        children.push(entry.name)
      }
      children.sort()
      for (const name of children) {
        if (stopped) break
        budget()
        const child = relative ? relative + '/' + name : name
        if (child.length > 512) fail('PATH_LENGTH_LIMIT')
        const target = path.join(root.path, child)
        try {
          const stat = await lstat(target, { bigint: true })
          if (stat.isSymbolicLink()) { error('LINK_REFUSED', root.name, child); continue }
          if (stat.isDirectory()) { await walk(root, child, depth + 1); continue }
          if (!stat.isFile()) { error('SPECIAL_FILE_REFUSED', root.name, child); continue }
          if (stat.size < 0n || stat.size > BigInt(Number.MAX_SAFE_INTEGER)) fail('BYTE_LIMIT')
          if (fingerprint(await lstat(target, { bigint: true })) !== fingerprint(stat)) { error('FILE_CHANGED', root.name, child); continue }
          budget()
          const temporary = /^\.[0-9a-f-]+\.tmp$/u.test(name) || /\.tmp$/iu.test(name)
          const kind = temporary ? 'temporary' : root.name === 'media' && !relative && uuidFile.test(name) ? 'new_public_image' : root.name === 'public' && child.startsWith('images/works/') && /\.(png|jpe?g|webp|gif|avif)$/iu.test(name) ? 'legacy_image' : 'other'
          files.push({ root: root.name, relative: child, bytes: Number(stat.size), kind, hidden: child.split('/').some(p => p.startsWith('.')) })
        } catch (e) {
          if (e instanceof AuditError) throw e
          error(e.code === 'EACCES' || e.code === 'EPERM' ? 'PERMISSION_DENIED' : 'ENTRY_CHANGED_OR_UNREADABLE', root.name, child)
        }
      }
      if (fingerprint(await lstat(full, { bigint: true })) !== fingerprint(first)) error('DIRECTORY_CHANGED', root.name, relative)
      budget()
    } catch (e) {
      if (e instanceof AuditError) throw e
      error(e.code === 'EACCES' || e.code === 'EPERM' ? 'PERMISSION_DENIED' : 'DIRECTORY_UNREADABLE', root.name, relative)
    }
  }
  for (const root of roots) await walk(root, '', 0)
  return { files, errors, complete: errors.length === 0, entries, directories, errorLimitReached: stopped }
}
