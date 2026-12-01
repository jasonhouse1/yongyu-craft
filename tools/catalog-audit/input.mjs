import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { InputError, MAX_INPUT_BYTES } from './audit.mjs'

// Lexical checks must run before lstat/open: filesystem drivers may contact a
// network share even when Node's socket/fetch APIs are disabled.
function localPath(filename) {
  if (typeof filename !== 'string' || !filename || filename === '-' || /[\u0000-\u001f\u007f]/u.test(filename)) return false
  const normalized = filename.replaceAll('\\', '/')
  if (normalized.startsWith('//') || /^\/(?:\?\?|Device|DosDevices|GLOBALROOT|GLOBAL\?\?)(?:\/|$)/iu.test(normalized)) return false
  if (/^[a-z][a-z0-9+.-]*:/iu.test(filename) && !/^[a-z]:[\\/]/iu.test(filename)) return false
  // Reject Windows devices consistently on every OS, including NUL.json.
  return !normalized.split('/').some(part => /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]|CONIN\$|CONOUT\$)(?:[ .]|$)/iu.test(part))
}

export async function readCatalogFile(filename) {
  let handle
  try {
    if (!localPath(filename)) {
      throw new InputError('INPUT_PATH', '只接受明確指定的本機一般 JSON 檔案，不支援 URL、UNC、裝置路徑或 stdin')
    }
    const info = await lstat(filename)
    if (!info.isFile() || info.isSymbolicLink()) throw new InputError('INPUT_FILE', '輸入必須是一般檔案，不接受目錄或符號連結')
    if (info.size > MAX_INPUT_BYTES) throw new InputError('INPUT_SIZE', '輸入超過 8 MiB 上限')
    handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    const opened = await handle.stat()
    if (!opened.isFile() || opened.ino !== info.ino || opened.dev !== info.dev) throw new InputError('INPUT_FILE', '讀取前檔案已變更，請使用穩定快照')
    const chunks = []; let size = 0
    while (true) {
      const buffer = Buffer.alloc(64 * 1024)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
      if (!bytesRead) break
      size += bytesRead
      if (size > MAX_INPUT_BYTES) throw new InputError('INPUT_SIZE', '輸入超過 8 MiB 上限')
      chunks.push(buffer.subarray(0, bytesRead))
    }
    let content
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)) }
    catch { throw new InputError('INPUT_UTF8', '輸入必須是有效 UTF-8 JSON') }
    try { return JSON.parse(content) }
    catch { throw new InputError('INPUT_JSON', 'JSON 無效或內容空白，未輸出輸入片段') }
  } catch (error) {
    if (error instanceof InputError) throw error
    throw new InputError('INPUT_READ', '無法讀取指定檔案，未輸出實體路徑或原始錯誤')
  } finally { await handle?.close() }
}
