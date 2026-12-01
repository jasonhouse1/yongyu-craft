import { readFile, writeFile, mkdir, lstat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

// Optional local build aid: read only a previously verified PUBLIC Noto cache.
// Never imports/evaluates its CJS, and never reads .env, server output or other caches.
const source = path.resolve(process.argv[2] ?? '')
if (!process.argv[2]) throw new Error('Provide an explicit public Noto font-cache directory')
const directory = fileURLToPath(new URL('./artifacts/font-cache/', import.meta.url))
if (source === path.resolve(directory)) throw new Error('Source and verification output must be separate')
await mkdir(directory, { recursive: true })
let contents = await readFile(path.join(source, 'responses.cjs'), 'utf8')
if (!contents.startsWith('module.exports=')) throw new Error('Expected serialized public font responses')
const original = JSON.parse(contents.slice('module.exports='.length).replace(/;\s*$/u, ''))
const responses = {}; const hashes = {}
for (const [url, css] of Object.entries(original)) {
  if (!/^https:\/\/fonts\.googleapis\.com\/css2\?family=Noto\+(Sans|Serif)\+TC:/u.test(url) || typeof css !== 'string') throw new Error('Unexpected font family')
  const names = [...css.matchAll(/url\(\/app\/sec001-font-cache\/([A-Za-z0-9._-]+\.woff2)\)/gu)].map(match => match[1])
  if (!names.length) throw new Error('Public Noto font response has no files')
  for (const name of names) {
    const filename = path.join(source, name)
    const info = await lstat(filename)
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('Expected regular public WOFF2')
    const bytes = await readFile(filename)
    if (bytes.toString('ascii', 0, 4) !== 'wOF2') throw new Error('Invalid WOFF2')
    await writeFile(path.join(directory, name), bytes)
    hashes[name] = createHash('sha256').update(bytes).digest('hex')
  }
  responses[url] = css.replace(/\/app\/sec001-font-cache\/([A-Za-z0-9._-]+\.woff2)/gu, (_match, name) => {
    let destination = path.join(directory, name).replaceAll('\\', '/')
    if (process.platform === 'win32') {
      const drive = value => path.parse(value).root.replaceAll('\\', '/').toLowerCase()
      if (drive(destination) !== drive(process.cwd())) throw new Error('Font cache must be on the build drive')
      destination = destination.replace(/^[A-Za-z]:/u, '') // absolute on the current Windows drive; Next's fixture loader requires '/'
    }
    if (/\s/u.test(destination)) throw new Error('Use a verification directory without spaces')
    return destination
  })
}
if (Object.keys(responses).length !== 2) throw new Error('Expected both original Noto families')
await writeFile(path.join(directory, 'responses.cjs'), 'module.exports=' + JSON.stringify(responses) + ';\n')
await writeFile(path.join(directory, 'sha256.json'), JSON.stringify(hashes, null, 2) + '\n')
console.log(`Copied ${Object.keys(hashes).length} genuine public Noto files for isolated verification`)
