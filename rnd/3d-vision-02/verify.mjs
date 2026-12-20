// 僅讀取隔離原型及第一輪的程序幾何，不啟動前後端。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { metalwork, brilliant, orient, transform } from './prototype/model.js'

const source=await readFile(new URL('../3d-vision-01/prototype/index.html',import.meta.url),'utf8')
const geometry=source.match(/<script id="geometry">([\s\S]*?)<\/script>/)[1]
const [oldBand,oldStone]=runInNewContext(geometry+'\n;[metalwork(),brilliant()]')
const band=metalwork(), stone=brilliant()
for(const [before,after] of [[oldBand,band],[oldStone.target,stone.target]]){
  for(const key of ['vertices','indices'])assert.deepEqual(after[key],Array.from(before[key]))
}
assert.deepEqual(stone.planes,Array.from(oldStone.planes))
assert.equal(band.hoopVertices,209*44)
assert.equal(band.hoopCount,208*44*6)
assert.equal(stone.planes.length,89*4)

const screen={width:1440,height:900}
globalThis.matchMedia=query=>({
  get matches(){
    return screen.width<=760&&(!query.includes('max-height')||screen.height<=710)
  }
})
const { opening,exhibit }=await import('./prototype/story.js')
const { reference }=await import('./prototype/reference.js')
for(const [width,height] of [[1440,900],[390,844],[320,568],[430,932]]){
  Object.assign(screen,{width,height})
  const samples=Array.from({length:541},(_,i)=>opening(i*1000/60))
  for(let i=540;i>=0;i--){
    const t=i*1000/60
    const frame=opening(t)
    assert.deepEqual(frame,samples[i])
    for(const value of Object.values(frame))if(typeof value==='number')assert(Number.isFinite(value))
    if(t>=3200)assert(frame.form===1&&frame.grow===1)
    if(t>=4500)assert.equal(frame.twist,0)
    if(t>=5000)assert.equal(frame.lift,0)
    if(t>=4350&&t<=4620)assert(Math.abs(frame.lift-.72)<1e-12)
    if(i>0){
      const last=samples[i-1]
      assert(frame.form>=last.form&&frame.grow>=last.grow&&frame.lift<=last.lift)
      assert(i<=300?frame.beat>=last.beat:frame.beat<=last.beat)
    }
    const {x,y,z,focus,lift,showStone}=frame
    const rotation=orient(x,y,z)
    // 檢查齊次裁切條件。只檢查朝向觀眾的近面，不把微距取景的左右邊界當破洞。
    const check=(a,b,c)=>{
      const depth=rotation[2]*a+rotation[5]*(b-focus)+rotation[8]*c
      assert(.22*depth<1-depth/8,'超過近裁切面')
    }
    if(t>=3200){
      const v=band.vertices
      for(let k=0;k<v.length;k+=6)check(v[k],v[k+1],v[k+2])
    }
    if(showStone){
      const center=1.515+lift
      // 主鑽尚在上方時也檢查所有實際切面頂點。
      const turn=orient(0,frame.twist,0)
      for(let k=0;k<stone.target.vertices.length;k+=6){
        const [a,b,c]=transform(turn,stone.target.vertices.slice(k,k+3))
        check(.495*a,center+.495*b,.495*c)
      }
    }
  }
  assert.equal(samples.filter(s=>s.beat===1).length,1)
  assert.equal(samples[300].beat,1)
  const end=opening(9000), start=exhibit()
  for(const k of ['x','z','fit','zoom','dx','dy','focus'])assert(Math.abs(end[k]-start[k])<1e-12)
  assert(Math.abs(end.lamp)<1e-12)
  const matrix=pose=>new Float32Array(orient(pose.x,pose.y,pose.z))
  assert.deepEqual(matrix(end),matrix(start))
  assert.equal(reference(7200).title,1)
  console.log(width+'×'+height+'，541 格往返、單次峰值、近裁切及交棒矩陣通過')
}
console.log('戒圈與六爪、主石網格及 89 組切面平面與第一輪相同。')
