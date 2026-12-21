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
