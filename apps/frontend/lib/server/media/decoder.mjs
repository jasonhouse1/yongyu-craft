import sharp from 'sharp'

// This process receives bounded bytes only. No secrets or request paths are inherited.
sharp.concurrency(1)
sharp.cache(false)
const maxInput = 10 * 1024 * 1024
const chunks = []
let count = 0
try {
  for await (const chunk of process.stdin) {
    count += chunk.length
    if (count > maxInput) throw new Error('LIMIT')
    chunks.push(chunk)
  }
  const input = Buffer.concat(chunks)
  // JPEG multi-picture (MPO/MPF) must not silently become its first picture.
  if (input[0] === 255 && input[1] === 216) {
    let offset = 2
    while (offset + 4 <= input.length && input[offset] === 255) {
      while (input[offset] === 255) offset++
      const marker = input[offset++]
      if (marker === 0xda || marker === 0xd9) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
      const length = input.readUInt16BE(offset)
      if (length < 2 || length > input.length - offset) throw new Error('INVALID')
      if (marker === 0xe2 && input.subarray(offset + 2, offset + 6).equals(Buffer.from([77, 80, 70, 0]))) throw new Error('INVALID')
      offset += length
    }
  }
  // Reject animation containers even if a decoder would silently select frame one.
  if (input.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) {
    for (let offset = 8; offset + 12 <= input.length;) {
      const length = input.readUInt32BE(offset)
      if (length > input.length - offset - 12) throw new Error('INVALID')
      if (input.toString('ascii', offset + 4, offset + 8) === 'acTL') throw new Error('INVALID')
      if (input.toString('ascii', offset + 4, offset + 8) === 'IEND') break
      offset += length + 12
    }
  }
  if (input.toString('ascii', 0, 4) === 'RIFF' && input.toString('ascii', 8, 12) === 'WEBP') {
    for (let offset = 12; offset + 8 <= input.length;) {
      const length = input.readUInt32LE(offset + 4)
      const type = input.toString('ascii', offset, offset + 4)
      if (length > input.length - offset - 8 || type === 'ANIM' || type === 'ANMF') throw new Error('INVALID')
      offset += length + 8 + (length % 2)
    }
  }
  const image = sharp(input, { limitInputPixels: 40_000_000, failOn: 'warning' })
  const metadata = await image.metadata()
  if (!['jpeg', 'png', 'webp'].includes(metadata.format) || (metadata.pages ?? 1) !== 1) throw new Error('INVALID')
  process.send?.({ event: 'decoding' })
  const output = await image.autoOrient()
    .resize({ width: 4096, height: 4096, fit: 'inside', withoutEnlargement: true })
    .withIccProfile('srgb', { attach: true })
    .webp({ lossless: true, effort: 2 })
    .timeout({ seconds: 10 }).toBuffer()
  if (output.length > 20 * 1024 * 1024) throw new Error('LIMIT')
  process.stderr.write(JSON.stringify({ rssKiB: process.resourceUsage().maxRSS }))
  process.stdout.write(output)
} catch (error) {
  process.exitCode = error instanceof Error && error.message === 'LIMIT' ? 3
    : error instanceof Error && /timeout|timed out/i.test(error.message) ? 4 : 2
}
