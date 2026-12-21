// 滑過時可預覽。按一下固定，按第二下、點外側或按離開鍵收回。
export function reviewDrawer(root,doc,hold){
  const trigger=root.querySelector('#info'), panel=root.querySelector('#details')
  let pinned=false
  function show(open,lock=false){
    pinned=open&&lock
    panel.hidden=!open
    hold(open)
    trigger.setAttribute('aria-expanded',String(open))
  }
  function dismiss(){
    if(panel.hidden)return false
    if(panel.contains(doc.activeElement))trigger.focus({preventScroll:true})
    show(false)
    return true
  }
  trigger.onclick=()=>show(!pinned,true)
  root.addEventListener('pointerenter',event=>{
    if(event.pointerType==='mouse'&&!pinned)show(true)
  })
  root.addEventListener('pointerleave',()=>{
    if(!pinned&&!panel.contains(doc.activeElement))show(false)
  })
  root.addEventListener('focusout',e=>{
    if(!root.contains(e.relatedTarget))show(false)
  })
  doc.addEventListener('pointerdown',e=>{
    if(!root.contains(e.target))show(false)
  })
  root.querySelector('#dismiss').onclick=dismiss
  return {dismiss}
}

export function stepKey(e){
  if(e.isComposing||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||
    e.target.matches('select,textarea,input:not([type=range]),[contenteditable]'))return null
  return e.key===','?'prev':e.key==='.'?'next':null
}

// 讓瀏覽器處理原生按鈕的觸控、定位鍵與確認鍵。離開鍵先關說明，再交回全螢幕。
export function reviewNavigation(doc,review,skip,restart,finished){
  const play=doc.querySelector('#play')
  doc.querySelector('#skip').onclick=()=>finished()?restart():skip()
  doc.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&review.dismiss()){e.preventDefault();return}
    if(play.disabled)return
    const step=stepKey(e)
    if(step){e.preventDefault();doc.querySelector('#'+step).click();return}
    if(e.key==='Escape'&&!doc.fullscreenElement)skip()
    if(e.code==='Space'&&e.target===doc.body){e.preventDefault();play.click()}
  })
}
