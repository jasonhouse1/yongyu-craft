import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile, symlink, readFile, chmod } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { createMediaService, type MediaConfig } from '../lib/server/media/service'
import { processImage, createImageProcessor } from '../lib/server/media/image'
import { LocalMediaStorage } from '../lib/server/media/storage'
import { createAdmission, policy, MediaError } from '../lib/server/media/policy'

const key = 'sec001-fictional-test-key-not-production'
const origin = 'http://127.0.0.1:4311'
const preview = (config: MediaConfig, method = 'GET') => new Request(origin, {
  method, headers: { cookie: 'admin_key=' + encodeURIComponent(config.key!) },
})
const signal = () => new AbortController().signal
const fixture = async (format: 'png' | 'jpeg' | 'webp' = 'png') => sharp({ create: { width: 64, height: 48, channels: 4, background: '#c49a5acc' } }).toFormat(format).toBuffer()
function request(bytes: Buffer, type = 'image/png', extra: Record<string, string> = {}, name = 'test.png', requestSignal?: AbortSignal) {
  const form = new FormData()
  form.set('file', new Blob([new Uint8Array(bytes)], { type }), name)
  return new Request(`${origin}/api/upload`, { method: 'POST', body: form, signal: requestSignal, headers: {
    cookie: `admin_key=${key}`, origin, 'x-media-upload': '1', ...extra,
  } })
}
async function setup(overrides: Partial<MediaConfig> = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'sec001-'))
  const config: MediaConfig = { key, origin, directory, enabled: true, ...overrides }
  return { directory, config, service: createMediaService({ config: () => config }), cleanup: () => rm(directory, { recursive: true, force: true }) }
}

for (const [name, config, headers, expected] of [
  ['anonymous', {}, { cookie: '' }, 401], ['wrong credential', {}, { cookie: 'admin_key=fake' }, 401],
  ['malformed cookie', {}, { cookie: 'admin_key=%XX' }, 401], ['duplicate cookies', {}, { cookie: `admin_key=${key}; admin_key=${key}` }, 401],
  ['missing secret', { key: undefined }, {}, 503], ['missing trusted origin', { origin: undefined }, {}, 503],
  ['missing origin', {}, { origin: '' }, 403], ['foreign origin', {}, { origin: 'https://attacker.invalid' }, 403],
  ['forged proxy origin', {}, { origin: 'https://attacker.invalid', host: 'attacker.invalid', 'x-forwarded-host': 'attacker.invalid' }, 403],
  ['missing CSRF header', {}, { 'x-media-upload': '' }, 403], ['writes disabled', { enabled: false }, {}, 503],
  ['storage unconfigured', { directory: undefined }, {}, 503],
] as [string, Partial<MediaConfig>, Record<string, string>, number][]) {
  test(`pre-body rejection: ${name}`, async () => {
    const context = await setup(config)
    let reads = 0; let decoded = 0; let written = 0
    const service = createMediaService({ config: () => context.config, image: async () => { decoded++; throw Error('must not decode') },
      storage: { put: async () => { written++; return '' }, get: async () => { throw Error() } } })
    const input = new Request(`${origin}/api/upload`, { method: 'POST', duplex: 'half', body: new ReadableStream({
      pull(controller) { reads++; controller.enqueue(new Uint8Array([1])); controller.close() },
    }, { highWaterMark: 0 }), headers: { cookie: `admin_key=${key}`, origin, 'x-media-upload': '1', ...headers } } as RequestInit)
    const response = await service.upload(input)
    assert.equal(response.status, expected)
    assert.equal(reads, 0); assert.equal(decoded, 0); assert.equal(written, 0)
    const error = await response.text()
    assert.ok(!error.includes(key)); assert.ok(!error.includes(context.directory))
    await context.cleanup()
  })
}

for (const format of ['png', 'jpeg', 'webp'] as const) test(`real ${format}: upload, authorized preview GET/HEAD, disabled writes retain previews`, async () => {
  const c = await setup()
  try {
    const response = await c.service.upload(request(await fixture(format), `image/${format}`))
    assert.equal(response.status, 200, await response.clone().text())
    const { url } = await response.json()
    assert.match(url, /^\/media\/[0-9a-f-]+\.webp$/)
    const filename = url.split('/').pop()
    c.config.enabled = false
    const get = await c.service.preview(preview(c.config), filename)
    assert.equal(get.status, 200); assert.equal(get.headers.get('content-type'), 'image/webp')
    assert.equal(get.headers.get('x-content-type-options'), 'nosniff')
    const metadata = await sharp(Buffer.from(await get.arrayBuffer())).metadata()
    assert.equal(metadata.width, 64); assert.equal(metadata.height, 48); assert.ok(metadata.icc)
    const head = await c.service.preview(preview(c.config, 'HEAD'), filename)
    assert.equal(head.status, 200); assert.equal(await head.text(), ''); assert.ok(Number(head.headers.get('content-length')) > 0)
    assert.equal((await c.service.upload(request(await fixture()))).status, 503)
    assert.equal((await readdir(c.directory)).length, 1)
  } finally { await c.cleanup() }
})

for (const [name, input, mime, status] of [
  ['HTML claiming PNG', Buffer.from('<html>not an image</html>'), 'image/png', 415],
  ['SVG claiming PNG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/png', 415],
  ['truncated PNG', Buffer.from([137,80,78,71,13,10,26,10,1,2,3]), 'image/png', 422],
  ['empty file', Buffer.alloc(0), 'image/png', 400],
] as const) test(`invalid input: ${name}`, async () => {
  const c = await setup()
  try { assert.equal((await c.service.upload(request(input, mime))).status, status); assert.deepEqual(await readdir(c.directory), []) }
  finally { await c.cleanup() }
})

test('MIME must match real image, duplicate files and text fields rejected', async () => {
  const c = await setup()
  try {
    assert.equal((await c.service.upload(request(await fixture(), 'image/jpeg'))).status, 415)
    for (const kind of ['duplicate', 'extra', 'missing']) {
      const form = new FormData()
      if (kind !== 'missing') form.append('file', new Blob([new Uint8Array(await fixture())], { type: 'image/png' }), 'x.png')
      form.append(kind === 'duplicate' ? 'file' : 'other', 'unexpected')
      assert.equal((await c.service.upload(new Request(origin, { method: 'POST', body: form, headers: { cookie: `admin_key=${key}`, origin, 'x-media-upload': '1' } }))).status, 400)
    }
  } finally { await c.cleanup() }
})

test('input byte boundary: exactly 10 MiB accepted; one byte over rejected', async () => {
  const c = await setup()
  try {
    const png = await fixture()
    const padded = Buffer.concat([png, Buffer.alloc(policy.inputBytes - png.length)])
    assert.equal((await c.service.upload(request(padded))).status, 200)
    assert.equal((await c.service.upload(request(Buffer.concat([padded, Buffer.from([0])])))).status, 413)
  } finally { await c.cleanup() }
})

for (const declared of [undefined, '1', String(policy.multipartBytes + 1)]) test(`stream body cap (Content-Length=${declared ?? 'absent'})`, async () => {
  const c = await setup()
  let sent = 0; let stopped = false
  try {
    const headers: Record<string,string> = { cookie: `admin_key=${key}`, origin, 'x-media-upload': '1', 'content-type': 'multipart/form-data; boundary=x' }
    if (declared) headers['content-length'] = declared
    const input = new Request(origin, { method: 'POST', duplex: 'half', headers, body: new ReadableStream({
      pull(controller) { sent++; controller.enqueue(new Uint8Array(1024 * 1024)) }, cancel() { stopped = true },
    }, { highWaterMark: 0 }) } as RequestInit)
    assert.equal((await c.service.upload(input)).status, 413)
    assert.ok(sent <= 11)
    await input.body?.cancel()
    assert.ok(stopped || sent === 0)
    assert.deepEqual(await readdir(c.directory), [])
  } finally { await c.cleanup() }
})

test('slow body timeout and client cancellation stop stream; capacity recovered', async () => {
  const c = await setup()
  const admission = createAdmission({ concurrent: 1, perMinute: 30 })
  const service = createMediaService({ config: () => c.config, admission, deadlineMs: 30 })
  try {
    for (const clientCancel of [false, true]) {
      let stopped = false
      const abort = new AbortController()
      const input = new Request(origin, { method: 'POST', duplex: 'half', signal: abort.signal,
        headers: { cookie: `admin_key=${key}`, origin, 'x-media-upload': '1', 'content-type': 'multipart/form-data; boundary=x' },
        body: new ReadableStream({ cancel() { stopped = true } }, { highWaterMark: 0 }),
      } as RequestInit)
      if (clientCancel) setTimeout(() => abort.abort(), 10)
      assert.equal((await service.upload(input)).status, 408)
      await input.body?.cancel()
      assert.ok(stopped)
    }
    const release = admission.acquire(); release()
  } finally { await c.cleanup() }
})

test('concurrency and rate limits span receive through storage', async () => {
  const c = await setup()
  let finish!: () => void
  const waiting = new Promise<void>(resolve => { finish = resolve })
  const admission = createAdmission({ concurrent: 2, perMinute: 2 })
  let entered = 0
  const service = createMediaService({ config: () => c.config, admission, image: async input => ({ bytes: input, rssKiB: 0 }),
    storage: { get: async () => { throw Error() }, put: async () => { entered++; await waiting; return 'test.webp' } } })
  try {
    const data = await fixture()
    const first = service.upload(request(data)); const second = service.upload(request(data))
    while (entered < 2) await new Promise(resolve => setTimeout(resolve, 5))
    assert.equal((await service.upload(request(data))).status, 429)
    finish(); assert.equal((await first).status, 200); assert.equal((await second).status, 200)
    assert.equal((await service.upload(request(data))).status, 429)
  } finally { finish(); await c.cleanup() }
})

test('storage quota, readonly root, collision and abort preserve existing data and clean temp', async () => {
  const c = await setup()
  try {
    const bytes = await fixture()
    await assert.rejects(new LocalMediaStorage(c.directory, { quota: 1, free: 0, id: () => '' }).put(bytes, signal()), (e: unknown) => e instanceof MediaError && e.status === 507)
    const id = '00000000-0000-4000-8000-000000000001'
    await writeFile(path.join(c.directory, `${id}.webp`), 'original')
    await assert.rejects(new LocalMediaStorage(c.directory, { quota: 1e6, free: 0, id: () => id }).put(bytes, signal()))
    assert.equal(await readFile(path.join(c.directory, `${id}.webp`), 'utf8'), 'original')
    const aborted = new AbortController(); aborted.abort()
    await assert.rejects(new LocalMediaStorage(c.directory).put(bytes, aborted.signal))
    assert.deepEqual(await readdir(c.directory), [`${id}.webp`])
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      await chmod(c.directory, 0o500)
      await assert.rejects(new LocalMediaStorage(c.directory).put(bytes, signal()))
      await chmod(c.directory, 0o700)
    }
  } finally { await chmod(c.directory, 0o700); await c.cleanup() }
})

test('path and symlink boundaries, unknown ID, dedicated root required', async () => {
  const c = await setup()
  const outside = await mkdtemp(path.join(os.tmpdir(), 'sec001-outside-'))
  try {
    for (const filename of ['../secret', '%2e%2e%2fsecret', 'x.html', '00000000-0000-4000-8000-000000000000.webp']) {
      assert.equal((await c.service.preview(preview(c.config), filename)).status, 404)
    }
    await writeFile(path.join(outside, 'secret'), 'outside')
    const filename = '00000000-0000-4000-8000-000000000002.webp'
    try {
      await symlink(path.join(outside, 'secret'), path.join(c.directory, filename))
      assert.equal((await c.service.preview(preview(c.config), filename)).status, 404)
      assert.equal((await c.service.upload(request(await fixture()))).status, 503)
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error }
    await assert.rejects(new LocalMediaStorage('relative/path').put(await fixture(), signal()))
  } finally { await c.cleanup(); await rm(outside, { recursive: true, force: true }) }
})

test('exclusive temporary collision preserves the pre-existing file and recovers the writer', async () => {
  const c = await setup()
  const id = '00000000-0000-4000-8000-000000000011'
  const temporaryId = '00000000-0000-4000-8000-000000000012'
  const temporaryName = `.${temporaryId}.tmp`
  try {
    const existing = Buffer.from('pre-existing temporary contents must survive')
    await writeFile(path.join(c.directory, temporaryName), existing)
    const store = new LocalMediaStorage(c.directory, { quota: 1_000_000, free: 0, id: () => id, tempId: () => temporaryId })
    await assert.rejects(store.put(await fixture(), signal()), (error: unknown) => error instanceof MediaError && error.status === 503)
    assert.deepEqual(await readFile(path.join(c.directory, temporaryName)), existing)
    assert.deepEqual(await readdir(c.directory), [temporaryName])
    // The same writer's serialization slot must also be released after EEXIST.
    await rm(path.join(c.directory, temporaryName))
    assert.equal(await store.put(await fixture(), signal()), `${id}.webp`)
    assert.deepEqual(await readdir(c.directory), [`${id}.webp`])
  } finally { await c.cleanup() }
})

test('5000 persistent entry limit accepts 4999 and counts retained temporary files', async () => {
  const c = await setup()
  const id = '00000000-0000-4000-8000-000000000013'
  try {
    for (let offset = 0; offset < 4999; offset += 32) {
      await Promise.all(Array.from({ length: Math.min(32, 4999 - offset) }, (_, index) =>
        writeFile(path.join(c.directory, `existing-${String(offset + index).padStart(4, '0')}`), '')))
    }
    const observed: number[] = []
    const store = new LocalMediaStorage(c.directory, { quota: 1_000_000, free: 0, id: () => id,
      async onStage() { observed.push((await readdir(c.directory)).length) },
    })
    const bytes = await fixture()
    assert.equal(await store.put(bytes, signal()), `${id}.webp`)
    assert.deepEqual(observed, [5000, 5001]) // final link briefly coexists with one owned temp
    assert.equal((await readdir(c.directory)).length, 5000)
    await assert.rejects(store.put(bytes, signal()), (error: unknown) => error instanceof MediaError && error.status === 507)
    await rm(path.join(c.directory, `${id}.webp`))
    await writeFile(path.join(c.directory, '.retained.tmp'), 'preserve')
    await assert.rejects(store.put(bytes, signal()), (error: unknown) => error instanceof MediaError && error.status === 507)
    await writeFile(path.join(c.directory, 'over-limit'), 'preserve')
    await assert.rejects(store.put(bytes, signal()), (error: unknown) => error instanceof MediaError && error.status === 507)
    assert.equal((await readdir(c.directory)).length, 5001)
    assert.equal(await readFile(path.join(c.directory, '.retained.tmp'), 'utf8'), 'preserve')
  } finally { await c.cleanup() }
})

test('real decoder strips appended content and privacy, handles EXIF orientation and transparency', async () => {
  const png = await sharp({ create: { width: 80, height: 40, channels: 4, background: '#c49a5a80' } })
    .withMetadata({ orientation: 6 }).withExifMerge({ IFD0: { Artist: 'SEC001-private-test' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '25/1 0/1 0/1' } }).png().toBuffer()
  const { bytes } = await processImage(Buffer.concat([png, Buffer.from('SEC001-UNTRUSTED-TRAILER')]), signal())
  const metadata = await sharp(bytes).metadata()
  assert.equal(metadata.width, 40); assert.equal(metadata.height, 80)
  assert.equal(metadata.exif, undefined); assert.equal(metadata.xmp, undefined); assert.equal(metadata.hasAlpha, true)
  assert.ok(!bytes.includes(Buffer.from('SEC001-UNTRUSTED-TRAILER')))
  const pixel = await sharp(bytes).raw().toBuffer(); assert.equal(pixel[3], 128)
})

test('animation, multi-page, huge pixel count rejected by actual decoder', async () => {
  const raw = Buffer.alloc(32 * 64 * 4, 180)
  raw.fill(80, 32 * 32 * 4)
  const animated = await sharp(raw, { raw: { width: 32, height: 64, channels: 4, pageHeight: 32 } }).webp({ loop: 0, delay: [100,100] }).toBuffer()
  await assert.rejects(processImage(animated, signal()), (e: unknown) => e instanceof MediaError && e.status === 422)
  const jpeg = await fixture('jpeg')
  const mpo = Buffer.concat([jpeg.subarray(0,2),Buffer.from([255,226,0,6,77,80,70,0]),jpeg.subarray(2)])
  assert.equal((await sharp(mpo).metadata()).format,'jpeg')
  await assert.rejects(processImage(mpo,signal()), (error: unknown) => error instanceof MediaError && error.status === 422)
  const png = await fixture()
  const chunk = (type: string, data: Buffer) => {
    const body=Buffer.concat([Buffer.from(type),data]);let crc=0xffffffff
    for(const byte of body){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}
    const size=Buffer.alloc(4);size.writeUInt32BE(data.length);const checksum=Buffer.alloc(4);checksum.writeUInt32BE((crc^0xffffffff)>>>0)
    return Buffer.concat([size,body,checksum])
  }
  const frame=(sequence:number)=>{const data=Buffer.alloc(26);data.writeUInt32BE(sequence,0);data.writeUInt32BE(64,4);data.writeUInt32BE(48,8);data.writeUInt16BE(1,20);data.writeUInt16BE(10,22);return chunk('fcTL',data)}
  const pixels: Buffer[]=[]
  for(let offset=8;offset+12<=png.length;){const length=png.readUInt32BE(offset);if(png.toString('ascii',offset+4,offset+8)==='IDAT')pixels.push(png.subarray(offset+8,offset+8+length));offset+=length+12}
  const sequence=Buffer.alloc(4);sequence.writeUInt32BE(2)
  const animation=Buffer.alloc(8);animation.writeUInt32BE(2)
  const apng=Buffer.concat([png.subarray(0,33),chunk('acTL',animation),frame(0),chunk('IDAT',Buffer.concat(pixels)),frame(1),chunk('fdAT',Buffer.concat([sequence,...pixels])),chunk('IEND',Buffer.alloc(0))])
  assert.equal((await sharp(apng).metadata()).format,'png')
  await sharp(apng).png().toBuffer()
  await assert.rejects(processImage(apng, signal()))
  const huge = await sharp({ create: { width: 6400, height: 6400, channels: 3, background: '#c49a5a' } }).png().toBuffer()
  await assert.rejects(processImage(huge, signal()), (e: unknown) => e instanceof MediaError && e.status === 422)
})

test('valid image with a hostile filename is published only under a new UUID', async () => {
  const c=await setup()
  try {
    const response=await c.service.upload(request(await fixture(),'image/png',{},'../../outside.html'))
    assert.equal(response.status,200)
    const {url}=await response.json();assert.match(url,/^\/media\/[0-9a-f-]+\.webp$/)
    assert.ok(!(await readdir(c.directory)).some(name=>name.includes('outside')))
  } finally {await c.cleanup()}
})

test('idle read deadlines cancel streams and recover every read slot', async () => {
  const c=await setup();let cancelled=0
  const service=createMediaService({config:()=>c.config,deadlineMs:20,storage:{
    async put(){throw Error('not used')},
    async get(){return{size:1,body:new ReadableStream<Uint8Array>({cancel(){cancelled++}},{highWaterMark:0})}},
  }})
  try {
    for(let round=0;round<2;round++){
      for(let i=0;i<16;i++)assert.equal((await service.preview(preview(c.config),'00000000-0000-4000-8000-000000000002.webp')).status,200)
      assert.equal((await service.preview(preview(c.config),'00000000-0000-4000-8000-000000000002.webp')).status,429)
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    assert.equal(cancelled,32)
  }finally{await c.cleanup()}
})

test('native decode cancellation waits for process exit; a subsequent decoder works', async () => {
  const controller = new AbortController()
  const data = await fixture()
  let pid = 0
  const image = createImageProcessor(activePid => { pid = activePid; controller.abort() })
  const pending = image(data, controller.signal)
  await assert.rejects(pending, (e: unknown) => e instanceof MediaError && e.status === 408)
  assert.ok(pid > 0)
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  assert.ok((await processImage(data, signal())).bytes.length > 0)
})

test('storage aborts after actual write and after atomic publication clean only own files', async () => {
  const c = await setup()
  try {
    await writeFile(path.join(c.directory, 'existing'), 'preserve')
    for (const at of ['written', 'published'] as const) {
      const abort = new AbortController()
      const store = new LocalMediaStorage(c.directory, { quota: 1_000_000, free: 0, id: () => '00000000-0000-4000-8000-000000000010',
        onStage(stage) { if (stage === at) abort.abort() },
      })
      await assert.rejects(store.put(await fixture(), abort.signal), (error: unknown) => error instanceof MediaError && error.status === 408)
      assert.deepEqual(await readdir(c.directory), ['existing'])
      assert.equal(await readFile(path.join(c.directory, 'existing'), 'utf8'), 'preserve')
    }
  } finally { await c.cleanup() }
})

test('GET streams are bounded independently; HEAD never reads an image body', async () => {
  const c = await setup()
  try {
    const uploaded = await c.service.upload(request(await fixture()))
    const filename = (await uploaded.json()).url.split('/').pop()
    const held: Response[] = []
    for (let i=0;i<16;i++) held.push(await c.service.preview(preview(c.config), filename))
    assert.ok(held.every(response => response.status === 200))
    assert.equal((await c.service.preview(preview(c.config), filename)).status,429)
    for(const response of held) await response.body!.cancel()
    for(let i=0;i<32;i++) assert.equal((await c.service.preview(preview(c.config,'HEAD'),filename)).status,200)
  } finally { await c.cleanup() }
})

test('decoder output byte guard terminates actual child before resolving', async () => {
  let pid = 0
  const image = createImageProcessor(value => { pid = value }, 32)
  await assert.rejects(image(await fixture(), signal()), (error: unknown) => error instanceof MediaError && error.status === 413)
  assert.ok(pid > 0); assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
})

test('40 MP boundary: two decoders, resize, memory and elapsed measurements', async () => {
  const input = await sharp({ create: { width: 8000, height: 5000, channels: 3, background: '#c49a5a' } }).png().toBuffer()
  const started = performance.now()
  const results = await Promise.all([processImage(input, signal()), processImage(input, signal())])
  for (const result of results) {
    const metadata = await sharp(result.bytes).metadata()
    assert.equal(metadata.width,4096); assert.equal(metadata.height,2560)
    assert.ok(result.bytes.length <= policy.outputBytes)
  }
  console.log(JSON.stringify({ measurement:'40MP two-decoder candidate limit', inputBytes:input.length,
    decoderRssKiB:results.map(r=>r.rssKiB), elapsedMs:Math.round(performance.now()-started),
    outputBytes:results.map(r=>r.bytes.length), parentRssBytes:process.memoryUsage().rss }))
})

test('sRGB, P3 colour, fine detail and alpha compared with oriented colour-managed reference', async () => {
  const width = 2048; const height = 1024
  const raw = Buffer.alloc(width * height * 4)
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
    const i=(y*width+x)*4; const line = x % 16 < 2 || y % 32 === 0
    raw[i] = line ? 245 : 150 + x % 80; raw[i+1] = line ? 220 : 100 + y % 90
    raw[i+2] = line ? 170 : 50 + (x+y) % 50; raw[i+3] = x < 32 ? x*8 : 255
  }
  for (const profile of ['srgb', 'p3']) for (const format of ['png','jpeg','webp']) {
    const encoder = sharp(raw, { raw: { width, height, channels: 4 } }).withIccProfile(profile)
    const input = format === 'jpeg' ? await encoder.jpeg({ quality:98, chromaSubsampling:'4:4:4' }).toBuffer()
      : format === 'webp' ? await encoder.webp({ lossless:true }).toBuffer() : await encoder.png().toBuffer()
    const reference = await sharp(input).autoOrient().withIccProfile('srgb').ensureAlpha().raw().toBuffer()
    const started = performance.now()
    const result = await processImage(input, signal())
    const output = await sharp(result.bytes).ensureAlpha().raw().toBuffer()
    let maximum = 0
    for (let i=0; i<output.length; i++) if (i % 4 === 3 || reference[i-i%4+3] === 255) maximum = Math.max(maximum, Math.abs(output[i]-reference[i]))
    assert.ok(maximum <= 1, `${profile}: pixel deviation ${maximum}`)
    console.log(JSON.stringify({ measurement: 'synthetic macro fixture', profile, format, width, height, inputBytes: input.length, outputBytes: result.bytes.length, maxPixelError: maximum, decoderRssKiB: result.rssKiB, elapsedMs: Math.round(performance.now()-started) }))
  }
})
