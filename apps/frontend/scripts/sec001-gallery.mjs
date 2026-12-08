import {execFileSync,spawn} from 'node:child_process'
import {createRequire} from 'node:module'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import sharp from 'sharp'

// Run only against the scratch integration image (PR31 + SEC-001), never a deployed site.
const require=createRequire(import.meta.url)
const name=`sec001-gallery-${Date.now()}`;const volume=`${name}-media`
const base='http://127.0.0.1:4312';const key='sec001-fixture-key-not-production'
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8'}).trim()
let created=false
try{
  docker('volume','create',volume)
  docker('run','-d','--name',name,'--memory','1g','--cpus','2','-p','127.0.0.1:4312:3000',
    '--mount',`type=volume,source=${volume},target=/data/media`,'-e',`ADMIN_SECRET_KEY=${key}`,
    '-e',`MEDIA_TRUSTED_ORIGIN=${base}`,'-e','MEDIA_UPLOAD_ENABLED=true','-e','MEDIA_STORAGE_DIR=/data/media',
    process.env.SEC001_GALLERY_IMAGE??'sec001-integration:test')
  created=true
  for(let i=0;i<60;i++){
    try{if((await fetch(base+'/images/works/lumiere-ring/main.png')).ok)break}catch{/* startup */}
    await new Promise(resolve=>setTimeout(resolve,500))
  }
  const raw=Buffer.alloc(2048*1024*4)
  for(let y=0;y<1024;y++)for(let x=0;x<2048;x++){
    const i=(y*2048+x)*4;raw[i]=x%16<2?245:150+x%80;raw[i+1]=x%16<2?220:100+y%90;raw[i+2]=70;raw[i+3]=x<32?x*8:255
  }
  const png=await sharp(raw,{raw:{width:2048,height:1024,channels:4}}).png().toBuffer()
  const form=new FormData();form.set('file',new Blob([png],{type:'image/png'}),'self-made-macro.png')
  const response=await fetch(base+'/api/upload',{method:'POST',body:form,headers:{origin:base,cookie:`admin_key=${key}`,'x-media-upload':'1'}})
  assert.equal(response.status,200,await response.clone().text())
  const {url}=await response.json()
  docker('cp',path.resolve('tests/fixture-api.mjs'),`${name}:/tmp/sec001-fixture-api.mjs`)
  docker('exec','-d','-e',`SEC001_FIXTURE_IMAGE=${url}`,name,'node','/tmp/sec001-fixture-api.mjs')
  await new Promise(resolve=>setTimeout(resolve,500))
  await new Promise((resolve,reject)=>{
    const browser=spawn(process.execPath,[require.resolve('@playwright/test/cli'),'test','--config','tests/playwright.config.ts'],{
      stdio:'inherit',windowsHide:true,env:{...process.env,SEC001_BASE_URL:base,SEC001_GALLERY:'true'},
    })
    browser.once('error',reject);browser.once('close',code=>code===0?resolve():reject(new Error('Gallery browser verification failed')))
  })
  await mkdir('../../artifacts/sec001',{recursive:true})
  await writeFile('../../artifacts/sec001/gallery-results.json',JSON.stringify({status:'PASS',featureHead:'10eb0021adc7ff1d11fc2b9885ee7bd5bade0c0e',fixture:'self-made public test image, no DB',desktop:true,mobile:true},null,2))
}finally{
  if(created)docker('rm','-f',name)
  docker('volume','rm',volume)
}
