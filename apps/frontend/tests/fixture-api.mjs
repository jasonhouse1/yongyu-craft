import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'

// Isolated container only: self-made public test data, no database or customer input.
const url = process.env.SEC001_FIXTURE_IMAGE
if (!/^\/media\/[0-9a-f-]{36}\.webp$/.test(url)) throw Error('無效的測試檔')
const sha256 = createHash('sha256').update(readFileSync('/data' + url)).digest('hex')
const work={id:'00000000-0000-4000-8000-000000000032',slug:'sec001-fixture',titleZh:'SEC-001 自製公開測試圖',
  descriptionZh:'程式自製金色漸層與細線測試圖，非真實販售商品。',categoryId:'ring',materials:['測試素材'],techniques:[],
  priceType:'inquiry',currency:'TWD',isAvailable:true,isCustomizable:false,isFeatured:true,status:'published',
  coverImage:url + '?v=' + sha256,images:[{id:'old',url:'/images/works/lumiere-ring/main.png',altZh:'既有圖片相容性',sortOrder:0}],
  createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z'}
createServer((request,response)=>{
  response.setHeader('content-type','application/json')
  if(request.method!=='GET'){response.writeHead(405);response.end('{}');return}
  if(request.url === '/api/works' + url) return response.end(JSON.stringify({ sha256 }))
  if(request.url?.split('?')[0]===`/api/works/${work.id}`)response.end(JSON.stringify(work))
  else response.end(JSON.stringify({items:request.url?.startsWith('/api/works')?[work]:[],total:1,page:1,limit:100}))
}).listen(4313,'127.0.0.1')
