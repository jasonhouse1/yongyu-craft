import 'server-only'

export const policy = {
  inputBytes: 10 * 1024 * 1024,
  multipartBytes: 10 * 1024 * 1024 + 64 * 1024,
  outputBytes: 20 * 1024 * 1024,
  pixels: 40_000_000,
  dimension: 4096,
  concurrent: 2,
  requestsPerMinute: 30,
  deadlineMs: 30_000,
  storageBytes: 1024 * 1024 * 1024,
  freeBytes: 64 * 1024 * 1024,
} as const

export class MediaError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message)
  }
}

export const unavailable = () => new MediaError(503, 'MEDIA_UNAVAILABLE', '圖片服務暫時無法使用')
export const cancelled = () => new MediaError(408, 'UPLOAD_CANCELLED', '上傳逾時或已取消')
export function checkSignal(signal: AbortSignal) {
  if (signal.aborted) throw cancelled()
}

export function errorResponse(error: unknown): Response {
  const safe = error instanceof MediaError ? error : unavailable()
  // Never log native errors, request headers, paths, or credentials.
  return Response.json({ error: safe.message, code: safe.code }, {
    status: safe.status,
    headers: { 'Cache-Control': 'no-store', 'Connection': 'close', ...(safe.status === 429 ? { 'Retry-After': '60' } : {}) },
  })
}

export interface Admission {
  acquire(): () => void
}

export function createAdmission(options = { concurrent: policy.concurrent as number, perMinute: policy.requestsPerMinute as number }) : Admission {
  let active = 0
  let started = 0
  let window = Date.now()
  return {
    acquire() {
      if (Date.now() - window >= 60_000) { window = Date.now(); started = 0 }
      if (active >= options.concurrent || started >= options.perMinute) {
        throw new MediaError(429, 'UPLOAD_LIMIT', '上傳忙碌中，請稍後再試')
      }
      active++; started++
      let released = false
      return () => { if (!released) { active--; released = true } }
    },
  }
}
