import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

const port=Number(process.argv[2]??4185)
if(!Number.isInteger(port)||port<4185||port>65535)throw Error('請指定 4185 至 65535 的連接埠。')
const files=new Set([
  'index.html','atelier.css','vector.css','player.js','viewer.js','story.js','reference.js',
  'act1.js','act1-shapes.js','act1-metal.js','act1.css','frame-visibility.js',
  'act1-ground.js','act1-hammer.js','act1-grains.js','cinema.js','cinema.css',
  'review.js','blueprint-geometry.js','blueprint.js','blueprint.css','signature.js','signature.css','craft.js','liquid.js','polish.js',
  'model.js','renderer.js','forge.js','optics.js','space.js','vault.js'
])
const types={html:'text/html',css:'text/css',js:'text/javascript'}
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; frame-ancestors 'self' http://127.0.0.1:* http://localhost:*; base-uri 'none'; form-action 'none'")
  if(!['GET','HEAD'].includes(req.method))return res.writeHead(405,{Allow:'GET, HEAD'}).end()
  const name=req.url.split('?')[0].slice(1)||'index.html'
  if(!files.has(name))return res.writeHead(404).end()
  try{
    const data=await readFile(new URL('./'+name,import.meta.url))
    res.writeHead(200,{'Content-Type':types[name.split('.').pop()]+'; charset=utf-8','Content-Length':data.length})
    res.end(req.method==='HEAD'?undefined:data)
  }catch{res.writeHead(500).end()}
})
server.on('error',error=>{
  console.error(error.code==='EADDRINUSE'?'連接埠已使用，請指定其他連接埠。':'本機預覽無法啟動。')
  process.exitCode=1
})
server.listen(port,'127.0.0.1',()=>console.log('永裕工藝｜本機預覽 http://127.0.0.1:'+port+'/'))
