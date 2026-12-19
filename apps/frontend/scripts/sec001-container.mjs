import { execFileSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { request as httpRequest } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import assert from 'node:assert/strict'

// Local/CI fixtures only. Never loads dotenv or connects to a database.
const require = createRequire(import.meta.url)
const image = process.env.SEC001_IMAGE ?? 'sec001-frontend:test'
const port = Number(process.env.SEC001_PORT ?? '4312')
const base = `http://127.0.0.1:${port}`
const key = 'sec001-fixture-key-not-production'
const id = `sec001-${Date.now()}`
const volume = `${id}-media`
const containers = []
const checks = []
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const record = (name, detail = {}) => { checks.push({ name, status: 'PASS', ...detail }); console.log(`PASS ${name}`) }
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const output = path.resolve('../../artifacts/sec001')
await mkdir(output, { recursive: true })
console.log(`Preparing self-made fixture (${process.version})`)
// Native fixture setup has its own finite deadline; it is outside the upload API.
let fixtureTimer
const input = await Promise.race([
  sharp({ create: { width: 512, height: 256, channels: 4, background: '#c49a5a80' } }).png().toBuffer(),
  new Promise((_resolve, reject) => { fixtureTimer = setTimeout(() => reject(new Error('Fixture generation exceeded 30 seconds')), 30_000) }),
]).finally(() => clearTimeout(fixtureTimer))
console.log('Self-made fixture ready; starting isolated Docker verification')
const headers = { origin: base, cookie: `admin_key=${key}`, 'x-media-upload': '1' }
function form(bytes = input, mime = 'image/png', filename = 'self-made.png') {
  const body = new FormData(); body.set('file', new Blob([bytes], { type: mime }), filename); return body
}
const post = (body = form(), extra = {}) => fetch(base + '/api/upload', { method: 'POST', headers: { ...headers, ...extra }, body })
async function start(suffix, { enabled = true, storage = true, readonly = false, full = false } = {}) {
  const name = `${id}-${suffix}`
  const args = ['run', '-d', '--init', '--name', name, '--memory', '1g', '--cpus', '2', '-p', `127.0.0.1:${port}:3000`,
    '-e', `ADMIN_SECRET_KEY=${key}`, '-e', `MEDIA_TRUSTED_ORIGIN=${base}`, '-e', `MEDIA_UPLOAD_ENABLED=${enabled}`]
  if (storage) args.push('-e', 'MEDIA_STORAGE_DIR=/data/media')
  if (full) args.push('--tmpfs', '/data/media:rw,size=1m,mode=0700')
  else if (storage) args.push('--mount', `type=volume,source=${volume},target=/data/media${readonly ? ',readonly' : ''}`)
  docker(...args, image); containers.push(name)
  console.log(`Isolated container started (${suffix}); checking readiness`)
  for (let i=0;i<60;i++) {
    // Use a referenced socket with a finite timeout while next start is booting.
    // Do not leave a top-level undici startup request waiting with no active handle.
    const ready = await new Promise(resolve => {
      const probe = httpRequest(base+'/robots.txt', response => {
        response.resume(); resolve(response.statusCode === 200)
      })
      probe.once('error', () => resolve(false))
      probe.setTimeout(1500, () => probe.destroy(new Error('Readiness probe timed out')))
      probe.end()
    })
    if (ready) return name
    await pause(500)
  }
  throw new Error('Isolated container did not become ready')
}
function stop(name) { docker('rm', '-f', name); containers.splice(containers.indexOf(name), 1) }

try {
  docker('volume', 'create', volume)
  let name = await start('enabled')
  const versions = docker('exec', name, 'node', '-e', "console.log(JSON.stringify({node:process.version,sharp:require('sharp').versions}))")
  record('Linux Sharp native runtime', { versions: JSON.parse(versions) })
  for (const [label, extra, status] of [
    ['anonymous', { cookie: '' }, 401], ['wrong key', { cookie: 'admin_key=wrong' }, 401],
    ['foreign origin', { origin: 'https://attacker.invalid' }, 403], ['missing origin', { origin: '' }, 403],
    ['missing CSRF header', { 'x-media-upload': '' }, 403],
  ]) { assert.equal((await post(form(), extra)).status, status); record(`HTTP ${label}`) }
  assert.equal((await post(form(Buffer.from('<html>fake</html>')))).status, 415); record('HTTP forged PNG rejected')
  let url
  for (const format of ['png','jpeg','webp']) {
    const bytes = await sharp(input).toFormat(format).toBuffer()
    const response = await post(form(bytes, `image/${format}`, '../../client-name.html'))
    assert.equal(response.status, 200, await response.clone().text())
    url = (await response.json()).url
    assert.match(url, /^\/media\/[0-9a-f-]+\.webp$/)
    assert.equal((await fetch(base+url)).ok,false)
    const get = await fetch(base+'/api/admin'+url,{headers}); assert.equal(get.status,200)
    assert.match(get.headers.get('cache-control'),/private, no-store/)
    assert.equal(get.headers.get('x-content-type-options'),'nosniff')
    assert.equal((await fetch(base+'/api/admin'+url,{method:'HEAD',headers})).status,200)
    record(`HTTP real ${format}, arbitrary client filename, private preview GET/HEAD`)
  }
  // Hold two actual chunked HTTP uploads at reception; the third must not enter.
  const holds=[]
  for(let i=0;i<2;i++) {
    const req=httpRequest(base+'/api/upload',{method:'POST',headers:{...headers,'content-type':'multipart/form-data; boundary=sec001'}},res=>res.resume())
    req.on('error',()=>{});req.write('--sec001\r\n');holds.push(req)
  }
  await pause(500)
  assert.equal((await post()).status,429)
  for(const req of holds)req.destroy()
  await pause(500)
  assert.equal((await post()).status,200);record('HTTP reception concurrency, disconnect, slot recovery')
  const browserCli=require.resolve('@playwright/test/cli')
  await new Promise((resolve,reject) => {
    const browser=spawn(process.execPath,[browserCli,'test','--config','tests/playwright.config.ts'],{
      stdio:'inherit',windowsHide:true,env:{...process.env,SEC001_BASE_URL:base},
    })
    browser.once('error',reject)
    browser.once('close',code=>code===0?resolve():reject(new Error('Browser verification failed')))
  })
  record('desktop and mobile actual uploader browser tests')
  const huge=await sharp({create:{width:8000,height:5000,channels:3,background:'#c49a5a'}}).png().toBuffer()
  const resourceStart=performance.now()
  const pair=await Promise.all([post(form(huge)),post(form(huge))])
  for(const response of pair)assert.equal(response.status,200,await response.clone().text())
  const peak=Number(docker('exec',name,'node','-e',"console.log(require('fs').readFileSync('/sys/fs/cgroup/memory.peak','utf8').trim())"))
  record('40 MP pair in 1 GiB / 2 CPU container',{elapsedMs:Math.round(performance.now()-resourceStart),containerPeakBytes:peak})
  const oversizedStatus=await new Promise((resolve,reject)=>{
    const req=httpRequest(base+'/api/upload',{method:'POST',headers:{...headers,'content-type':'multipart/form-data; boundary=sec001'}},res=>{res.resume();resolve(res.statusCode)})
    req.once('error',reject)
    for(let i=0;i<12;i++)req.write(Buffer.alloc(1024*1024))
    req.end()
  })
  assert.equal(oversizedStatus,413);record('production chunked request exceeds body cap')
  const slowStart=performance.now()
  const slowStatus=await new Promise((resolve,reject)=>{
    const req=httpRequest(base+'/api/upload',{method:'POST',headers:{...headers,'content-type':'multipart/form-data; boundary=sec001'}},res=>{res.resume();req.destroy();resolve(res.statusCode)})
    req.once('error',reject);req.write('--sec001\r\n')
    req.setTimeout(40_000,()=>{req.destroy();reject(new Error('Upload did not enforce its deadline'))})
  })
  assert.equal(slowStatus,408);record('production slow request reaches deadline',{elapsedMs:Math.round(performance.now()-slowStart)})
  const before = Buffer.from(await (await fetch(base+'/api/admin'+url,{headers})).arrayBuffer())
  stop(name)
  name=await start('rebuilt-disabled',{enabled:false})
  assert.deepEqual(Buffer.from(await (await fetch(base+'/api/admin'+url,{headers})).arrayBuffer()),before)
  assert.equal((await post()).status,503)
  assert.equal((await fetch(base+'/images/works/lumiere-ring/main.png')).status,404)
  record('recreated container, same Volume, POST disabled, private image retained, legacy URL absent')
  stop(name)
  name=await start('readonly',{readonly:true})
  assert.equal((await post()).status,503);assert.equal((await fetch(base+'/api/admin'+url,{headers})).status,200)
  record('read-only Volume rejects write, preserves read');stop(name)
  name=await start('unconfigured',{storage:false})
  assert.equal((await post()).status,503);record('missing storage fails closed');stop(name)
  name=await start('full',{full:true})
  const fullResult=docker('exec',name,'node','-e',"try{require('fs').writeFileSync('/data/media/filler',Buffer.alloc(2*1024*1024))}catch(e){console.log(e.code)}")
  assert.equal(fullResult,'ENOSPC');assert.equal((await post()).status,507)
  record('actual ENOSPC tmpfs rejects upload');stop(name)
  await writeFile(path.join(output,'container-results.json'),JSON.stringify({image,checks},null,2))
  console.log(`Completed ${checks.length} container checks`)
} finally {
  for(const name of [...containers])stop(name)
  docker('volume','rm',volume)
}
