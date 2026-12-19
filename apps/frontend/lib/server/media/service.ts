import 'server-only'
import { createHash, timingSafeEqual } from 'node:crypto'
import { mediaFilename } from '../../media-path'
import { checkPublication, notFound, type CheckPublication } from './access'
import { LocalMediaStorage, type StorageAdapter } from './storage'
import { processImage, type ImageProcessor } from './image'
import { cancelled, checkSignal, createAdmission, errorResponse, MediaError, policy, unavailable, type Admission } from './policy'

export interface MediaConfig { key?: string; origin?: string; directory?: string; enabled: boolean }
interface Dependencies { checkPublication?: CheckPublication; config: () => MediaConfig; storage?: StorageAdapter; image?: ImageProcessor; admission?: Admission; deadlineMs?: number }

function authorize(request: Request, config: MediaConfig, preview = false) {
  if (!config.key || !config.origin) throw unavailable()
  const raw = request.headers.get('cookie')?.split(';').map(v => v.trim()).filter(v => v.startsWith('admin_key=')) ?? []
  let candidate = ''
  try { if (raw.length === 1) candidate = decodeURIComponent(raw[0].slice('admin_key='.length)) } catch { /* rejected below */ }
  const digest = (value: string) => createHash('sha256').update(value).digest()
  if (!candidate || candidate.length > 1024 || !timingSafeEqual(digest(candidate), digest(config.key))) {
    throw new MediaError(401, 'UNAUTHORIZED', '請先登入後台')
  }
  let trusted: URL
  try { trusted = new URL(config.origin) } catch { throw unavailable() }
  if (!['http:', 'https:'].includes(trusted.protocol) || trusted.origin !== config.origin) throw unavailable()
  if (preview) {
    const site = request.headers.get('sec-fetch-site')
    const origin = request.headers.get('origin')
    if ((site && site !== 'same-origin' && site !== 'none') || (origin && origin !== trusted.origin)) {
      throw new MediaError(403, 'PREVIEW_ORIGIN', '預覽來源驗證失敗')
    }
    return
  }
  if (request.headers.get('origin') !== trusted.origin || request.headers.get('x-media-upload') !== '1') {
    throw new MediaError(403, 'UPLOAD_ORIGIN', '上傳來源驗證失敗')
  }
}

async function readFile(request: Request, signal: AbortSignal): Promise<Buffer> {
  const type = request.headers.get('content-type') ?? ''
  if (!/^multipart\/form-data;\s*boundary=/i.test(type) || type.length > 256) throw new MediaError(400, 'INVALID_FORM', '請提供單張圖片')
  const declared = request.headers.get('content-length')
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > policy.multipartBytes)) throw new MediaError(413, 'UPLOAD_TOO_LARGE', '圖片不可超過 10 MiB')
  if (!request.body) throw new MediaError(400, 'INVALID_FORM', '請提供單張圖片')
  const reader = request.body.getReader()
  let rejectAbort!: (error: Error) => void
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject })
  const abort = () => rejectAbort(cancelled())
  signal.addEventListener('abort', abort, { once: true })
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    checkSignal(signal)
    while (true) {
      const part = await Promise.race([reader.read(), aborted])
      checkSignal(signal)
      if (part.done) break
      size += part.value.byteLength
      if (size > policy.multipartBytes) throw new MediaError(413, 'UPLOAD_TOO_LARGE', '圖片不可超過 10 MiB')
      chunks.push(part.value)
    }
  } finally {
    signal.removeEventListener('abort', abort)
    // Do not destroy an incomplete Node HTTP request before sending its error response.
    // Releasing the reader stops reads; Connection: close closes transport after 408/413.
    reader.releaseLock()
  }
  checkSignal(signal)
  const bounded = Buffer.concat(chunks)
  const boundary = /^multipart\/form-data;\s*boundary=(?:"([A-Za-z0-9'()+_,.\/:=?-]{1,70})"|([A-Za-z0-9'()+_,.\/:=?-]{1,70}))$/i.exec(type)
  if (!boundary) throw new MediaError(400, 'INVALID_FORM', '請提供單張圖片')
  const token = boundary[1] ?? boundary[2]
  const prefix = Buffer.from(`--${token}\r\n`)
  const divider = Buffer.from(`\r\n--${token}`)
  const headerEnd = bounded.indexOf('\r\n\r\n', prefix.length)
  const ending = bounded.indexOf(divider, Math.max(headerEnd + 4, prefix.length))
  const suffix = ending >= 0 ? bounded.subarray(ending).toString('ascii') : ''
  // Before the general parser, cap headers and prove this is exactly one part.
  // This prevents a small-field multipart flood from allocating unbounded entries.
  if (!bounded.subarray(0, prefix.length).equals(prefix) || headerEnd < 0 || headerEnd > 8192 ||
      ![`\r\n--${token}--`, `\r\n--${token}--\r\n`].includes(suffix)) {
    throw new MediaError(400, 'INVALID_FORM', '請提供單張圖片')
  }
  let form: FormData
  try {
    form = await new Request('http://media.invalid', {
      method: 'POST', headers: { 'content-type': type }, body: new Uint8Array(bounded),
    }).formData()
  } catch { throw new MediaError(400, 'INVALID_FORM', '請提供單張圖片') }
  checkSignal(signal)
  const entries = [...form.entries()]
  const file = form.get('file')
  if (entries.length !== 1 || entries[0][0] !== 'file' || !file || typeof file === 'string' || file.size === 0) throw new MediaError(400, 'INVALID_FORM', '請提供單張圖片')
  if (file.size > policy.inputBytes) throw new MediaError(413, 'UPLOAD_TOO_LARGE', '圖片不可超過 10 MiB')
  const bytes = Buffer.from(await file.arrayBuffer())
  const actual = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png'
    : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'image/jpeg'
    : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : ''
  if (!actual || file.type !== actual) throw new MediaError(415, 'UNSUPPORTED_IMAGE', '僅接受實際格式相符的 JPG、PNG 或 WebP')
  return bytes
}

export function createMediaService(dependencies: Dependencies) {
  const admission = dependencies.admission ?? createAdmission()
  const image = dependencies.image ?? processImage
  const reads = createAdmission({ concurrent: 16, perMinute: Number.MAX_SAFE_INTEGER })
  const stores = new Map<string, StorageAdapter>()
  function storage(config: MediaConfig) {
    if (dependencies.storage) return dependencies.storage
    if (!config.directory) throw unavailable()
    let store = stores.get(config.directory)
    if (!store) { store = new LocalMediaStorage(config.directory); stores.set(config.directory, store) }
    return store
  }
  const delivery = {
    async upload(request: Request): Promise<Response> {
      let release: (() => void) | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      const controller = new AbortController()
      const abort = () => controller.abort()
      try {
        const config = dependencies.config()
        authorize(request, config)
        if (!config.enabled || !config.directory) throw unavailable()
        release = admission.acquire()
        request.signal.addEventListener('abort', abort, { once: true })
        if (request.signal.aborted) abort()
        timer = setTimeout(abort, dependencies.deadlineMs ?? policy.deadlineMs)
        const bytes = await readFile(request, controller.signal)
        const output = await image(bytes, controller.signal)
        checkSignal(controller.signal)
        const filename = await storage(config).put(output.bytes, controller.signal)
        return Response.json({ url: `/media/${filename}` }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) { return errorResponse(controller.signal.aborted ? cancelled() : error) }
      finally {
        if (timer) clearTimeout(timer)
        request.signal.removeEventListener('abort', abort)
        release?.()
      }
    },
    async serve(request: Request, filename: string, preview: boolean): Promise<Response> {
      const controller = new AbortController()
      let cancelBody: (() => void) | undefined
      const abort = () => { controller.abort(); cancelBody?.() }
      const timer = setTimeout(abort, dependencies.deadlineMs ?? policy.deadlineMs)
      let release: (() => void) | undefined
      let streaming = false
      const finish = () => { clearTimeout(timer); request.signal.removeEventListener('abort', abort); release?.() }
      request.signal.addEventListener('abort', abort, { once: true })
      if (request.signal.aborted) abort()
      try {
        const config = dependencies.config()
        if (preview) authorize(request, config, true)
        if (!mediaFilename.test(filename)) throw notFound()
        release = reads.acquire()
        let digest: string | undefined
        if (!preview) {
          digest = await dependencies.checkPublication?.(filename, controller.signal)
          const query = new URL(request.url).search
          if (!digest || !/^[a-f0-9]{64}$/.test(digest) || (query && query !== '?v=' + digest)) throw notFound()
        }
        checkSignal(controller.signal)
        const stored = await storage(config).get(filename, controller.signal, request.method === 'HEAD', digest, request.headers.get('range'))
        let body: ReadableStream<Uint8Array> | null = null
        if (stored.body) {
          const reader = stored.body.getReader()
          let outgoing: ReadableStreamDefaultController<Uint8Array> | undefined
          cancelBody = () => {
            void reader.cancel().catch(() => {}).finally(finish)
            try { outgoing?.error(new Error('Media read interrupted')) } catch { /* already closed */ }
          }
          body = new ReadableStream<Uint8Array>({
            start(output) { outgoing = output },
            async pull(output) {
              try {
                const part = await reader.read()
                if (part.done) { output.close(); finish() } else output.enqueue(part.value)
              } catch { output.error(new Error('Media read interrupted')); finish() }
            },
            async cancel(reason) { try { await reader.cancel(reason) } finally { finish() } },
          }, { highWaterMark: 0 })
          streaming = true
        }
        return new Response(body, { status: stored.contentRange ? 206 : 200, headers: {
          'Accept-Ranges': 'bytes', ...(stored.contentRange && { 'Content-Range': stored.contentRange }),
          'Content-Type': filename.endsWith('.mp4') ? 'video/mp4' : 'image/webp', 'Content-Length': String(stored.size), 'X-Content-Type-Options': 'nosniff',
          'Cache-Control': preview ? 'private, no-store' : 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'; sandbox",
        } })
      } catch (error) {
        const response = errorResponse(error)
        if (preview) response.headers.set('Cache-Control', 'private, no-store')
        if (request.method === 'HEAD') return new Response(null, { status: response.status, headers: response.headers })
        return response
      } finally { if (!streaming) finish() }
    },
  }
  return {
    upload: delivery.upload,
    read: (request: Request, filename: string) => delivery.serve(request, filename, false),
    preview: (request: Request, filename: string) => delivery.serve(request, filename, true),
  }
}

const globalMedia = globalThis as typeof globalThis & { sec001Media?: ReturnType<typeof createMediaService> }
export const mediaService = globalMedia.sec001Media ??= createMediaService({ checkPublication, config: () => ({
  key: process.env.ADMIN_SECRET_KEY, origin: process.env.MEDIA_TRUSTED_ORIGIN,
  directory: process.env.MEDIA_STORAGE_DIR, enabled: process.env.MEDIA_UPLOAD_ENABLED === 'true',
}) })
