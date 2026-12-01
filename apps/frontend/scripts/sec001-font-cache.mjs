import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

// Optional local test aid; copies public Noto outputs only, never server/cache/.env files.
// Run from repository root with a prior Next static directory as the sole argument.
const source = process.argv[2]
if (!source) throw new Error('Provide a Next static directory containing public Noto outputs')
const destination = path.resolve('artifacts/sec001/font-cache')
fs.mkdirSync(destination, { recursive: true })
const responses = {}; const hashes = {}
for (const [slug, family, weights] of [['sans','Noto Sans TC','300;400;500'],['serif','Noto Serif TC','300;400']]) {
  const file = fs.readdirSync(path.join(source,'chunks')).find(name => name.includes(`internal_font_google_noto_${slug}_tc_`) && name.endsWith('.single.css'))
  if (!file) throw new Error(`Missing public ${family} stylesheet`)
  const css = fs.readFileSync(path.join(source,'chunks',file),'utf8')
  const faces = [...css.matchAll(/@font-face\s*\{[^}]*\}/g)].map(match => match[0]).filter(face => face.includes('.woff2'))
  responses[`https://fonts.googleapis.com/css2?family=${family.replaceAll(' ','+')}:wght@${weights}&display=swap`] = faces.map(face =>
    face.replace(/font-family:[^;]+;/,`font-family: '${family}';`).replace(/url\(([^)]+)\)/g,(_match,url) => {
      const filename = /([A-Za-z0-9._-]+\.woff2)/.exec(url)?.[1]
      if (!filename) throw new Error('Unexpected public font URL')
      const bytes = fs.readFileSync(path.join(source,'media',filename))
      if (bytes.toString('ascii',0,4) !== 'wOF2') throw new Error('Invalid font output')
      fs.writeFileSync(path.join(destination,filename),bytes)
      hashes[filename] = crypto.createHash('sha256').update(bytes).digest('hex')
      return `url(/app/sec001-font-cache/${filename})`
    })).join('\n')
}
fs.writeFileSync(path.join(destination,'responses.cjs'),`module.exports=${JSON.stringify(responses)};\n`)
fs.writeFileSync('artifacts/sec001/font-cache-sha256.json',JSON.stringify(hashes,null,2))
let dockerfile=fs.readFileSync('apps/frontend/Dockerfile','utf8')
const cache=process.argv.includes('--webpack-cache')?'COPY --from=sec001nextcache / /app/apps/frontend/.next/cache\n':''
dockerfile=dockerfile.replace('RUN pnpm --filter frontend build',
  `COPY --from=sec001fonts / /app/sec001-font-cache\n${cache}ENV NEXT_FONT_GOOGLE_MOCKED_RESPONSES=/app/sec001-font-cache/responses.cjs\nRUN pnpm --filter frontend build`)
fs.writeFileSync('artifacts/sec001/Dockerfile.cached-fonts',dockerfile)
