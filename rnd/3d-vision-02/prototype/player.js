import { reviewDrawer, stepKey } from './review.js'
import { clamp } from './model.js'
import { chapters, duration, closing, suspendedTime } from './story.js'
import { boundary, concepts, firstAct, reviewOptions, methods, shortlist, handoff } from './act1.js'
import { reviewStart, watchFrame } from './frame-visibility.js'
import { reference } from './reference.js'
import { renderer } from './renderer.js'
import { cinema } from './cinema.js'
import { signature } from './signature.js'
import { viewer } from './viewer.js'

const $=s=>document.querySelector(s)
const all=s=>[...document.querySelectorAll(s)]
const canvas=$('canvas'), seek=$('#seek'), vector=$('#comparison'), play=$('#play')
const versions=all('[data-version]'), metals=all('[data-metal]')
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const movie=cinema(canvas,reduced)
const review=reviewDrawer($('.review'),document,movie.inspect)
const display=viewer(canvas,schedule,reduced)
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
let lastStill=null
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
  const text=running?'暫停':'播放'
  play.setAttribute('aria-label',text)
  play.title=text
  $('#play path').setAttribute('d',running?'M6 4h4v16H6zM14 4h4v16h-4z':'M7 4L20 12 7 20Z')
  schedule()
}
function seekTo(ms,active=false){
  display.reset()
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
    auto?.ready()
  }
  requestAnimationFrame(check)
}
function frame(now){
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
  const current=settled?display.sample(now):version===2?movie.sample(scene):scene
  const key=settled||(version===1&&oldTime===7200)
    ?JSON.stringify([version,current,alloy,quality,canvas.clientWidth,canvas.clientHeight,devicePixelRatio]):null
  if(version===0){
    $('#draft').setAttribute('hidden','')
    for(const animation of vector.getAnimations({subtree:true}))animation.currentTime=oldTime
  }else if(key===null||key!==lastStill){
    draw(current,alloy,quality)
  }
  lastStill=key
  sign(version===2?{...current,time:scene.time}:null)
  $('.lockup').style.opacity=version===0?0:scene.title
  $('.exhibit').classList.toggle('inspecting',atEnd&&current.zoom>1.04)
  $('.lockup').classList.toggle('study',version===1)
  $('.viewer').hidden=!scene.tools
  $('.viewer').style.opacity=scene.tools||0
  $('.viewer').inert=!atEnd
  const reveal=duration-350
  const showLights=version===2&&time>=reveal
  $('.lighting').hidden=!showLights
  $('.lighting').inert=!atEnd
  $('.lighting').style.opacity=clamp((time-reveal)/300)
  $('#chapter').hidden=showLights
  $('#chapter').style.opacity=version===2?clamp((reveal-time)/300):1
  canvas.style.setProperty('--far',atEnd&&current.zoom>1.04?0:1)
  $('.exhibit').classList.toggle('interactive',atEnd)
  canvas.tabIndex=atEnd?0:-1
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
  if(time===duration)seekTo(0,true)
  else playback(!running)
}
$('#replay').onclick=()=>seekTo(0,true)
$('#skip').onclick=()=>version===2&&time===duration?seekTo(0,true):skip()
// 1 毫秒刻度可能將 1/60 秒四捨五入，跨格時消除這段量化誤差。
$('#prev').onclick=()=>seekTo((Math.ceil((time-.5)*.06)-1)/.06)
$('#next').onclick=()=>seekTo((Math.floor((time+.5)*.06)+1)/.06)
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&review.dismiss()){e.preventDefault();return}
  if(!draw||play.disabled)return
  const step=stepKey(e)
  if(step){e.preventDefault();$('#'+step).click();return}
  if(e.key==='Escape'&&!document.fullscreenElement)skip()
  if(e.code==='Space'&&e.target===document.body){e.preventDefault();play.click()}
})
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){
    auto?.show(false)
    cancelAnimationFrame(pending)
    pending=0
    if(running)playback(false)
  }else activate()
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
  canvas.hidden=true
  $('#draft').setAttribute('hidden','')
  vector.hidden=true
  $('.viewer').hidden=$('.lighting').hidden=true
  $('.lockup').style.opacity=0
  $('#chapter').hidden=false
  $('#chapter').style.opacity=1
  $('#act').textContent='六爪單鑽戒'
  $('#name').textContent='靜態示意'
  $('#error').classList.remove('busy')
  $('#error p').textContent='目前無法顯示立體戒指，改以線稿展示。'
  $('#error').hidden=false
  enable(false)
}
async function init(){
  const attempt=++generation
  try{
    const gl=canvas.getContext('webgl2',{alpha:false,antialias:true,powerPreference:'low-power'})
    if(!gl){unavailable();return}
    const ready=await renderer(gl,reduced.matches?5:Number(picker.value))
    if(attempt!==generation||!ready||gl.isContextLost())return
    lastStill=null
    draw=ready
    canvas.hidden=false
    $('#error').hidden=true
    if(!first)enable(true)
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
