import 'server-only'
import { constants } from 'node:fs'
import { lstat, realpath, readdir, statfs, open, link, unlink } from 'node:fs/promises'
import path from 'node:path'
import { mediaFilename } from '../../media-path'
import { byteRange, notFound } from './access'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { checkSignal, MediaError, policy, unavailable } from './policy'
interface StorageOptions { quota: number; free: number; id: () => string; tempId?: () => string; onStage?: (stage: 'written' | 'published') => void | Promise<void> }

export const filenamePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/
export interface StoredImage { body: ReadableStream<Uint8Array> | null; size: number; contentRange?: string }
export interface StorageAdapter {
  put(bytes: Buffer, signal: AbortSignal): Promise<string>
  get(filename: string, signal: AbortSignal, head?: boolean, sha256?: string, range?: string | null): Promise<StoredImage>
}

export class LocalMediaStorage implements StorageAdapter {
  private tail: Promise<void> = Promise.resolve()
  constructor(private readonly root: string, private readonly options: StorageOptions = {
    quota: policy.storageBytes as number, free: policy.freeBytes as number, id: randomUUID as () => string,
  }) {}

  private async directory(writing = false) {
    if (!path.isAbsolute(this.root)) throw unavailable()
    for (const folder of ['public', '.next']) {
      const relative = path.relative(path.resolve(folder), this.root)
      if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) throw unavailable()
    }
    const info = await lstat(this.root)
    const canonical = await realpath(this.root)
    const normalize = (value: string) => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value)
    if (!info.isDirectory() || info.isSymbolicLink() || normalize(canonical) !== normalize(this.root)) throw unavailable()
    if (writing && process.platform !== 'win32' && (info.mode & 0o200) === 0) throw unavailable()
    // The dedicated root and its parents must be writable only by the service operator.
    if (process.platform !== 'win32' && (info.mode & 0o022) !== 0) throw unavailable()
  }

  async put(bytes: Buffer, signal: AbortSignal): Promise<string> {
    let release!: () => void
    const previous = this.tail
    this.tail = new Promise<void>(resolve => { release = resolve })
    try {
      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(new MediaError(408, 'UPLOAD_CANCELLED', '上傳逾時或已取消'))
        signal.addEventListener('abort', abort, { once: true })
        if (signal.aborted) abort()
        void previous.then(() => { signal.removeEventListener('abort', abort); resolve() })
      })
    } catch (error) { void previous.then(release); throw error }
    let temp: string | undefined
    let final: string | undefined
    let published = false
    let complete = false
    try {
      checkSignal(signal)
      await this.directory(true)
      if (bytes.length > policy.outputBytes) throw new MediaError(413, 'OUTPUT_TOO_LARGE', '處理後圖片過大')
      const files = await readdir(this.root, { withFileTypes: true })
      // Retained temporary files count; reserve one persistent entry for this upload.
      // Its single owned temp is an additional, bounded entry until publication ends.
      if (files.length >= 5000) throw new MediaError(507, 'MEDIA_CAPACITY', '圖片儲存容量不足')
      let used = 0
      for (const file of files) {
        if (!file.isFile() || file.isSymbolicLink()) throw unavailable()
        used += (await lstat(path.join(this.root, file.name))).size
        checkSignal(signal)
      }
      const disk = await statfs(this.root)
      if (used + bytes.length > this.options.quota || disk.bavail * disk.bsize < bytes.length + this.options.free) {
        throw new MediaError(507, 'MEDIA_CAPACITY', '圖片儲存容量不足')
      }
      const name = `${this.options.id()}.webp`
      if (!filenamePattern.test(name)) throw unavailable()
      final = path.join(this.root, name)
      const temporaryId = this.options.tempId?.() ?? randomUUID()
      if (!filenamePattern.test(`${temporaryId}.webp`)) throw unavailable()
      const candidate = path.join(this.root, `.${temporaryId}.tmp`)
      const handle = await open(candidate, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600)
      // Only a successful exclusive create grants ownership for finally cleanup.
      temp = candidate
      try {
        await handle.writeFile(bytes, { signal })
        await this.options.onStage?.('written')
        checkSignal(signal)
        await handle.sync()
      } finally { await handle.close() }
      checkSignal(signal)
      // Hard-link publication is atomic and fails if ANY destination already exists.
      await link(temp, final)
      published = true
      await this.options.onStage?.('published')
      checkSignal(signal)
      await unlink(temp)
      temp = undefined
      checkSignal(signal)
      complete = true
      return name
    } catch (error) {
      if (signal.aborted) checkSignal(signal)
      if (error instanceof MediaError) throw error
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOSPC' || code === 'EDQUOT') throw new MediaError(507, 'MEDIA_CAPACITY', '圖片儲存容量不足')
      throw unavailable()
    } finally {
      // Finish cleanup before admitting the next writer; never delete a pre-existing final.
      try {
        if (temp) await unlink(temp).catch(() => {})
        if (published && !complete && final) await unlink(final).catch(() => {})
      } finally { release() }
    }
  }

  async get(filename: string, signal: AbortSignal, head = false, sha256?: string, range?: string | null): Promise<StoredImage> {
    if (!mediaFilename.test(filename)) throw new MediaError(404, 'MEDIA_NOT_FOUND', '找不到圖片')
    try {
      checkSignal(signal)
      await this.directory()
      const target = path.join(this.root, filename)
      const info = await lstat(target)
      if (!info.isFile() || info.isSymbolicLink()) throw new MediaError(404, 'MEDIA_NOT_FOUND', '找不到圖片')
      const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
      let streaming = false
      try {
        const opened = await handle.stat()
        if (!opened.isFile() || opened.size > policy.outputBytes || opened.ino !== info.ino || opened.dev !== info.dev) {
          throw new MediaError(404, 'MEDIA_NOT_FOUND', '找不到圖片')
        }
        checkSignal(signal)
        const part = byteRange(range ?? null, opened.size)
        const meta = part ? {
          size: part.end - part.start + 1, contentRange: 'bytes ' + part.start + '-' + part.end + '/' + opened.size,
        } : { size: opened.size }
        if (sha256 !== undefined) {
          // 核對及交付同一份有上限的內容，避免查核後檔案遭替換。HEAD／Range 也要驗完整版本。
          const bytes = Buffer.alloc(opened.size)
          let offset = 0
          while (offset < bytes.length) {
            checkSignal(signal)
            const { bytesRead } = await handle.read(bytes, offset, Math.min(65536, bytes.length - offset), offset)
            if (!bytesRead) throw notFound()
            offset += bytesRead
          }
          if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw notFound()
          checkSignal(signal)
          if (head) return { body: null, ...meta }
          let cursor = part?.start ?? 0
          const limit = cursor + meta.size
          return { ...meta, body: new ReadableStream<Uint8Array>({
            pull(controller) {
              if (cursor >= limit) return controller.close()
              const end = Math.min(cursor + 65536, limit)
              controller.enqueue(bytes.subarray(cursor, end))
              cursor = end
            },
          }, { highWaterMark: 0 }) }
        }
        if (head) return { body: null, ...meta }
        const stream = handle.createReadStream({ ...part, autoClose: true, highWaterMark: 64 * 1024, signal })
        streaming = true
        return { body: Readable.toWeb(stream) as ReadableStream<Uint8Array>, ...meta }
      } finally { if (!streaming) await handle.close() }
    } catch (error) {
      if (signal.aborted) checkSignal(signal)
      if (error instanceof MediaError) throw error
      if (['ENOENT', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        throw new MediaError(404, 'MEDIA_NOT_FOUND', '找不到圖片')
      }
      throw unavailable()
    }
  }
}
