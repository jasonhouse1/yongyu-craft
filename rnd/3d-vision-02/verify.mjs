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

// 戒身後兩側拱橋、六組爪桿／爪尖／圓頭、最後一圈腰箍。著色器的分段必須對應原模型。
const shoulderVertices=41*18, clawVertices=(25+13)*18+13*20
const collar=band.hoopVertices+shoulderVertices*2+6*clawVertices
assert.equal(clawVertices,944)
assert.equal(collar-band.hoopVertices,7140)
assert.equal(band.vertices.length/6,collar+101*14)
for(let i=0;i<6;i++){
  const at=(band.hoopVertices+2*shoulderVertices+clawVertices*i)*6
  const angle=(i+.5)*Math.PI/3
  const axis=band.vertices[at]*Math.cos(angle)+band.vertices[at+2]*Math.sin(angle)
  assert(axis>.02&&axis<.13)
}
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

const { firstAct,reviewOptions,concepts,shortlist,methods,boundary,seatStart,handoff }=await import('./prototype/act1.js')
const { duration,chapters,storyTime,suspendedTime }=await import('./prototype/story.js')
assert.equal(suspendedTime(null,3000),0)
for(const gap of [0,8,16,16.7,33,50,100,150,151,850,1866]){
  const progress=gap-suspendedTime(9000,9000+gap)
  assert(Math.abs(progress-Math.min(gap,1000/60))<1e-9)
}
const ids=Object.keys(concepts).map(Number)
assert.deepEqual(ids,[1,3,4,5,6,7,8,9])
assert.deepEqual(shortlist,[1,7,8,5])
assert.equal(new Set(Object.values(methods)).size,3)
assert.deepEqual([boundary,handoff,duration],[3000,5500,12000])
assert(Math.abs(storyTime(seatStart)-2520)<1e-6)
assert.equal(storyTime(handoff),3200)
assert.equal(storyTime(7300),5000)
assert.equal(storyTime(9800),7500)
assert.deepEqual(chapters.map(([t])=>t),[0,3000,5500,7800,9800])
assert.deepEqual(reviewOptions(''),{choice:1,autoplay:false})
for(const id of ['0','2','10','02','-1','2.5',''])assert.equal(reviewOptions('?act1='+id).choice,1)
assert.equal(reviewOptions('?autoplay=true').autoplay,false)
for(let t=1;t<=duration;t++){
  const delta=storyTime(t)-storyTime(t-1)
  assert(delta>0&&delta<=1.000001)
  if(t>=boundary)assert(delta>.52-.00001)
}
assert.equal(storyTime(boundary),1500)
assert.equal(storyTime(duration),9000)

for(const [width,height] of [[1440,900],[390,844],[320,568],[430,932]]){
  Object.assign(screen,{width,height})
  const cameraKeys=['x','y','z','dx','dy','zoom','focus','lamp']
  for(const mark of [boundary,handoff,9800])assert(Math.abs(storyTime(mark+.1)-storyTime(mark-.1)-.2)<.00004)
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
        assert.equal(pose.method,methods[choice]?choice:undefined)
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
      const {worked,heat,method,...before}=sample(handoff-.01)
      assert.equal(method,methods[choice]?choice:undefined)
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
    for(let i=0;i<=720;i++){
      const t=i*1000/60,pose=sample(t)
      if(t>=handoff)assert.deepEqual(pose,opening(storyTime(t)))
      if(pose.beat===1){peaks++;assert.equal(t,7300)}
      sample(duration)
      assert.deepEqual(sample(t),pose)
    }
    assert.equal(peaks,1)
  }
  console.log(width+'×'+height+'，八案逐毫秒鏡位、3／鑲座／5.5 秒交棒、721 格往返與落鑽通過。')
}

// 三套工法各有自己的構圖，收尾兩個關鍵點和第三幕後的所有姿勢均共用。
for(const t of [3000,3500,4000,4500]){
  const lens=[1,7,8].map(id=>firstAct(t,id))
  assert.equal(new Set(lens.map(p=>[p.zoom,p.x,p.z,p.lamp].join(','))).size,3)
}
for(const t of [5500,5517,5533,7300,9800,10500,11500,12000]){
  for(const id of ids)assert.deepEqual(firstAct(t,id),firstAct(t,1))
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

// 第四輯的資訊抽屜在降級時也可開啟，滑過預覽，點擊固定。
const markup=await readFile(new URL('./prototype/index.html',import.meta.url),'utf8')
const drawer=markup.match(/<section id="details"[^>]* hidden>([\s\S]+?)<\/section>/)?.[1]
assert(drawer?.includes('合成模型・概念展示，非商品實拍')&&drawer.includes('光影為藝術近似'))
assert.match(markup,/id="info"[^>]+aria-controls="details" aria-expanded="false"/)
for(const id of ['prev','next','dismiss'])assert(drawer.includes('id="'+id+'"'))
assert.equal(markup.match(/class="frames"/g).length,1)
const {reviewDrawer,stepKey}=await import('./prototype/review.js')
const eventNode=()=>({listeners:{},addEventListener(k,fn){this.listeners[k]=fn}})
const info={setAttribute(k,v){this[k]=v},focus(){testDoc.activeElement=this}}
const details={hidden:true,contains:el=>el===dismiss},dismiss={}
const elements={'#info':info,'#details':details,'#dismiss':dismiss}
const root={...eventNode(),querySelector:key=>elements[key],contains:el=>Object.values(elements).includes(el)}
const testDoc=eventNode()
let retained=false
const panel=reviewDrawer(root,testDoc,open=>{retained=open})
function checkPanel(open){
  assert.equal(details.hidden,!open)
  assert.equal(info['aria-expanded'],String(open))
  assert.equal(retained,open)
}
root.listeners.pointerenter({pointerType:'touch'})
assert(details.hidden)
root.listeners.pointerenter({pointerType:'mouse'})
checkPanel(true)
root.listeners.pointerleave()
checkPanel(false)
root.listeners.pointerenter({pointerType:'mouse'})
info.onclick()
root.listeners.pointerleave()
checkPanel(true)
testDoc.activeElement=dismiss
dismiss.onclick()
assert.equal(testDoc.activeElement,info)
checkPanel(false)
info.onclick()
checkPanel(true)
testDoc.listeners.pointerdown({target:{}})
checkPanel(false)
info.onclick()
root.listeners.focusout({relatedTarget:info})
checkPanel(true)
assert(panel.dismiss()&&!panel.dismiss())
checkPanel(false)
for(const [key,target] of [[',','prev'],['.','next'],['x',null]]){
  const e={key,target:{matches:()=>false}}
  assert.equal(stepKey(e),target)
  for(const k of ['altKey','ctrlKey','shiftKey','metaKey','isComposing'])assert.equal(stepKey({...e,[k]:true}),null)
  assert.equal(stepKey({...e,target:{matches:()=>true}}),null)
}
console.log('第四輯說明文字、預設收合、滑過、固定、收起、焦點及逐格快捷鍵通過。')

// 原生按鈕的順序決定定位鍵的路徑。說明不隨時間軸的透明度一起退場。
const footer=markup.split('<footer>')[1].split('</footer>')[0]
assert.match(footer,/<\/div>\s*<div class="review">\s*<button id="info"[^>]*>\s*<span class="brief">立體概念展示<\/span>/)
const keys=[...footer.matchAll(/<button id="(info|dismiss|prev|next)"([^>]*)>/g)]
assert.deepEqual(keys.map(m=>m[1]),['info','dismiss','prev','next'])
for(const m of keys)assert.doesNotMatch(m[2],/tabindex|disabled|aria-hidden|inert|hidden/)
const cinemaStyle=await readFile(new URL('./prototype/cinema.css',import.meta.url),'utf8')
assert.doesNotMatch(cinemaStyle,/\.quiet[^{}]*(?:\.review|#info|\.brief)[^{}]*\{[^}]*(?:opacity:\s*0|display:\s*none|visibility:\s*hidden|pointer-events:\s*none)/)
assert.match(cinemaStyle,/\.review\s*\{[^}]*pointer-events:auto/)
const {reviewNavigation}=await import('./prototype/review.js')
let position=1500
const buttons={'#play':{},'#skip':{},'#prev':{click:()=>position--},'#next':{click:()=>position++}}
testDoc.querySelector=k=>buttons[k]
reviewNavigation(testDoc,panel,()=>{position=duration},()=>{position=0},()=>position===duration)
function press(key){
  let prevented=false
  testDoc.listeners.keydown({key,target:{matches:()=>false},preventDefault(){prevented=true}})
  return prevented
}
root.listeners.pointerenter({pointerType:'touch'})
checkPanel(false)
info.onclick()
checkPanel(true)
assert(press(',')&&position===1499)
assert(press('.')&&position===1500)
testDoc.activeElement=dismiss
assert(press('Escape'))
checkPanel(false)
assert.equal(testDoc.activeElement,info)
testDoc.fullscreenElement={}
assert(!press('Escape')&&position===1500)
testDoc.fullscreenElement=null
buttons['#skip'].onclick()
assert.equal(position,duration)
buttons['#skip'].onclick()
assert.equal(position,0)
press('Escape')
assert.equal(position,duration)
console.log('常駐揭露、觸控啟用、鍵盤順序、回焦、逐格、略過及全螢幕優先退出通過。')

const {projections}=await import('./prototype/blueprint-geometry.js')
const drawing=projections(band,stone.target)
assert.equal(drawing.tips.length,6)
assert.equal(drawing.pins.length,6)
const centreRadius=band.vertices[(52*44+11)*6]
for(let i=0;i<6;i++){
  const [x,z]=drawing.tips[i]
  const bead=band.hoopVertices+shoulderVertices*2+i*clawVertices+38*18
  assert(Math.abs(x*centreRadius/100-band.vertices[bead*6])<1e-8)
  assert(Math.abs(z*centreRadius/100-band.vertices[bead*6+2])<1e-8)
  const a=(i+.5)*Math.PI/3
  assert(Math.abs(x*Math.sin(a)-z*Math.cos(a))<1e-7)
}
assert(Math.abs(drawing.inner*centreRadius/100-band.vertices[(52*44+22)*6])<1e-8)
assert(Math.abs(drawing.outer*centreRadius/100-band.vertices[(52*44)*6])<1e-8)
assert.equal(drawing.axisY,-1.515*(100/centreRadius))
const forge=await readFile(new URL('./prototype/forge.js',import.meta.url),'utf8')
assert(forge.includes('spin*position*.495+vec3(0.,1.515+lift,0.)'))
for(const part of ['head','profile','table','face','hatching','section']){
  assert(drawing[part].length>30)
  assert.doesNotMatch(drawing[part],/undefined|NaN|Infinity/)
}

const {sheetLayout,drafting}=await import('./prototype/blueprint.js')
const svg={
  hasAttribute(k){return k in this},setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]},
  querySelector:()=>({style:{},setAttribute(){}}),querySelectorAll:()=>[]
}
const draft=drafting(svg,band,stone.target)
for(const [w,h] of [[1440,900],[1024,768],[390,844],[320,568],[430,932],[400,420],[760,900]]){
  const sheet=sheetLayout(w,h)
  assert(sheet.left>=0&&sheet.y>0&&sheet.y+sheet.height<h)
  assert(sheet.cx>1.13*sheet.r&&sheet.cy>1.68*sheet.r)
  draft(sheet,.73,1,[-1,0,0,0,1])
  assert(!('hidden' in svg))
  const words=[...svg.innerHTML.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m=>m[1].replaceAll(/\s/g,''))
  for(const text of ['正視','側視','俯視','爪座剖面','六爪定位','戒圈內緣','主石','設計藍圖','概念示意圖']){
    assert(words.includes(text),text)
  }
  for(const text of words)assert.doesNotMatch(text,/[0-9A-Za-z°±Ø½]|材質|圖號|公差|戒圍|毫米|比例|品名/)
  assert.deepEqual(words.slice(words.indexOf('設計藍圖'),words.indexOf('設計藍圖')+2),['設計藍圖','概念示意圖'])
  const strokes=[...svg.innerHTML.matchAll(/data-from="([-.\d]+)"/g)].map(m=>Number(m[1]))
  assert(new Set(strokes).size>=7&&Math.min(...strokes)<0&&Math.max(...strokes)>.5)
  assert(!/Infinity|NaN/.test(svg.innerHTML))
  draft(sheet,1.61)
  assert('hidden' in svg)
}
console.log('模型投影、六爪位置、工藝圖分筆、三視圖、無規格標題欄及退場檢查通過。')

// 可選的交付檢查。只讀本輪輸出，無須啟動網站或安裝影像函式庫。
if(process.argv.includes('--shots')){
  const proof=new Set()
  async function jpeg(file,w,h){
    const data=await readFile(new URL('./shots/'+file,import.meta.url))
    assert.equal(data.readUInt16BE(0),0xffd8,file)
    assert.equal(data.readUInt16BE(data.length-2),0xffd9,file)
    let pos=2
    while(pos+9<data.length){
      const marker=data.readUInt16BE(pos)
      if(marker===0xffc0||marker===0xffc2){
        assert.deepEqual([data.readUInt16BE(pos+7),data.readUInt16BE(pos+5)],[w,h],file)
        proof.add(file)
        return
      }
      if(marker===0xffda)break
      const length=data.readUInt16BE(pos+2)
      assert(length>=2,file)
      pos+=2+length
    }
    assert.fail('缺少影像尺寸 '+file)
  }
  for(const [w,h] of [[1440,900],[390,844]]){
    for(const id of shortlist.filter(i=>i!==5)){
      for(let ms=0;ms<=duration;ms+=500){
        await jpeg('r3/'+w+'/act1-'+id+'-'+ms/1000+'.jpg',w,h)
      }
      await jpeg('r3/review/study-'+id+'-'+w+'.jpg',...(w===1440?[3978,2898]:[2020,4625]))
    }
    await jpeg('r3/closing-'+w+'.jpg',w,h)
  }
  await jpeg('act1-overview-r3.jpg',2376,4244)
  assert.equal(proof.size,159)
  console.log('150 張半秒截圖、6 張逐格檢視表、2 張落款和 1 張總覽的格式與尺寸通過。')
  for(const [w,h] of [[1440,900],[390,844]]){
    for(const [id,marks] of [[8,[.5,1,1.5,2.5]],[7,[.5,1,2]]]){
      for(const t of marks)await jpeg('r4/act1-'+id+'-'+t+'-'+w+'.jpg',w,h)
    }
    for(const state of ['clean','drawer'])await jpeg('r4/'+state+'-'+w+'.jpg',w,h)
  }
  assert.equal(proof.size,177)
  console.log('第四輯桌機與手機 18 張工藝圖、墨跡、乾淨播放和抽屜截圖通過。')
}
