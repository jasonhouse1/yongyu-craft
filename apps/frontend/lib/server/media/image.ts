import 'server-only'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import path from 'node:path'
import { cancelled, checkSignal, MediaError, policy, unavailable } from './policy'

export interface ImageResult { bytes: Buffer; rssKiB: number }
export type ImageProcessor = (input: Buffer, signal: AbortSignal) => Promise<ImageResult>

export const createImageProcessor = (onDecoding?: (pid: number) => void, outputLimit: number = policy.outputBytes): ImageProcessor => (input, signal) => {
  checkSignal(signal)
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--max-old-space-size=256', path.join(process.cwd(), 'lib/server/media/decoder.mjs')], {
      shell: false, windowsHide: true,
      env: { NODE_ENV: 'production', UV_THREADPOOL_SIZE: '1', VIPS_CONCURRENCY: '1',
        ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) },
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    }) as ChildProcessWithoutNullStreams
    const chunks: Buffer[] = []
    let outputSize = 0
    let diagnostic = ''
    let failure: Error | undefined
    const abort = () => { failure = cancelled(); child.kill('SIGKILL') }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    child.stdout.on('data', (chunk: Buffer) => {
      outputSize += chunk.length
      if (outputSize > Math.min(outputLimit, policy.outputBytes)) {
        failure = new MediaError(413, 'OUTPUT_TOO_LARGE', '處理後圖片過大')
        child.kill('SIGKILL')
      } else chunks.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (diagnostic.length + chunk.length > 2048) { failure = unavailable(); child.kill('SIGKILL') }
      else diagnostic += chunk.toString()
    })
    child.on('error', () => { failure = unavailable() })
    child.on('message', message => {
      if ((message as { event?: string }).event === 'decoding' && child.pid) onDecoding?.(child.pid)
    })
    child.stdin.on('error', () => {}) // Decoder may reject input before stdin finishes.
    // close, not kill/exit: all pipe I/O must finish before releasing the admission slot.
    child.on('close', code => {
      signal.removeEventListener('abort', abort)
      if (failure) return reject(failure)
      if (code === 3) return reject(new MediaError(413, 'OUTPUT_TOO_LARGE', '處理後圖片過大'))
      if (code === 4) return reject(new MediaError(408, 'IMAGE_TIMEOUT', '圖片處理逾時，請使用較小的圖片'))
      if (code !== 0) return reject(new MediaError(422, 'INVALID_IMAGE', '圖片無法處理，請使用有效的靜態 JPG、PNG 或 WebP'))
      let rssKiB = 0
      try { rssKiB = Number(JSON.parse(diagnostic).rssKiB) || 0 } catch { /* bounded diagnostic is never logged */ }
      resolve({ bytes: Buffer.concat(chunks), rssKiB })
    })
    child.stdin.end(input)
  })
}
export const processImage = createImageProcessor()
