import { orient, transform, phase, clamp } from './model.js'
import { mobile } from './story.js'

// 落款從戒背邊緣起筆，使用和繪圖器相同的透視投影。觸控或拖曳到任意一格都可逆。
export function signature(){
  const svg=document.querySelector('.engraving')
  const paths=[...svg.children]
  const label=document.querySelector('.lockup')
  const glyph=label.querySelector('.monogram')
  let live=false
  return pose=>{
    const t=pose?.time
    if(!(t>7.55&&t<8.84)){
      if(live){
        svg.setAttribute('hidden','')
        label.classList.remove('signing')
        for(const k of ['--ink','--subline','--mark'])label.style.removeProperty(k)
      }
      live=false
      return
    }
    live=true
    const phone=mobile.matches, w=innerWidth, h=innerHeight
    const {x,y,z,zoom,focus,dx,dy,fit}=pose
    const u=phone?3.08:1.19
    const [a,b,c]=transform(orient(x,y,z),[1.081*Math.sin(u),1.081*Math.cos(u)-focus,-.058])
    const full=Math.min(w/2.72,h/3.04)
    const scale=(full+(phone?0:Math.min(0,w*.21-full))*clamp(-dx/.187))*zoom*fit/(1-c/8)
    const x0=w*(.5+dx)+a*scale, y0=h*(.5-dy+.06*clamp(1.5-zoom)*fit)-b*scale
    const box=glyph.getBoundingClientRect(), cx=box.left+box.width*.5, cy=box.top+box.height*.5
    const pen=phase(t,7.56,8.115),cut=phase(t,7.935,8.54)
    const unit=box.height
    svg.removeAttribute('hidden')
    for(const [index,path] of paths.entries()){
      const j=index?1:-1
      const tx=cx+(phone?j*unit*.52:-unit*.8),ty=cy+(phone?-.34:j*.08)*unit
      const pathData=phone
        ?`M${x0} ${y0} C${x0+j*w*.29} ${y0+h*.029} ${tx+j*w*.19} ${ty-h*.039} ${tx} ${ty}`
        :`M${x0} ${y0} C${x0+w*.062} ${y0-h*(.112-j*.029)} ${tx-w*.093} ${ty+j*h*.021} ${tx} ${ty}`
      path.setAttribute('d',pathData)
      path.setAttribute('pathLength','1')
      path.style.strokeDasharray='0 '+cut+' '+Math.max(.00001,pen-cut)+' 2'
      path.style.opacity=(index?.48:.88)*phase(t,7.56,7.86)*(1-phase(t,8.23,8.54))
    }
    label.classList.add('signing')
    label.style.setProperty('--ink',(phase(t,7.955,8.61)*145-24)+'%')
    label.style.setProperty('--mark',phase(t,7.806,8.11))
    label.style.setProperty('--subline',phase(t,8.32,8.74))
  }
}