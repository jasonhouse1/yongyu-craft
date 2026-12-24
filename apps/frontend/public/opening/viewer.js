import { clamp, mix, phase, tau } from './model.js'
import { exhibit, mobile } from './story.js'

export function viewer(canvas,update,reduced){
  const $=s=>document.querySelector(s)
  const angles=[...document.querySelectorAll('[data-angle]')]
  const points=new Map()
  const lamp=$('#light')
  let pose=exhibit(), angle=0, tween=null
  function select(i){
    angles.forEach((button,j)=>button.setAttribute('aria-pressed',String(i===j)))
  }
  function reset(){
    $('#scale').value='100%'
    $('#in').disabled=$('#out').disabled=false
    points.clear()
    lamp.value=0
    lamp.style.setProperty('--fill','50%')
    tween=null
    angle=0
    pose=exhibit()
    select(angle)
  }
  function preset(i){
    angle=i
    const from={...pose},to=exhibit(i)
    for(const key of ['x','y'])from[key]-=Math.round((from[key]-to[key])/tau)*tau
    tween={from,to,start:performance.now()}
    select(i)
    update()
  }
  function sample(now){
    const {dx,dy,fit}=exhibit()
    if(tween){
      const p=reduced.matches?1:phase(now,tween.start,tween.start+620)
      for(const key in pose)pose[key]=mix(tween.from[key],tween.to[key],p)
      if(p===1)tween=null
      else update()
    }
    $('#scale').value=Math.round(pose.zoom*100)+'%'
    $('#out').disabled=pose.zoom<=.62
    $('#in').disabled=pose.zoom>=3.3
    const inspect=phase(pose.zoom,1,1.38)
    const targetY=mobile.matches?mix(dy,.105,inspect):dy
    return {...pose,dx,dy:targetY,fit,lamp:Number(lamp.value)*Math.PI/180}
  }
  function zoom(scale){
    tween=null
    pose.zoom=clamp(pose.zoom*scale,.62,3.3)
    const target=angle?exhibit(angle):{zoom:2.35,focus:1.45}
    pose.focus=mix(exhibit().focus,target.focus,phase(pose.zoom,1,target.zoom))
    update()
  }
  function rotate(dx,dy){
    tween=null
    pose.y+=dx
    pose.x+=dy
    select(-1)
    update()
  }
  angles.forEach((button,i)=>button.onclick=()=>preset(i))
  $('#reset').onclick=()=>{reset();update()}
  $('#out').onclick=()=>zoom(1/1.18)
  $('#in').onclick=()=>zoom(1.18)
  lamp.oninput=()=>{
    lamp.style.setProperty('--fill',(Number(lamp.value)+90)/1.8+'%')
    update()
  }
  canvas.addEventListener('wheel',e=>{
    // 放進首頁時滾輪留給頁面捲動，縮放改用按鈕。
    if(canvas.tabIndex<0||e.ctrlKey||document.documentElement.classList.contains('in-site'))return
    e.preventDefault()
    zoom(Math.exp(-clamp(e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?300:1),-240,240)*.0015))
  },{passive:false})
  canvas.onpointerdown=e=>{
    if(canvas.tabIndex<0||e.button!==0||points.size>=2)return
    canvas.setPointerCapture(e.pointerId)
    points.set(e.pointerId,[e.clientX,e.clientY])
  }
  function distance(){
    const [a,b]=points.values()
    return Math.max(1,Math.hypot(a[0]-b[0],a[1]-b[1]))
  }
  canvas.onpointermove=e=>{
    const prev=points.get(e.pointerId)
    if(!prev||canvas.tabIndex<0)return
    const pinch=points.size===2?distance():0
    points.set(e.pointerId,[e.clientX,e.clientY])
    if(pinch)zoom(distance()/pinch)
    else{
      const speed=4.2/Math.max(280,Math.min(canvas.clientWidth,canvas.clientHeight))
      rotate((e.clientX-prev[0])*speed,(e.clientY-prev[1])*speed)
    }
  }
  for(const name of ['pointerup','pointercancel','lostpointercapture']){
    canvas.addEventListener(name,e=>points.delete(e.pointerId))
  }
  canvas.onkeydown=e=>{
    if(canvas.tabIndex<0)return
    const actions={
      ArrowLeft:()=>rotate(-.14,0),ArrowRight:()=>rotate(.14,0),
      ArrowUp:()=>rotate(0,-.14),ArrowDown:()=>rotate(0,.14),
      '+':()=>zoom(1.15),'=':()=>zoom(1.15),'-':()=>zoom(1/1.15),Home:()=>{reset();update()}
    }
    if(Object.hasOwn(actions,e.key)){e.preventDefault();actions[e.key]()}
  }
  return {sample,reset}
}
