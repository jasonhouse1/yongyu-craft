import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, lstat, chmod, symlink, link, rm } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { auditMedia, formatText } from '../audit.mjs'
import { parseReferences, mapReference, MAX_REFERENCE_BYTES, MAX_REFERENCES } from '../references.mjs'
import { boundedLimits, LIMITS } from '../scan.mjs'

const tool = fileURLToPath(new URL('..', import.meta.url))
const cliPath = path.join(tool, 'cli.mjs')
const guard = new URL('./offline-guard.mjs', import.meta.url).href
const fsGuard = new URL('./filesystem-guard.mjs', import.meta.url).href
export const image = '00000000-0000-4000-8000-000000000041.webp'
const image2 = '00000000-0000-4000-8000-000000000042.webp'
const url = '/media/' + image
const cli = args => spawnSync(process.execPath, ['--import',guard,cliPath,...args],{encoding:'utf8',timeout:20_000,maxBuffer:4*1024*1024})
async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(),'ops002-'))
  t.after(async () => {
    const resolved = path.resolve(dir); const allowed = path.resolve(os.tmpdir()) + path.sep + 'ops002-'
    assert.ok(resolved.startsWith(allowed) && resolved !== path.parse(resolved).root)
    await rm(resolved,{recursive:true,force:true})
  })
  const media = path.join(dir,'media'); const publicRoot = path.join(dir,'public'); const refs = path.join(dir,'refs.json')
  await mkdir(media); await mkdir(path.join(publicRoot,'images/works'),{recursive:true})
  await writeFile(path.join(media,image), Buffer.from('synthetic-not-a-real-image'))
  await writeFile(path.join(publicRoot,'images/works/legacy.png'),'synthetic-legacy')
  await writeFile(refs,JSON.stringify({coverage:'complete_works',works:[{coverImage:url,images:[{url},{url:'/images/works/legacy.png'}],status:'draft'}]}))
  return {dir,mediaRoot:media,publicRoot,references:refs}
}
async function snapshot(root) {
  const rows=[]
  async function walk(relative='') {
    for(const name of (await readdir(path.join(root,relative))).sort()) {
      const rel=relative?relative+'/'+name:name; const full=path.join(root,rel);const stat=await lstat(full)
      if(stat.isDirectory()) {rows.push([rel,'directory']);await walk(rel)}
      else if(stat.isFile()) rows.push([rel,stat.size,createHash('sha256').update(await readFile(full)).digest('hex')])
    }
  }
  await walk();return rows
}
test('normal two-root mapping includes cover and gallery, dedupes references, and is immutable',async t=>{
  const f=await fixture(t);const before=await snapshot(f.dir)
  const r=await auditMedia(f);assert.equal(r.exitCode,0);assert.equal(r.status,'scanned');assert.equal(r.scanComplete,true)
  assert.equal(r.capacity.totalFiles,2);assert.equal(r.capacity.totalLogicalBytes,42)
  assert.equal(r.references.occurrences,3);assert.equal(r.references.distinct,2);assert.equal(r.references.referencedFiles,2)
  assert.equal(r.references.coverageClaimVerified,false);assert.deepEqual(r.references.excludedSources,['campaigns','pages','private_media','other_exports'])
  assert.deepEqual(await snapshot(f.dir),before);assert.deepEqual(await auditMedia(f),r)
})
test('CLI actual exit0 and deterministic JSON/text are stdout-only without paths or data',async t=>{
  const f=await fixture(t);const args=['--media-root',f.mediaRoot,'--public-root',f.publicRoot,'--references',f.references,'--format','json']
  const a=cli(args),b=cli(args);assert.equal(a.status,0,a.stderr);assert.equal(a.stderr,'');assert.equal(a.stdout,b.stdout)
  for(const value of [f.dir,'synthetic-not-a-real-image'])assert.ok(!a.stdout.includes(value))
  const c=cli(args.slice(0,-2));assert.equal(c.status,0);assert.match(c.stdout,/logical bytes/)
})
test('missing media is distinct from external unverified and absent public mapping',async t=>{
  const f=await fixture(t);await writeFile(f.references,JSON.stringify({coverage:'partial_works',works:[{coverImage:'/media/'+image2,images:[{url:'https://outside.invalid/private?token=DO-NOT-PRINT'},{url:'/images/works/missing.png'},{url:'/assets/unknown.png'}]}]}))
  const r=await auditMedia({...f,publicRoot:undefined});assert.equal(r.exitCode,1);assert.equal(r.references.externalUnverified,1);assert.equal(r.references.unmapped,2)
  assert.deepEqual(r.references.missingFiles,['media/'+image2]);assert.ok(!JSON.stringify(r).includes('DO-NOT-PRINT'));assert.ok(!JSON.stringify(r).includes('outside.invalid'))
})
test('all three declared coverage levels remain explicit, not inferred from array size',async t=>{
  const f=await fixture(t)
  for(const coverage of ['complete_works','partial_works','unknown']){
    await writeFile(f.references,JSON.stringify({coverage,works:[]}));const r=await auditMedia(f)
    assert.equal(r.references.coverage,coverage);assert.equal(r.references.coverageClaimVerified,false);assert.equal(r.exitCode,1)
  }
  const r=await auditMedia({...f,references:undefined});assert.equal(r.references.coverage,'unknown');assert.equal(r.references.works,null)
})
test('unseen, temp and hidden files are counted, never called deletable or removed',async t=>{
  const f=await fixture(t);await writeFile(path.join(f.mediaRoot,'.fixture.tmp'),'tmp');await writeFile(path.join(f.mediaRoot,'.hidden'),'x')
  const before=await snapshot(f.dir);const r=await auditMedia(f)
  assert.equal(r.capacity.totalFiles,4);assert.equal(r.capacity.kinds.temporary.files,1);assert.equal(r.files.filter(x=>x.hidden).length,2);assert.equal(r.exitCode,1)
  assert.match(r.interpretation,/不等於孤兒或可刪除/);assert.deepEqual(await snapshot(f.dir),before)
})
test('even referenced legacy temporary files remain advisory',async t=>{
  const f=await fixture(t);await writeFile(path.join(f.publicRoot,'images/works/leftover.tmp'),'x')
  await writeFile(f.references,JSON.stringify({coverage:'complete_works',works:[{coverImage:url,images:[{url:'/images/works/legacy.png'},{url:'/images/works/leftover.tmp'}]}]}))
  const r=await auditMedia(f);assert.equal(r.exitCode,1);assert.equal(r.references.referencedFiles,3);assert.equal(r.capacity.kinds.temporary.files,1)
})
test('empty roots are explicit exit1, missing root and overlapping roots are exit2 with unknown capacity',async t=>{
  const f=await fixture(t);const empty=path.join(f.dir,'empty');await mkdir(empty)
  const r=await auditMedia({mediaRoot:empty});assert.equal(r.status,'empty');assert.equal(r.exitCode,1);assert.equal(r.capacity.totalLogicalBytes,0)
  for(const input of [{mediaRoot:path.join(f.dir,'absent')},{mediaRoot:f.mediaRoot,publicRoot:f.mediaRoot},{mediaRoot:f.dir,publicRoot:f.publicRoot}]){
    const bad=await auditMedia(input);assert.equal(bad.exitCode,2);assert.equal(bad.capacity,null)
  }
})
test('hardlinks count per logical entry and do not claim allocated physical bytes',async t=>{
  const f=await fixture(t);await link(path.join(f.mediaRoot,image),path.join(f.mediaRoot,image2))
  const r=await auditMedia(f);assert.equal(r.capacity.totalLogicalBytes,68);assert.match(r.interpretation,/hardlink 重複計入/)
  assert.ok(!('allocatedBytes' in r.capacity))
})
test('image content is never opened or read by inventory',async t=>{
  const f=await fixture(t);const script=`import fs from 'node:fs/promises';import{syncBuiltinESMExports}from'node:module';for(const key of ['open','readFile']){const original=fs[key];fs[key]=async(p,...a)=>{if(/\\.(webp|png)$/.test(String(p)))throw Error('IMAGE_OPEN_FORBIDDEN');return original(p,...a)}}syncBuiltinESMExports();try{await fs.readFile(${JSON.stringify(path.join(f.mediaRoot,image))});throw Error('GUARD_INACTIVE')}catch(e){if(e.message!=='IMAGE_OPEN_FORBIDDEN')throw e}const{auditMedia}=await import(${JSON.stringify(new URL('../audit.mjs',import.meta.url).href)});const r=await auditMedia(${JSON.stringify(f)});if(r.exitCode!==0)throw Error('AUDIT_FAILED');`
  const r=spawnSync(process.execPath,['--import',guard,'--input-type=module','-e',script],{encoding:'utf8'});assert.equal(r.status,0,r.stderr)
})
test('symlink/junction and links in root ancestors are refused without following target',async t=>{
  const f=await fixture(t);const target=path.join(f.dir,'outside');await mkdir(target);await writeFile(path.join(target,'private.txt'),'NOT-READ')
  const alias=path.join(f.dir,'alias')
  try{await symlink(target,alias,process.platform==='win32'?'junction':'dir')}catch(e){if(process.platform==='win32'&&e.code==='EPERM'){t.skip('Windows link privilege unavailable');return}throw e}
  const a=await auditMedia({mediaRoot:alias});assert.equal(a.exitCode,2);assert.equal(a.errors[0].code,'LINK_REFUSED')
  await mkdir(path.join(target,'child'));const parent=await auditMedia({mediaRoot:path.join(alias,'child')});assert.equal(parent.errors[0].code,'LINK_REFUSED')
  await symlink(target,path.join(f.mediaRoot,'escape'),process.platform==='win32'?'junction':'dir')
  const b=await auditMedia(f,{limits:{errors:1}});assert.equal(b.status,'incomplete');assert.equal(b.capacity.totalFiles,null);assert.equal(b.errors.length,1);assert.equal(b.errorLimitReached,true);assert.ok(b.errors.some(x=>x.code==='LINK_REFUSED'));assert.ok(!JSON.stringify(b).includes('NOT-READ'))
})
test('actual Unix permission errors are incomplete, not missing or zero capacity',async t=>{
  if(process.platform==='win32'||process.getuid?.()===0){if(process.env.OPS002_REQUIRE_PERMISSIONS==='1')assert.fail('Real Unix permission case must run as non-root');t.skip('Actual Unix ACL case requires non-root Linux; enforced in CI/container');return}
  const f=await fixture(t);const denied=path.join(f.mediaRoot,'denied');await mkdir(denied);await chmod(denied,0)
  await writeFile(f.references,JSON.stringify({coverage:'complete_works',works:[{coverImage:'/media/'+image2}]}))
  let r;try{r=await auditMedia(f)}finally{await chmod(denied,0o700)}
  assert.equal(r.exitCode,2);assert.equal(r.scanComplete,false);assert.equal(r.capacity.totalLogicalBytes,null);assert.deepEqual(r.references.missingFiles,[]);assert.equal(r.references.unresolvedDueToScan.length,1);assert.ok(r.errors.some(e=>e.code==='PERMISSION_DENIED'))
})
for(const [limits,expected]of[[{entries:1},'ENTRY_LIMIT'],[{directories:1},'DIRECTORY_LIMIT'],[{depth:1},'DEPTH_LIMIT']])test('bounded real directory scan: '+expected,async t=>{
  const f=await fixture(t);await mkdir(path.join(f.mediaRoot,'a/b'),{recursive:true});await writeFile(path.join(f.mediaRoot,'extra'),'x')
  const r=await auditMedia(f,{limits});assert.equal(r.exitCode,2);assert.equal(r.capacity,null);assert.equal(r.errors[0].code,expected)
})
test('limits cannot be expanded by caller',()=>{assert.throws(()=>boundedLimits({entries:LIMITS.entries+1}));assert.throws(()=>boundedLimits({depth:Infinity}));assert.throws(()=>boundedLimits({unknown:1}))})
test('directory mutation during scan is detected, no healthy totals published',async t=>{
  const f=await fixture(t)
  const script=`import fs from 'node:fs/promises';import{syncBuiltinESMExports}from'node:module';const original=fs.lstat;let changed=false;fs.lstat=async(p,...a)=>{const r=await original(p,...a);if(String(p).endsWith(${JSON.stringify(image)})&&!changed){changed=true;await fs.writeFile(${JSON.stringify(path.join(f.mediaRoot,'appeared'))},'x')}return r};syncBuiltinESMExports();const{auditMedia}=await import(${JSON.stringify(new URL('../audit.mjs',import.meta.url).href)});const r=await auditMedia(${JSON.stringify(f)});console.log(JSON.stringify(r));`
  const p=spawnSync(process.execPath,['--import',guard,'--input-type=module','-e',script],{encoding:'utf8'});assert.equal(p.status,0,p.stderr);const r=JSON.parse(p.stdout)
  assert.equal(r.status,'incomplete');assert.equal(r.capacity.totalFiles,null);assert.ok(r.errors.some(x=>x.code==='DIRECTORY_CHANGED'))
})
test('deadline is checked after metadata operations, no partial result becomes success',async t=>{
  const f=await fixture(t)
  const script=`import fs from 'node:fs/promises';import{syncBuiltinESMExports}from'node:module';const original=fs.lstat;fs.lstat=async(p,...a)=>{if(String(p).endsWith(${JSON.stringify(image)}))Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);return original(p,...a)};syncBuiltinESMExports();const{auditMedia}=await import(${JSON.stringify(new URL('../audit.mjs',import.meta.url).href)});console.log(JSON.stringify(await auditMedia(${JSON.stringify(f)},{limits:{durationMs:1}})));`
  const p=spawnSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8'});assert.equal(p.status,0,p.stderr);const r=JSON.parse(p.stdout);assert.equal(r.exitCode,2);assert.equal(r.capacity,null);assert.equal(r.errors[0].code,'SCAN_DEADLINE')
})
test('invalid JSON, UTF8, large reference file and malformed snapshot never appear empty',async t=>{
  const f=await fixture(t)
  for(const body of ['{private: DO-NOT-PRINT}',Buffer.from([255]),Buffer.alloc(MAX_REFERENCE_BYTES+1),'[]',JSON.stringify({coverage:'unknown',works:[null]})]){
    await writeFile(f.references,body);const r=await auditMedia(f);assert.equal(r.exitCode,2);assert.equal(r.capacity,null);assert.ok(!JSON.stringify(r).includes('DO-NOT-PRINT'))
  }
})
test('reference occurrence cap counts duplicates before deduplication',()=>{
  assert.throws(()=>parseReferences({coverage:'unknown',works:Array.from({length:101},()=>({coverImage:url,images:Array.from({length:100},()=>({url}))}))}),/REFERENCE_COUNT/)
  assert.ok(MAX_REFERENCES>0)
})
for(const value of ['/media/../escape.webp','/media/%2e%2e/escape','/images/works/%252e%252e/file','/images/works/%2Fetc/passwd','/images/works/%5cserver','/images/works/a/../../x','/images/works/%00x','/images/works/a?token=secret','/images/works/a#secret','//remote.invalid/share','file:///private','/media/not-v4.webp','/images/works/NUL.json','/images/works/a%ZZ'])test('unsafe decoded reference refuses: '+value,()=>assert.throws(()=>mapReference(value)))
test('encoded legacy name maps once; external URLs stay unverified',()=>{
  assert.deepEqual(mapReference('/images/works/a%20b.png'),{kind:'local',root:'public',relative:'images/works/a b.png'})
  assert.deepEqual(mapReference('https://external.invalid/a'),{kind:'external_unverified'})
})
for(const value of [String.raw`\\server.invalid\share`, '//server.invalid/share',String.raw`\\?\C:\media`,String.raw`\\.\NUL`,String.raw`\??\C:\media`,String.raw`\Device\HarddiskVolume1\media`,'smb:share','C:relative','NUL','../escape'])test('bad root refuses before filesystem lookup: '+value,()=>{
  const p=spawnSync(process.execPath,['--import',guard,'--import',fsGuard,cliPath,'--media-root',value,'--format','json'],{encoding:'utf8',timeout:10_000})
  assert.equal(p.status,2);assert.equal(p.stderr,'');assert.equal(JSON.parse(p.stdout).errors[0].code,'INPUT_PATH')
})
test('filesystem guard has a valid-path negative control; invalid reference path is checked before root IO',async t=>{
  const f=await fixture(t);const p=spawnSync(process.execPath,['--import',fsGuard,cliPath,'--media-root',f.mediaRoot,'--format','json'],{encoding:'utf8'})
  assert.equal(p.status,2);assert.match(p.stderr,/forbids filesystem lookup/)
  const r=await auditMedia({...f,references:'https://outside.invalid/input'});assert.equal(r.errors[0].code,'INPUT_PATH')
})
test('network guard blocks fetch, socket and DNS, rather than merely asserting no network',()=>{
  for(const script of ['fetch("http://127.0.0.1:1")','require("net").connect(1)','require("dns").lookup("example.invalid",()=>{})']){
    const p=spawnSync(process.execPath,['--import',guard,'-e',script],{encoding:'utf8'});assert.notEqual(p.status,0);assert.match(p.stderr,/forbids network/)
  }
})
test('safe output hashes non-ASCII and email-like filenames and drops arbitrary snapshot PII',async t=>{
  const f=await fixture(t);await writeFile(path.join(f.mediaRoot,'private@example.invalid'),'x');await writeFile(path.join(f.mediaRoot,'顧客照片.png'),'x')
  await writeFile(f.references,JSON.stringify({coverage:'unknown',works:[{coverImage:url,email:'PRIVATE-CUSTOMER',adminNote:'PRIVATE-NOTE'}]}))
  const r=await auditMedia(f);const output=JSON.stringify(r)+formatText(r)
  for(const secret of ['private@example.invalid','顧客照片','PRIVATE-CUSTOMER','PRIVATE-NOTE',f.dir])assert.ok(!output.includes(secret))
  assert.equal(r.files.filter(x=>x.relative.startsWith('redacted-')).length,2)
})
test('CLI rejects unknown args, missing input, invalid formats; help is not a scan',()=>{
  assert.equal(cli(['--help']).status,0)
  for(const args of [[],['--unknown','private-value'],['--format','yaml'],['extra']]){const p=cli(args);assert.equal(p.status,2);assert.ok(!p.stdout.includes('private-value'));assert.equal(p.stderr,'')}
})
