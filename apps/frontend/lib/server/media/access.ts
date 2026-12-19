import 'server-only'
import { MediaError } from './policy'
import { hasMediaGate } from '../../media-protocol'

export type CheckPublication = (filename: string, signal: AbortSignal) => Promise<string | undefined>
export const notFound = () => new MediaError(404, 'MEDIA_NOT_FOUND', '找不到素材')

export const checkPublication: CheckPublication = async (filename, signal) => {
  const api = process.env.NEXT_PUBLIC_API_URL
  if (!api) return
  const target = new URL(api)
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) return
  const response = await fetch(new URL('/api/works/media/' + encodeURIComponent(filename), target), {
    cache: 'no-store', redirect: 'error', credentials: 'omit', signal,
  })
  if (response.status !== 200 || !hasMediaGate(response)) return
  const body = await response.json()
  if (typeof body?.sha256 === 'string' && /^[a-f0-9]{64}$/.test(body.sha256)) return body.sha256
}

export function byteRange(header: string | null, size: number) {
  if (header === null) return
  const match = /^bytes=(\d*)-(\d*)$/.exec(header)
  const invalid = () => new MediaError(416, 'RANGE_INVALID', '無效的讀取範圍')
  if (!match || (!match[1] && !match[2])) throw invalid()
  const a = Number(match[1])
  const b = Number(match[2])
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) throw invalid()
  const start = match[1] ? a : Math.max(0, size - b)
  const end = match[1] && match[2] ? Math.min(size - 1, b) : size - 1
  if (start > end || start >= size) throw invalid()
  return { start, end }
}
