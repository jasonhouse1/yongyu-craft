import { clamp, phase } from './model.js'

// 只改觀看時的鏡頭。停格、拖曳時間與減少動態一律回到導演的固定位置。
export function viewpoint(pose,playing,reduced,x,y){
  if(reduced||!playing||(!x&&!y))return pose
  const gain=(1-phase(pose.time,7.38,8.63))*Math.min(1,1.55/pose.zoom)
  return {...pose,x:pose.x+.009*gain*y,y:pose.y+.013*gain*x,
    dx:pose.dx+.0036*gain*x,dy:pose.dy-.0036*gain*y}
}

export function controlsState(change,clock){
  let playing=false, focused=false, timer
  function reveal(delay=2500){
    clock.clearTimeout(timer)
    change(false)
    if(playing&&!focused)timer=clock.setTimeout(()=>change(true),delay)
  }
  return {
    play(value){playing=value;reveal(1000)},
    focus(value){focused=value;reveal()},
    wake(){reveal()}
  }
}

export function fullscreenControl(doc,button){
  const available=Boolean(doc.fullscreenEnabled&&doc.documentElement.requestFullscreen&&doc.exitFullscreen)
  button.hidden=!available
  function sync(){
    const active=Boolean(doc.fullscreenElement)
    button.setAttribute('aria-pressed',String(active))
    button.title=active?'離開全螢幕':'全螢幕觀看'
    button.setAttribute('aria-label',button.title)
  }
  if(available){
    sync()
    doc.addEventListener('fullscreenchange',sync)
    button.onclick=async()=>{
      try{
        if(doc.fullscreenElement)await doc.exitFullscreen()
        else await doc.documentElement.requestFullscreen()
      }catch{sync()}
    }
  }
  return available
}

export function cinema(canvas,reduced){
  const root=document.querySelector('.exhibit'), button=document.querySelector('#screen')
  const controls=controlsState(quiet=>root.classList.toggle('quiet',quiet),window)
  const available=fullscreenControl(document,button)
  let inspecting=false,keyboardFocus=false
  function hold(){controls.focus(inspecting||keyboardFocus)}
  const wake=()=>controls.wake()
  let targetX=0,targetY=0,x=0,y=0,touch,playing=false
  function clear(){x=y=targetX=targetY=0;touch=null}
  function move(e){
    wake()
    if(!playing||reduced.matches)return
    if(e.pointerType==='touch'){
      if(touch?.id!==e.pointerId)return
      targetX=clamp((e.clientX-touch.x)*2/innerWidth,-1,1)
      targetY=clamp((e.clientY-touch.y)*2/innerHeight,-1,1)
    }else{
      targetX=e.clientX*2/innerWidth-1
      targetY=e.clientY*2/innerHeight-1
    }
  }
  document.addEventListener('pointermove',move,{passive:true})
  document.addEventListener('pointerdown',e=>{
    wake()
    if(playing&&!reduced.matches&&e.target===canvas&&e.pointerType==='touch'){
      touch={id:e.pointerId,x:e.clientX,y:e.clientY}
    }
  },{passive:true})
  function release(){touch=null;targetX=targetY=0}
  document.addEventListener('pointerup',e=>{if(e.pointerType==='touch')release()})
  document.addEventListener('pointercancel',release)
  document.documentElement.addEventListener('pointerleave',release)
  document.addEventListener('keydown',e=>{
    wake()
    if(!available||e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.isComposing)return
    if(e.key.toLowerCase()==='f'&&!e.target.matches('select,textarea,[contenteditable]')){
      e.preventDefault()
      button.click()
    }
  })
  document.addEventListener('focusin',e=>{keyboardFocus=e.target.matches(':focus-visible');hold()})
  document.addEventListener('focusout',()=>{keyboardFocus=false;hold()})
  document.addEventListener('fullscreenchange',wake)
  return {
    inspect(open){inspecting=open;hold()},
    play(value){
      playing=value
      clear()
      controls.play(value)
    },
    sample(pose){
      x+=(targetX-x)*.082
      y+=(targetY-y)*.082
      return viewpoint(pose,playing,reduced.matches,x,y)
    }
  }
}
