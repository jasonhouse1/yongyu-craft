// 以畫布外框為觀測目標。根視窗也會裁切內嵌頁面，離屏的框不建立繪圖環境。
export function watchFrame(stage,change){
  if(window.top===window){
    change(true)
    return
  }
  let inView=false, last
  const frame=window.frameElement
  function sync(){
    const shown=inView&&(!frame||!frame.checkVisibility||
      frame.checkVisibility({visibilityProperty:true,opacityProperty:true}))
    if(shown!==last){last=shown;change(shown)}
  }
  const clip=new IntersectionObserver(entries=>{
    const entry=entries[entries.length-1]
    inView=entry.isIntersecting&&entry.intersectionRect.width>0&&entry.intersectionRect.height>0
    sync()
  })
  clip.observe(stage)
  if(frame){
    // visibility 與 opacity 不會改變交集面積，另外觀察同來源審核台外框及其祖先。
    const styles=new MutationObserver(sync)
    for(let node=frame;node;node=node.parentElement){
      styles.observe(node,{attributes:true,attributeFilter:['class','style','hidden']})
    }
    frame.addEventListener('transitionend',sync)
    frame.ownerDocument.defaultView.addEventListener('resize',sync)
    window.addEventListener('pagehide',event=>{
      if(event.persisted)return
      styles.disconnect()
      clip.disconnect()
      frame.removeEventListener('transitionend',sync)
      frame.ownerDocument.defaultView.removeEventListener('resize',sync)
    })
  }
}

// 同一審核台、同一路徑的自動播放框，只在第一次出圖時等齊。
// 未入鏡的框不參與；獨立開啟、跨來源或逾時都可自行播放。
export function reviewStart(begin){
  const host=window.frameElement?.ownerDocument
  const query='yy-origin-pending:'+location.pathname
  const check='yy-origin-ready:'+location.pathname
  const block=event=>event.preventDefault()
  let shown=false, warm=false, done=false, timer
  function detach(){
    clearTimeout(timer)
    timer=undefined
    host?.removeEventListener(query,block)
    host?.removeEventListener(check,tryPlay)
  }
  function cancel(){
    if(done)return
    done=true
    detach()
    if(shown&&!warm)host?.dispatchEvent(new Event(check))
  }
  function launch(){
    if(done||!shown||!warm)return
    cancel()
    begin()
  }
  function tryPlay(){
    if(!host||host.dispatchEvent(new Event(query,{cancelable:true})))launch()
    else timer??=setTimeout(launch,3000)
  }
  function sync(){
    if(done)return
    detach()
    if(shown){
      if(warm)host?.addEventListener(check,tryPlay)
      else host?.addEventListener(query,block)
    }
    if(host)host.dispatchEvent(new Event(check))
    else tryPlay()
  }
  return {
    show(value){if(shown!==value){shown=value;sync()}},
    ready(){warm=true;sync()},
    cancel
  }
}
