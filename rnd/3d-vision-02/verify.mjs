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

// 四案成環後不再進入熔球路徑。第五案全程比對原曲線，五案都須無縫交給第三幕。
const { firstAct, reviewOptions, boundary, seatStart, handoff }=await import('./prototype/act1.js')
assert.deepEqual([boundary,seatStart,handoff],[1500,2520,3200])
assert.deepEqual(reviewOptions(''),{choice:1,autoplay:false})
for(const arg of ['0','6','02','-1','2.5',''])assert.equal(reviewOptions('?act1='+arg).choice,1)
assert.equal(reviewOptions('?autoplay=true').autoplay,false)
for(const [width,height] of [[1440,900],[390,844],[320,568],[430,932]]){
  Object.assign(screen,{width,height})
  const cameraKeys=['x','y','z','dx','dy','zoom','focus','lamp']
  for(const ms of [1200,boundary,1800]){
    const poses=Array.from({length:5},(_,i)=>firstAct(ms,i+1))
    const angles=poses.map(p=>orient(p.x,p.y,p.z))
    for(const [i,a] of angles.entries())for(const b of angles.slice(i+1)){
      assert(Math.hypot(...a.map((x,j)=>x-b[j]))>.12,'鍛造前後不應回到同一視角')
    }
  }
  for(let choice=1;choice<=5;choice++){
    assert.deepEqual(reviewOptions('?act1='+choice+'&autoplay=1'),{choice,autoplay:true})
    const sample=t=>firstAct(t,choice)
    let peak=0,flashes=0,descending=false
    let last=sample(0)
    for(let ms=1;ms<=handoff;ms++){
      const pose=sample(ms)
      const intro=pose.intro
      if(choice===5)assert.deepEqual(pose,opening(ms))
      else if(ms<handoff){
        assert.equal(pose.form,1,'不允許重走光團形變')
        assert.equal(pose.gravity+pose.heat,0,'不得套回舊彎光或熔球反射')
        assert.equal(Boolean(intro),ms<seatStart)
        assert.equal(Boolean(pose.worked),ms>=seatStart,'六爪生長時須保留完整戒身')
        assert.equal(pose.grow,opening(ms).grow)
        if(ms>=1100){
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
        if(intro.star===1&&previous<1)flashes++
        peak=Math.max(peak,intro.star)
      }
      for(const key of ['strike','shape','studio','background']){
        const a=last.intro?.[key]??1,b=intro?.[key]??1
        assert(a>=0&&b<=1&&b>=a&&b-a<.004,'過渡權重不連續 '+key)
      }
      for(const key of cameraKeys){
        assert(Number.isFinite(pose[key]))
        assert(Math.abs(pose[key]-last[key])<(key==='zoom'?.11:.008),'鏡頭跳格 '+key)
      }
      last=pose
    }
    if(choice===3){assert.equal(peak,1);assert.equal(flashes,1)}
    if(choice!==5){
      for(const ms of [boundary,1800]){
        const ring=sample(ms).intro
        assert.equal(ring.choice,choice)
        assert(ring.strike>.9&&ring.shape<.01&&ring.studio===0,'保留各案的中空鍛面')
      }
      const ready=sample(seatStart-.01)
      assert.equal(ready.intro.shape,1)
      assert.equal(ready.intro.studio,1)
      assert.equal(ready.intro.background,1)
      const {worked,heat,...before}=sample(handoff-.01)
      const {heat:originalHeat,...target}=opening(handoff-.01)
      assert(worked)
      assert(Math.abs(heat-originalHeat)<1e-9,'交棒前成色有可見偏差')
      assert.deepEqual(before,target,'交棒前鏡位與六爪位置必須完全相同')
    }
    for(const mark of [boundary,seatStart,handoff]){
      const left=sample(mark-.01),right=sample(mark+.01)
      for(const key of [...cameraKeys,'grow','heat','gravity']){
        assert(Math.abs(left[key]-right[key])<.00016,'交界跳格 '+mark+' '+key)
      }
    }
    for(const t of [handoff,handoff+1,...Array.from({length:349},(_,i)=>handoff+i*1000/60)]){
      assert.deepEqual(sample(t),opening(t))
    }
    for(const t of [0,400,800,1200,1500,1800,2250,2520,2900,3200]){
      const frame=sample(t)
      sample(9000)
      assert.deepEqual(sample(t),frame)
    }
  }
  console.log(width+'×'+height+'，五案在 1.5、2.52、3.2 秒交接連續，前四案保留環口，第五案及第三至第五幕維持原版。')
}
