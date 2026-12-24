import { reviewDrawer, reviewNavigation } from './review.js'
import { clamp } from './model.js'
import { chapters, duration, closing, suspendedTime } from './story.js'
import { boundary, concepts, firstAct, reviewOptions, methods, shortlist, handoff } from './act1.js'
import { reviewStart, watchFrame } from './frame-visibility.js'
import { reference } from './reference.js'
import { renderer } from './renderer.js'
import { cinema } from './cinema.js'
import { signature } from './signature.js'
import { viewer } from './viewer.js'
import { sheetLayout } from './blueprint.js'

const $=s=>document.querySelector(s)
document.documentElement.classList.add('live')
$('#error p').textContent='正在準備立體戒指'
const all=s=>[...document.querySelectorAll(s)]
const canvas=$('canvas'), seek=$('#seek'), vector=$('#comparison'), play=$('#play')
const versions=all('[data-version]'), metals=all('[data-metal]')
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const movie=cinema(canvas,reduced)
const review=reviewDrawer($('.review'),document,movie.inspect)
const display=viewer(canvas,schedule,reduced)
// 放進網站首頁時收起研發用控制，只留略過與概念標示。
const inSite=new URLSearchParams(location.search).get('site')==='1'
if(inSite)document.documentElement.classList.add('in-site')
// 告訴首頁戒指已真正畫出，或已改用線稿。首頁據此撤下或放回靜態戒指。
// 首頁是品牌策展：收尾不給材質、視角、光源與縮放，戒指照品牌構圖緩慢自轉，訪客可以拖曳轉動。
// 每圈 52 秒；自轉時每秒畫 30 格就夠平順，也省電。
const spinTurn=52000, spinStep=1000/30
let spinning=inSite&&!reduced.matches, spinAngle=0, spinLast=null, spinFrom=null
if(inSite)canvas.setAttribute('aria-label','六爪單鑽戒，緩慢自轉展示。左右拖曳或按方向鍵可轉動戒指。')
function label(active){
  const text=active?'暫停':'播放'
  if(play.getAttribute('aria-label')===text)return
  play.setAttribute('aria-label',text)
  play.title=text
  $('#play path').setAttribute('d',active?'M6 4h4v16H6zM14 4h4v16h-4z':'M7 4L20 12 7 20Z')
}
function spin(now){
  // 訪客正在轉戒指時自轉讓開，放手兩秒半後再慢慢起轉。
  if(!spinning||reduced.matches||display.busy(now)){spinLast=spinFrom=null;return}
  if(spinLast===null){spinLast=spinFrom=now;return}
  // 開始轉時一秒半內慢慢加速，不突然起步。停頓過久的格不補轉。
  const ease=Math.min(1,(now-spinFrom)/1500)
  spinAngle+=Math.min(now-spinLast,100)*ease*Math.PI*2/spinTurn
  spinLast=now
}
function tell(ok){if(inSite)window.frameElement?.dispatchEvent(new Event(ok?'yy-ready':'yy-fail'))}
const options=reviewOptions(location.search)
const auto=options.autoplay&&!reduced.matches?reviewStart(()=>{
  if(!document.hidden&&!reduced.matches)seekTo(0,true)
}):null
const sign=signature()
const picker=$('#act1')
for(const id of shortlist)picker.add(new Option(id+'　'+concepts[id],id))
// 歷史連結仍可直接觀看，選單展開時只列本輪四項。
if(!shortlist.includes(options.choice)){
  const archive=new Option(concepts[options.choice],options.choice)
  archive.hidden=true
  picker.add(archive)
}
seek.max=duration
$('#clock').lastChild.nodeValue=' '+(duration/1000).toFixed(2)+' 秒'
all('.ticks i').forEach((tick,i)=>tick.style.left=chapters[i+1][0]/duration*100+'%')
picker.value=String(options.choice)
function syncChoice(){
  $('.origin-choice b').textContent=picker.value
  $('.origin-choice span').textContent=concepts[picker.value]
}
syncChoice()
picker.onchange=()=>{
  syncChoice()
  schedule()
}
let visible=false, initialized=false
let time=reduced.matches?duration:0, version=2, alloy=0, running=false
let pending=0, start=null, draw=null, generation=0, first=true
let quality=0, previous=null, intervals=[]
let lastStill=null, resume=false, announce=false, spinDrawn=null
// 藍圖案等候時，線稿戒指先站在圖紙上主戒指的圓心與大小，開播後線條直接接著畫，不換位置。
const wait=$('#error'),paper=[wait,...wait.children]
let parting=[]
function place(){
  const {clientWidth:w,clientHeight:h}=$('.stage')
  if(picker.value!=='8'||reduced.matches||!w||!h)return
  // 線稿的弧心在自己座標的 4.3 處，不在原點。
  const {cx,cy,r}=sheetLayout(w,h,inSite),k=1.1*r/54,[svg,p]=wait.children
  // 先獨立成一層，開播淡出時不必重排圖層、重畫旁邊的按鈕。
  wait.style.cssText='inset:0;will-change:opacity'
  svg.style.cssText=`position:absolute;margin:0;left:${cx-70*k}px;top:${cy-82.3*k}px;width:${140*k}px;stroke-width:${1.2/k}`
  p.style.cssText=`position:absolute;margin:0;left:${cx}px;top:${cy+1.27*r}px;transform:translateX(-50%);white-space:nowrap`
}
place()
// 第一格送到螢幕後才讓等候線稿淡出，中間不留空白。
function part(){
  canvas.style.opacity=''
  if(reduced.matches){wait.hidden=true;return}
  parting=[canvas.animate({opacity:[0,1]},240),wait.animate({opacity:[1,0]},{duration:300,fill:'forwards'})]
  parting[1].onfinish=()=>{wait.hidden=true;parting[1].cancel()}
}
function schedule(){
  if(draw&&visible&&!pending&&!document.hidden)pending=requestAnimationFrame(frame)
}
function select(group,i){
  group.forEach((button,j)=>button.setAttribute('aria-pressed',String(i===j)))
}
function playback(active){
  auto?.cancel()
  running=active&&!document.hidden
  if(running)review.dismiss()
  movie.play(running)
  start=previous=null
  intervals=[]
  label(running)
  schedule()
}
function seekTo(ms,active=false){
  display.reset()
  spinAngle=0
  spinLast=spinFrom=null
  time=clamp(ms,0,duration)
  playback(active)
}
function skip(){
  version=2
  select(versions,version)
  seekTo(duration)
}
function adapt(now){
  if(previous!==null && quality<2 && time<closing+300){
    intervals.push(now-previous)
    if(intervals.length===18){
      const sorted=intervals.sort((a,b)=>a-b)
      if(sorted[9]>32||sorted[15]>50)quality++
      intervals=[]
    }
  }
  previous=now
}
// 繪圖指令送出不代表顯示晶片已完成首格。只在載入時非阻塞地等候一次，
// 避免冷啟動時，首格尚在編譯就已扣掉金滴的下墜時間。
function firstPresentation(){
  const ticket=generation
  const gl=canvas.getContext('webgl2')
  const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0)
  gl.flush()
  function check(){
    if(ticket!==generation||gl.isContextLost())return
    if(fence&&gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED){
      requestAnimationFrame(check)
      return
    }
    if(fence)gl.deleteSync(fence)
    enable(true)
    $('#prev').disabled=time===0
    $('#next').disabled=time===duration
    performance.mark('ring-next-frame')
    part()
    tell(true)
    auto?.ready()
  }
  requestAnimationFrame(check)
}
// 著色器要到第一次使用才會回報連結錯誤，任何一格畫不出來都改用線稿。
function frame(now){
  try{paint(now)}catch(error){console.error(error);unavailable()}
}
function paint(now){
  pending=0
  if(!draw||!visible||document.hidden)return
  if(running){
    if(start===null)start=now-time
    else start+=suspendedTime(previous,now)
    time=clamp(now-start,0,duration)
    if(time===duration)playback(false)
    else {adapt(now);schedule()}
  }
  const atEnd=version===2&&time===duration
  const oldTime=Math.min(time,7200)
  const scene=version===2?firstAct(time,Number(picker.value)):{...reference(oldTime),original:true}
  $('.origin-choice').hidden=version!==2
  vector.hidden=version!==0
  canvas.style.visibility=version===0?'hidden':'visible'
  // 字標與工具都已定格後直接沿用畫布，避免交棒時多一次像素取整。
  const settled=version===2&&time>=duration-20
  let current=settled?display.sample(now):version===2?movie.sample(scene):scene
  const key=settled||(version===1&&oldTime===7200)
    ?JSON.stringify([version,current,alloy,quality,canvas.clientWidth,canvas.clientHeight,devicePixelRatio]):null
  if(version===0){
    $('#draft').setAttribute('hidden','')
    for(const animation of vector.getAnimations({subtree:true}))animation.currentTime=oldTime
  }
  const turning=inSite&&atEnd&&spinning&&!reduced.matches&&!display.busy(now)
  if(inSite&&atEnd){
    spin(now)
    current={...current,y:current.y+spinAngle}
  }
  // 自轉時限每秒三十格，其餘畫格直接略過。
  const early=turning&&spinDrawn!==null&&now-spinDrawn<spinStep
  if(version!==0&&!early&&(key===null||key!==lastStill||turning)){
    // 首格之前，在同一個畫格內先走過後面各幕。只有最後畫上的首格會送到螢幕。
    if(first&&version===2&&!reduced.matches){
      for(const ms of [1100,1500,2300,3600,4600,6500,7300,7600])draw(firstAct(ms,Number(picker.value)),alloy,quality)
    }
    draw(current,alloy,quality)
    spinDrawn=turning?now:null
  }
  lastStill=turning?null:key
  if(turning&&visible&&!document.hidden)schedule()
  if(announce){announce=false;tell(true)}
  sign(version===2?{...current,time:scene.time}:null)
  $('.lockup').style.opacity=version===0?0:scene.title
  $('.exhibit').classList.toggle('inspecting',atEnd&&current.zoom>1.04)
  $('.lockup').classList.toggle('study',version===1)
  // 首頁不出現材質、視角、光源與縮放，作品頁才給訪客研究細節。
  $('.viewer').hidden=inSite||!scene.tools
  $('.viewer').style.opacity=scene.tools||0
  $('.viewer').inert=!atEnd
  const reveal=duration-350
  const showLights=version===2&&time>=reveal
  $('.lighting').hidden=inSite||!showLights
  $('.lighting').inert=!atEnd
  $('.lighting').style.opacity=clamp((time-reveal)/300)
  $('#chapter').hidden=showLights
  $('#chapter').style.opacity=version===2?clamp((reveal-time)/300):1
  canvas.style.setProperty('--far',atEnd&&current.zoom>1.04?0:1)
  $('.exhibit').classList.toggle('interactive',atEnd)
  $('.exhibit').classList.toggle('finale',atEnd&&inSite)
  canvas.tabIndex=atEnd?0:-1
  if(inSite){
    $('#skip').hidden=atEnd
    $('#explore').hidden=!atEnd
    if(atEnd)label(spinning&&!reduced.matches)
  }
  $('#skip').firstChild.nodeValue=atEnd?'觀看開場':time===duration?'作品展示':'略過看作品'
  const [,act,name]=chapters.findLast(([mark])=>time>=mark)
  $('#act').textContent=version===2?act:version===0?'現行向量':'首輪立體'
  $('#name').textContent=version===2
    ? (time<boundary&&picker.value!=='5'?concepts[picker.value]:
        time>=boundary&&time<handoff?methods[picker.value]??name:name)
    : time>=7200?'收尾定格':'開場比較'
  seek.value=Math.round(time)
  seek.style.setProperty('--fill',time/duration*100+'%')
  const seconds=(time/1000).toFixed(2)
  seek.setAttribute('aria-valuetext',seconds+' 秒')
  $('#clock').firstChild.nodeValue=seconds+' '
  $('#prev').disabled=time===0
  $('#next').disabled=time===duration
  if(first){
    first=false
    performance.mark('ring-drawn')
    firstPresentation()
  }
}
metals.forEach((button,i)=>button.onclick=()=>{alloy=i;select(metals,i);schedule()})
versions.forEach((button,i)=>button.onclick=()=>{
  if(version===i)return
  version=i
  display.reset()
  select(versions,i)
  schedule()
})
seek.onpointerdown=()=>{if(running)playback(false)}
seek.oninput=()=>seekTo(Number(seek.value))
play.onclick=()=>{
  // 首頁收尾時，播放鍵只管戒指自轉的暫停與繼續，重播另有按鈕。
  if(inSite&&time===duration&&version===2){
    spinning=!(spinning&&!reduced.matches)
    if(spinning&&reduced.matches)spinning=false
    spinLast=spinFrom=null
    label(spinning)
    schedule()
    return
  }
  if(time===duration)seekTo(0,true)
  else playback(!running)
}
$('#replay').onclick=()=>seekTo(0,true)
reviewNavigation(document,review,skip,()=>seekTo(0,true),()=>version===2&&time===duration)
// 1 毫秒刻度可能將 1/60 秒四捨五入，跨格時消除這段量化誤差。
$('#prev').onclick=()=>seekTo((Math.ceil((time-.5)*.06)-1)/.06)
$('#next').onclick=()=>seekTo((Math.floor((time+.5)*.06)+1)/.06)
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){
    auto?.show(false)
    cancelAnimationFrame(pending)
    pending=0
    resume=inSite&&running
    if(running)playback(false)
  }else{
    activate()
    // 首頁訪客切回分頁時從原處接著看。研發頁仍停住，方便比對。
    if(resume&&draw&&time<duration&&!reduced.matches)playback(true)
    resume=false
  }
})
function suspend(){auto?.cancel();if(running)playback(false)}
document.addEventListener('freeze',suspend)
window.addEventListener('pagehide',suspend)
reduced.onchange=()=>{if(reduced.matches)skip()}
new ResizeObserver(schedule).observe($('.stage'))
function enable(ready){
  for(const element of all('button:not(#screen,#info,#dismiss),input,select'))element.disabled=!ready
}
function unavailable(){
  generation++
  draw=null
  playback(false)
  announce=false
  tell(false)
  canvas.hidden=true
  $('#draft').setAttribute('hidden','')
  vector.hidden=true
  $('.viewer').hidden=$('.lighting').hidden=true
  $('.lockup').style.opacity=0
  $('#chapter').hidden=false
  $('#chapter').style.opacity=1
  $('#act').textContent='六爪單鑽戒'
  $('#name').textContent='靜態示意'
  canvas.style.opacity=''
  for(const a of parting){a.onfinish=null;a.cancel()}
  for(const e of paper)e.style.cssText=''
  $('#error').classList.remove('busy')
  $('#error p').textContent='目前無法顯示立體戒指，改以線稿展示。'
  $('#error').hidden=false
  enable(false)
}
// 落款的細線與漸層文字也有自己的畫法，載入時先以看不見的濃度走過一遍，免得收尾才臨時編譯。
async function rehearseSignature(){
  const layers=[$('.lockup'),$('.engraving')]
  for(const layer of layers)layer.style.opacity=.01
  for(let ms=10040;ms<11400;ms+=110){
    sign(firstAct(ms,Number(picker.value)))
    await new Promise(requestAnimationFrame)
  }
  await new Promise(requestAnimationFrame)
  sign(null)
  layers[0].style.opacity=0
  layers[1].style.opacity=''
}
async function init(){
  const attempt=++generation
  try{
    // 空白畫布是純黑的，會蓋掉底色。先藏著，首格送到螢幕後由 part 淡入。
    if(first)canvas.style.opacity=.01
    const gl=canvas.getContext('webgl2',{alpha:false,antialias:true,powerPreference:'low-power'})
    if(!gl){unavailable();return}
    const practice=first&&!reduced.matches?rehearseSignature():null
    const ready=await renderer(gl,reduced.matches?5:Number(picker.value))
    if(attempt!==generation||!ready||gl.isContextLost())return
    if(!reduced.matches)await ready.settle()
    await practice
    if(attempt!==generation||gl.isContextLost())return
    lastStill=null
    draw=ready
    canvas.hidden=false
    // 環境恢復後，重新畫出一格才通知首頁。
    if(!first){wait.hidden=true;enable(true);announce=true}
    schedule()
  }catch(error){
    console.error(error)
    unavailable()
  }
}
enable(false)
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();unavailable()})
canvas.addEventListener('webglcontextrestored',init)
function activate(){
  if(!visible||document.hidden)return
  auto?.show(true)
  if(!initialized){
    initialized=true
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(visible&&!document.hidden)init()
      else initialized=false
    }))
  }else schedule()
}
watchFrame($('.stage'),shown=>{
  visible=shown
  if(shown){activate();return}
  auto?.show(false)
  cancelAnimationFrame(pending)
  pending=0
  start=previous=lastStill=null
  if(draw){
    // 釋放離屏框的大型顏色和深度緩衝區，保留時間、方案與模型。
    canvas.width=canvas.height=1
  }
})
