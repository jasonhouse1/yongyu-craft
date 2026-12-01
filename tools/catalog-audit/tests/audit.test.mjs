import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, writeFile, readdir, rm, symlink } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import os from 'node:os'
import { analyzeCatalog, InputError, exitCode, formatText, MAX_INPUT_BYTES, MAX_RECORDS, MAX_IMAGES_PER_WORK, MAX_TOTAL_IMAGES } from '../audit.mjs'
import { readCatalogFile } from '../input.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const fixtures = path.join(root, 'fixtures')
const normal = JSON.parse(await readFile(path.join(fixtures, 'normal.json'), 'utf8'))
const clone = value => structuredClone(value)
const reportFor = patch => analyzeCatalog([{ ...clone(normal[0]), ...patch }])
const has = (report, rule, severity) => report.findings.some(finding => finding.rule === rule && (!severity || finding.severity === severity))
const guard = new URL('./offline-guard.mjs', import.meta.url).href
const cli = (args, options = {}) => spawnSync(process.execPath, ['--import', guard, path.join(root, 'cli.mjs'), ...args], {
  encoding: 'utf8', timeout: 10_000, maxBuffer: 2 * 1024 * 1024, ...options,
})
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value) }; return value }

test('normal fixed/range/inquiry snapshots pass without warnings', () => {
  const report = analyzeCatalog(normal)
  assert.equal(report.status, 'passed'); assert.equal(exitCode(report), 0)
  assert.deepEqual(report.summary, { items: 3, errors: 0, warnings: 0, findings: 0 })
})
test('empty array is explicit and distinct from missing input', () => {
  const report = analyzeCatalog([])
  assert.equal(report.status, 'empty'); assert.equal(report.summary.items, 0)
  assert.match(formatText(report), /未檢查任何作品/)
})
test('complete envelope is supported including empty', () => {
  assert.deepEqual(analyzeCatalog({ items: normal, total: 3, page: 1, limit: 20 }), analyzeCatalog(normal))
  assert.equal(analyzeCatalog({ items: [], total: 0, page: 1, limit: 20 }).status, 'empty')
})
for (const input of [null, {}, 'value', [null], [1], [false], [['nested']]]) test(`invalid top-level/record shape rejects (${JSON.stringify(input)})`, () => {
  assert.throws(() => analyzeCatalog(input), InputError)
})
for (const input of [
  { items: normal, total: 4, page: 1, limit: 20 }, { items: [], total: 0, page: 2, limit: 20 },
  { items: [], total: 0, page: 1 }, { items: normal, total: 3, page: 1, limit: 2 },
  { items: [], total: 0, page: 1, limit: 20, nextCursor: 'unsupported' },
]) test(`incomplete/invalid envelope never silently succeeds (${JSON.stringify(input).length})`, () => {
  assert.throws(() => analyzeCatalog(input), InputError)
})
test('record and image cardinality caps reject before allocating findings', () => {
  assert.throws(() => analyzeCatalog(Array(MAX_RECORDS + 1).fill({})), /5000/)
  assert.throws(() => reportFor({ images: Array(MAX_IMAGES_PER_WORK + 1).fill({}) }), /圖片項目/)
  assert.throws(() => analyzeCatalog(Array.from({ length: MAX_TOTAL_IMAGES / 100 + 1 }, () => ({ ...normal[0], images: Array(100).fill({}) }))), /圖片項目/)
})
test('missing required fields produce quality errors, not a healthy report', () => {
  const report = analyzeCatalog([{}])
  assert.equal(exitCode(report), 1)
  for (const field of ['id', 'slug', 'titleZh', 'descriptionZh', 'categoryId', 'currency']) assert.ok(report.findings.some(f => f.field === field && f.rule === 'REQUIRED_TEXT'))
})
test('duplicates are reported on every involved row with deterministic ordering', () => {
  const values = [clone(normal[0]), clone(normal[0])]
  const report = analyzeCatalog(values)
  assert.equal(report.findings.filter(f => f.rule === 'DUPLICATE_ID').length, 2)
  assert.equal(report.findings.filter(f => f.rule === 'DUPLICATE_SLUG').length, 2)
  assert.deepEqual(analyzeCatalog(values), report)
})
test('published missing cover blocks; draft/archived missing cover only advises', async () => {
  assert.ok(has(reportFor({ coverImage: '' }), 'COVER_MISSING', 'error'))
  const states = analyzeCatalog(JSON.parse(await readFile(path.join(fixtures, 'states.json'), 'utf8')))
  assert.equal(exitCode(states), 0); assert.equal(states.status, 'warnings')
  assert.ok(states.findings.filter(f => f.rule === 'COVER_MISSING').every(f => f.severity === 'warning'))
})
test('missing legacy status/SEO and optional arrays/alt do not block valid inquiry pricing', () => {
  const work = clone(normal[2]); delete work.status; delete work.seoTitleZh; delete work.seoDescriptionZh
  work.materials = []; work.techniques = []; delete work.images[0].altZh
  const report = analyzeCatalog([work])
  assert.equal(exitCode(report), 0)
  for (const rule of ['STATUS_UNKNOWN', 'SEO_RECOMMENDED', 'DETAILS_RECOMMENDED', 'IMAGE_ALT']) assert.ok(has(report, rule, 'warning'))
  assert.ok(!has(report, 'PRICE_REQUIRED'))
})
test('invalid status, array, image, cover and optional string types are errors', () => {
  const report = reportFor({ status: 'unknown', materials: 'gold', techniques: [42], images: [null, { url: '/image', altZh: 2 }], coverImage: 12, seoTitleZh: 4 })
  assert.equal(exitCode(report), 1)
  for (const rule of ['STATUS_VALUE', 'FIELD_TYPE', 'IMAGE_SHAPE']) assert.ok(has(report, rule))
  assert.ok(has(reportFor({ images: '[]' }), 'FIELD_TYPE'))
})
for (const url of ['javascript:alert(1)', 'data:image/png,invalid', '//remote.invalid/image', '/a/../b', '/a/%2e%2e/b', '/a\\b', 'https://user:fixture@images.invalid/a', '/bad%ZZ', 'not-a-path']) test(`unsafe image URL rejects (${url})`, () => {
  assert.ok(has(reportFor({ coverImage: url }), 'IMAGE_URL', 'error'))
})
test('HTTP format is only a warning; no reachability is asserted', () => {
  const report = reportFor({ coverImage: 'http://127.0.0.1:1/never-fetch.png' })
  assert.equal(exitCode(report), 0); assert.ok(has(report, 'IMAGE_HTTP', 'warning'))
})
for (const [patch, rule] of [
  [{ price: -1 }, 'PRICE_VALUE'], [{ price: Infinity }, 'PRICE_VALUE'], [{ price: NaN }, 'PRICE_VALUE'],
  [{ price: '0' }, 'PRICE_VALUE'], [{ price: null }, 'PRICE_REQUIRED'], [{ priceType: 'bad' }, 'PRICE_TYPE'],
  [{ priceType: 'range', price: undefined, priceMin: 10, priceMax: 5 }, 'PRICE_ORDER'],
  [{ priceType: 'range', price: undefined, priceMin: 0 }, 'PRICE_REQUIRED'],
  [{ priceType: 'inquiry', price: -1 }, 'PRICE_VALUE'],
]) test(`pricing boundary ${rule}: ${JSON.stringify(patch)}`, () => {
  assert.ok(has(reportFor(patch), rule, 'error'))
})
test('inquiry prices absent/null are valid and unused valid values only advise', () => {
  assert.equal(reportFor({ priceType: 'inquiry', price: null, priceMin: null, priceMax: null }).summary.errors, 0)
  assert.ok(has(reportFor({ priceType: 'inquiry', price: 10 }), 'PRICE_UNUSED', 'warning'))
})
test('input is immutable and output omits arbitrary content and unsafe identifiers', () => {
  const input = freeze([{ ...clone(normal[0]), id: 'private@example.invalid', slug: 'private\nvalue', titleZh: '', customerEmail: 'hidden@invalid', adminNote: 'DO-NOT-PRINT' }])
  const before = JSON.stringify(input)
  const report = analyzeCatalog(input)
  assert.equal(JSON.stringify(input), before)
  const output = JSON.stringify(report) + formatText(report)
  for (const secret of ['private@example.invalid', 'private\nvalue', 'hidden@invalid', 'DO-NOT-PRINT']) assert.ok(!output.includes(secret))
  assert.equal(report.findings[0].id, null)
})
test('CLI JSON/text output is stable, actual exit codes are 0/1/2, no network', () => {
  for (const [filename, expected] of [['normal.json', 0], ['problems.json', 1], ['empty.json', 0], ['malformed.json', 2], ['partial-page.json', 2]]) {
    const args = [path.join(fixtures, filename), '--format', 'json']
    const first = cli(args); const second = cli(args)
    assert.equal(first.status, expected, first.stderr); assert.equal(first.stderr, '')
    assert.equal(first.stdout, second.stdout)
    const report = JSON.parse(first.stdout)
    assert.equal(exitCode(report), expected)
    if (expected === 2) assert.equal(report.summary.items, null)
  }
  const text = cli([path.join(fixtures, 'problems.json')])
  assert.equal(text.status, 1); assert.match(text.stdout, /DUPLICATE_SLUG/); assert.match(text.stdout, /建議/)
})
test('CLI help and invalid arguments are deterministic and redact raw input', () => {
  assert.equal(cli(['--help']).status, 0)
  for (const args of [[], ['--unknown=private-value'], ['--format', 'yaml'], ['one', 'two'], ['https://private.invalid/source', '--format', 'json']]) {
    const result = cli(args); assert.equal(result.status, 2); assert.ok(!result.stdout.includes('private-value')); assert.ok(!result.stdout.includes('private.invalid'))
  }
})
test('offline guard is active rather than a no-op', () => {
  const result = spawnSync(process.execPath, ['--import', guard, '-e', 'fetch("http://127.0.0.1:1")'], { encoding: 'utf8' })
  assert.notEqual(result.status, 0); assert.match(result.stderr, /forbids network/)
})

const filesystemGuard = new URL('./filesystem-guard.mjs', import.meta.url).href
const guardedPath = filename => spawnSync(process.execPath, ['--import', guard, '--import', filesystemGuard, path.join(root, 'cli.mjs'), filename, '--format', 'json'], {
  encoding: 'utf8', timeout: 10_000,
})
for (const filename of [
  String.raw`\\server.invalid\share\snapshot.json`, '//server.invalid/share/snapshot.json',
  String.raw`/\server.invalid\share\snapshot.json`, String.raw`\/server.invalid/share/snapshot.json`,
  String.raw`\\?\C:\snapshot.json`, String.raw`\\?\UNC\server.invalid\share\snapshot.json`,
  String.raw`\\.\NUL`, String.raw`\??\C:\snapshot.json`, String.raw`\Device\HarddiskVolume1\snapshot.json`,
  String.raw`\DosDevices\C:\snapshot.json`, String.raw`\GLOBALROOT\Device\snapshot.json`,
  'https://server.invalid/snapshot.json', 'file:///snapshot.json', 'smb:share/snapshot.json', 'C:relative.json',
  'NUL', 'NUL.json', 'CON', 'aux.txt', 'PRN', 'COM1.json', 'LPT9.txt', 'COM¹.json', 'CONIN$',
  'C:/safe/NUL.json', 'safe/CON .json',
]) test(`obvious remote/device path refuses before filesystem lookup (${JSON.stringify(filename)})`, () => {
  const result = guardedPath(filename)
  assert.equal(result.status, 2, result.stderr)
  assert.equal(result.stderr, '')
  assert.equal(JSON.parse(result.stdout).inputError.code, 'INPUT_PATH')
  assert.ok(!result.stdout.includes('server.invalid'))
})

test('filesystem guard has a negative control and normal local paths still work', () => {
  const filename = path.join(fixtures, 'normal.json')
  const blocked = guardedPath(filename)
  assert.equal(blocked.status, 2)
  assert.match(blocked.stderr, /forbids filesystem lookup/)
  assert.equal(JSON.parse(blocked.stdout).inputError.code, 'INPUT_READ')
  const relative = path.relative(process.cwd(), filename)
  assert.equal(cli([relative, '--format', 'json']).status, 0)
})

test('control characters refuse without filesystem lookup', async () => {
  await assert.rejects(readCatalogFile('snapshot\u0000.json'), error => error.code === 'INPUT_PATH')
})
test('bounded reader rejects oversized, invalid UTF-8, directories, and missing input without leaking paths', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ops001-'))
  try {
    const big = path.join(dir, 'big.json'); await writeFile(big, Buffer.alloc(MAX_INPUT_BYTES + 1))
    await assert.rejects(readCatalogFile(big), error => error instanceof InputError && error.code === 'INPUT_SIZE')
    const bad = path.join(dir, 'bad.json'); await writeFile(bad, Buffer.from([0xff, 0xfe]))
    await assert.rejects(readCatalogFile(bad), error => error.code === 'INPUT_UTF8')
    await assert.rejects(readCatalogFile(dir), error => error.code === 'INPUT_FILE')
    const result = cli([path.join(dir, 'missing.json'), '--format', 'json'])
    assert.equal(result.status, 2); assert.ok(!result.stdout.includes(dir)); assert.equal(JSON.parse(result.stdout).inputError.code, 'INPUT_READ')
  } finally { await rm(dir, { recursive: true, force: true }) }
})
test('reader accepts UTF-8 BOM, rejects symlink where supported, never writes or changes input', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ops001-'))
  try {
    const source = path.join(dir, 'snapshot.json'); await writeFile(source, '\uFEFF' + JSON.stringify(normal))
    const hash = async () => createHash('sha256').update(await readFile(source)).digest('hex')
    const before = await hash(); const names = await readdir(dir)
    const result = cli([source, '--format', 'json'])
    assert.equal(result.status, 0, result.stderr); assert.equal(await hash(), before); assert.deepEqual(await readdir(dir), names)
    try {
      const link = path.join(dir, 'link.json'); await symlink(source, link)
      await assert.rejects(readCatalogFile(link), error => error.code === 'INPUT_FILE')
    } catch (error) { if (error.code !== 'EPERM') throw error }
  } finally { await rm(dir, { recursive: true, force: true }) }
})
