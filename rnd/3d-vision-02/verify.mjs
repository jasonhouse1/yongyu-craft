// 僅讀取本輪隔離原型，不啟動前後端。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { metalwork, brilliant, orient, transform } from './prototype/model.js'

// e4d30e8 已對照首輪的所有頂點、法線和索引。本輪在指定目錄內驗證同一份幾何原始碼。
const geometry=await readFile(new URL('./prototype/model.js',import.meta.url),'utf8')
assert.equal(createHash('sha256').update(geometry.replaceAll('\r','')).digest('hex'),
  '7639ec34f402656394d2e6d2c26bfae1a637e77b8ad6add16221374bba74926f','六爪或主石模型被更動')
const band=metalwork(), stone=brilliant()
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

const { firstAct,reviewOptions,concepts,boundary,seatStart,handoff }=await import('./prototype/act1.js')
const { duration,chapters,storyTime }=await import('./prototype/story.js')
const ids=Object.keys(concepts).map(Number)
assert.deepEqual(ids,[1,3,4,5,6,7,8,9])
assert.deepEqual([boundary,seatStart,handoff,duration],[3000,4020,4700,10500])
assert.deepEqual(chapters.map(([t])=>t),[0,3000,4700,7000,9000])
assert.deepEqual(reviewOptions(''),{choice:1,autoplay:false})
for(const id of ['0','2','10','02','-1','2.5',''])assert.equal(reviewOptions('?act1='+id).choice,1)
assert.equal(reviewOptions('?autoplay=true').autoplay,false)
for(let t=1;t<=duration;t++){
  const delta=storyTime(t)-storyTime(t-1)
  assert(delta>0&&delta<=1.000001)
  if(t>=boundary)assert(Math.abs(delta-1)<.00001)
}
assert.equal(storyTime(boundary),1500)
assert.equal(storyTime(duration),9000)

for(const [width,height] of [[1440,900],[390,844],[320,568],[430,932]]){
  Object.assign(screen,{width,height})
  const cameraKeys=['x','y','z','dx','dy','zoom','focus','lamp']
  for(const choice of ids){
    assert.deepEqual(reviewOptions('?act1='+choice+'&autoplay=1'),{choice,autoplay:true})
    const sample=t=>firstAct(t,choice)
    let descending=false,hits=0,last=sample(0)
    for(let ms=1;ms<=handoff;ms++){
      const pose=sample(ms)
      const intro=pose.intro
      const old=opening(storyTime(ms))
      if(choice===5)assert.deepEqual(pose,old)
      else if(ms<handoff){
        assert.equal(pose.form,1,'不允許重走光團形變')
        assert.equal(pose.gravity+pose.heat,0,'不得套回舊彎光或熔球反射')
        assert.equal(Boolean(intro),ms<seatStart)
        assert.equal(Boolean(pose.worked),ms>=seatStart,'鑲座生長時須保留完整戒身')
        assert.equal(pose.grow,old.grow)
        if(ms>=2450){
          assert(Math.abs(orient(pose.x,pose.y,pose.z)[8])>.34,'環口不得側轉成一條線')
          if(intro)assert.equal(intro.star+intro.mirror,0)
        }
      }
      if(intro){
        for(const value of Object.values(intro))assert.ok(Number.isFinite(value))
        assert.equal(intro.choice,choice)
        assert(intro.mirror===0||choice===1)
        assert(intro.star===0||choice===3)
        const previous=last.intro.star
        if(intro.star<previous)descending=true
        if(intro.star>previous)assert(!descending,'星芒不得再次變亮')
        if(choice===6){
          assert(intro.bend>=last.intro.bend&&intro.bend<=1.000001)
          if(intro.press>=.999&&last.intro.press<.999)hits++
        }
      }
      for(const key of ['strike','shape','studio','background']){
        const a=last.intro?.[key]??1,b=intro?.[key]??1
        assert(a>=0&&b<=1&&b>=a&&b-a<.004,'過渡權重不連續 '+key)
      }
      for(const key of cameraKeys){
        assert(Number.isFinite(pose[key]))
        assert(Math.abs(pose[key]-last[key])<(key==='zoom'?.06:.008),'鏡頭跳格 '+key)
      }
      last=pose
    }
    if(choice===1){
      assert(sample(1000).intro.impact===0)
      assert(sample(1500).intro.impact===1&&sample(1500).intro.mirror>0)
      assert(sample(2000).intro.spread>.76)
    }
    if(choice===3)assert(descending)
    if(choice===6){assert.equal(hits,3);assert(Math.abs(sample(2300).intro.bend-1)<1e-6)}
    if(choice!==5){
      const ring=sample(boundary).intro
      assert.equal(ring.choice,choice)
      assert(ring.strike>.85&&ring.shape===0&&ring.studio===0,'保留各案的中空鍛面')
      const ready=sample(seatStart-.01)
      for(const k of ['shape','studio','background'])assert.equal(ready.intro[k],1)
      const {worked,heat,...before}=sample(handoff-.01)
      const {heat:originalHeat,...target}=opening(storyTime(handoff-.01))
      assert(worked&&Math.abs(heat-originalHeat)<1e-9)
      assert.deepEqual(before,target,'交棒前鏡位與六爪位置必須完全相同')
    }
    for(const mark of [boundary,seatStart,handoff]){
      const left=sample(mark-.01),right=sample(mark+.01)
      for(const key of [...cameraKeys,'grow','heat','gravity']){
        assert(Math.abs(left[key]-right[key])<.00016,'交界跳格 '+mark+' '+key)
      }
    }
    let peaks=0
    for(let i=0;i<=630;i++){
      const t=i*1000/60,pose=sample(t)
      if(t>=handoff)assert.deepEqual(pose,opening(t-1500))
      if(pose.beat===1){peaks++;assert.equal(t,6500)}
      sample(duration)
      assert.deepEqual(sample(t),pose)
    }
    assert.equal(peaks,1)
  }
  console.log(width+'×'+height+'，八案逐毫秒鏡位、3／4.02／4.7 秒交棒、631 格往返與落鑽通過。')
}

const {controlsState,fullscreenControl,viewpoint}=await import('./prototype/cinema.js')
let visible=true,armed
const clock={
  setTimeout(fn,delay){armed={fn,delay};return 1},
  clearTimeout(){armed=null}
}
const controls=controlsState(quiet=>{visible=!quiet},clock)
controls.play(true)
assert(visible&&armed.delay===1000)
armed.fn()
assert(!visible)
controls.wake()
assert(visible&&armed.delay===2500)
controls.focus(true)
assert(visible&&!armed)
controls.focus(false)
armed.fn()
assert(!visible)
controls.play(false)
assert(visible&&!armed)
const frame=firstAct(1250,1)
assert.equal(viewpoint(frame,true,true,1,1),frame)
assert.equal(viewpoint(frame,false,false,1,1),frame)
const tilted=viewpoint(frame,true,false,1,1)
assert.notEqual(tilted.y,frame.y)
assert(Math.abs(tilted.y-frame.y)<.014&&Math.abs(tilted.x-frame.x)<.01)
assert.deepEqual(viewpoint(opening(9000),true,false,1,1),opening(9000))
const button={setAttribute(k,v){this[k]=v}}
assert.equal(fullscreenControl({},button),false)
assert(button.hidden)
const doc={
  fullscreenEnabled:true,
  documentElement:{async requestFullscreen(){doc.fullscreenElement=this;doc.notify()}},
  async exitFullscreen(){doc.fullscreenElement=null;doc.notify()},
  addEventListener(k,fn){assert.equal(k,'fullscreenchange');this.notify=fn}
}
assert(fullscreenControl(doc,button)&&!button.hidden)
await button.onclick()
assert.equal(button['aria-pressed'],'true')
await button.onclick()
assert.equal(button['aria-pressed'],'false')
console.log('操作退場、喚回、焦點、原生全螢幕狀態與停用視差通過。')
