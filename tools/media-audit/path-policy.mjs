import path from 'node:path'
import { lstat, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'

export class AuditError extends Error { constructor(code) { super(code); this.code = code } }
export const fail = code => { throw new AuditError(code) }
export const normalized = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value)
export function localPath(value) {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\u0000-\u001f\u007f]/u.test(value)) fail('INPUT_PATH')
  const n = value.replaceAll('\\', '/')
  if (n.split('/').length > 64) fail('INPUT_PATH')
  if (n.startsWith('//') || /^\/(?:\?\?|Device|DosDevices|GLOBALROOT|GLOBAL\?\?)(?:\/|$)/iu.test(n)) fail('INPUT_PATH')
  if (/^[a-z][a-z0-9+.-]*:/iu.test(value) && !/^[a-z]:[\\/]/iu.test(value)) fail('INPUT_PATH')
  if (n.split('/').some(p => p === '..' || /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]|CONIN\$|CONOUT\$)(?:[ .]|$)/iu.test(p))) fail('INPUT_PATH')
  if (process.platform !== 'win32' && /^[a-z]:/iu.test(value)) fail('INPUT_PATH')
  return path.resolve(value)
}
export function within(root, target) {
  const relative = path.relative(normalized(root), normalized(target))
  return relative === '' || !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)
}
export async function verifyChain(full, kind) {
  let current = path.parse(full).root
  const parts = path.relative(current, full).split(path.sep).filter(Boolean)
  for (let index = -1; index < parts.length; index++) {
    if (index >= 0) current = path.join(current, parts[index])
    const stat = await lstat(current, { bigint: true })
    if (stat.isSymbolicLink()) fail('LINK_REFUSED')
    if (index < parts.length - 1 ? !stat.isDirectory() : kind === 'directory' ? !stat.isDirectory() : !stat.isFile()) fail('PATH_TYPE')
  }
  if (normalized(await realpath(full)) !== normalized(full)) fail('PATH_ALIAS_REFUSED')
}
export function safeRelative(value) {
  return value.length <= 512 && /^[a-z0-9._ /-]+$/iu.test(value) ? value : 'redacted-' + createHash('sha256').update(value).digest('hex').slice(0, 24)
}
export const fingerprint = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
