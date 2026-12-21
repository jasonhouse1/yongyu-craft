// 圖框、文字和運筆只負責排版。戒圈、主石和六爪線條都從原型網格投影。
import { phase } from './model.js'
import { projections } from './blueprint-geometry.js'

const group=(x,y,s,body)=>`<g transform="translate(${x} ${y}) scale(${s})" style="${s===1?'':'--pen:'+1/s}">${body}</g>`
const trace=(d,c='outline')=>`<path class="${c}" d="${d}" pathLength="1"/>`
const label=(x,y,t,size,anchor='middle',c='')=>
  `<text class="${c}" x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}">${t}</text>`
const lead=d=>trace(d,'measure')+trace(d,'pencil')
function stage(start,end,body){
  return `<g data-from="${start}" data-until="${end}">${body}</g>`
}
function front(r,fs,compact,d){
  const k=r/100,u=fs/k
  const rail=trace('M-128 0H-38M38 0H128M0 -179V-17M0 19V116','datum')+
    trace(d.construction,'datum')
  const width=trace(`M-${d.inner} 0H-36M36 0H${d.inner}M-${d.inner-3} -4l-3 4 3 4M${d.inner-3} -4l3 4 -3 4`,'measure')
  return group(0,0,k,
    stage(-.18,.53,rail+trace(d.face,'fine'))+
    stage(.15,.83,trace(d.head,'facet'))+
    stage(.31,.91,width+label(0,3,'戒圈內緣',u)+
      lead('M-43 -149Q-62 -147 -80 -130L-112 -130')+
      label(-111,-135,'六爪座',u,'start'))+
    stage(.53,1.03,lead('M68 66Q89 82 96 91L125 91')+
      label(124,85,'戒臂',u,'end')+
      (compact?'':label(0,128,'正　視',u*1.04))))
}
function plan(d){
  return trace('M-119 0H119M0 -67V67','datum')+trace(d.plan,'fine')+
    trace(d.guides,'measure')+trace(d.table,'facet')+d.pins.map(p=>trace(p,'claw')).join('')
}
function section(d){
  return trace('M-70 0H70M0 -45V64','datum')+
    group(0,-d.axisY,1,trace(d.section)+trace(d.hatching,'hatch'))
}

// 以實際視窗建立圖框。直式將副視圖排於下方，保留時間軸的空間。
export function sheetLayout(w,h){
  const compact=w/h<1.11
  const top=Math.max(56,h*.091)
  const foot=w<=760?(h<740?151:168):Math.max(137,h*.164)
  const height=Math.max(140,Math.min(h-top-foot,w*(compact?1.68:.56)))
  const width=Math.min(w*(compact?.919:.90),height*(compact?1.45:2.38))
  const left=(w-width)/2,y=top+(h-top-foot-height)*.5
  const r=compact?Math.min(width*.286,height*.182):height*.31
  return {w,h,width,height,left,y,r,compact,cx:compact?w/2:left+.438*width,cy:y+height*(compact?.349:.574)}
}
function title(w,h,fs){
  const line=trace(`M0 0H${w}M0 0V${h}M${w*.48} ${h*.25}V${h*.75}`,'fine')
  return line+label(w*.24,h*.62,'設計藍圖',fs*1.22,'middle','view-name')+
    label(w*.74,h*.62,'概念示意圖',fs,'middle','blue')
}
function sheet({width:w,height:h,left,y,r,compact},d){
  const fs=compact?Math.min(12,w/29,h/33):Math.min(16,h/39)
  const caption=(x,y,t)=>label(x,y,t,fs,'middle','view-name')
  const edge=trace(`M0 0H${w}V${h}H0Z`,'frame')
  const corners=[0,1,2,3].map(i=>{
    const a=i%2?w:0,b=i>1?h:0
    return trace(`M${a} ${b}h${i%2?-19:19}M${a} ${b}v${i>1?-19:19}`,'measure')
  }).join('')
  const tw=compact?w:Math.min(w*.306,fs*21),th=fs*(compact?3.25:3.88)
  const titleBlock=group(w-tw,h-th,1,title(tw,th,fs))
  const x=compact?w*.146:w*.138, z=compact?h*.764:h*.503
  const planX=compact?w*.454:w*.803,planY=compact?h*.749:h*.226
  const cutX=compact?w*.805:w*.80,cutY=compact?h*.752:h*.624
  const rs=compact?Math.min(h*.071,w*.106):h*.193
  const rp=compact?Math.min(h*.084,w*.142):Math.min(h*.194,w*.149)
  const rc=compact?Math.min(h*.079,w*.137):h*.203
  const side=group(x,z,1,group(0,0,rs/100,
    trace('M0 -184V124M-56 0H56','datum')+trace(d.profile,'facet'))+
    caption(0,rs*1.25+fs,'側視'))
  const top=group(planX,planY,1,group(0,0,rp/100,plan(d))+
    label(0,-rp*.65-fs*.33,'六爪定位',fs,'middle','blue')+caption(0,rp*.69+fs,'俯視'))
  const detail=group(cutX,cutY,1,group(0,0,rc/100,section(d))+
    label(0,-rc*.42-fs*.42,'主石',fs,'middle','blue')+
    caption(0,rc*.72+fs,'爪座剖面'))
  const notes=compact?
    label(0,h*.055,'正視',fs,'start')+label(w-fs*1.5,h*.055,'永裕工藝',fs,'end','blue'):
    label(w*.138,h*.104,'永 裕 工 藝',fs*1.32)+
    label(w*.138,h*.158,'鑲 座 研 究 稿',fs*.88,'middle','blue')
  const fields=stage(-.49,.68,edge+corners)+stage(.13,.9,side)+stage(.26,1.12,top)+
    stage(.49,1.26,detail)+stage(.13,.86,group(compact?fs*.65:0,0,1,notes))+stage(.57,1.36,titleBlock)
  return `<g class="sheet">${group(left,y,1,fields)}</g><g class="elevation">${front(r,fs,compact,d)}</g>`
}
export function drafting(svg,band,gem){
  let key,groups,face,page,drawing
  return (layout,t,scale=1,rot=null)=>{
    if(!layout||t>=1.61){
      if(!svg.hasAttribute('hidden'))svg.setAttribute('hidden','')
      return
    }
    const {w,h,cx,cy}=layout
    if(key!==w+'x'+h){
      key=w+'x'+h
      svg.setAttribute('viewBox','0 0 '+w+' '+h)
      drawing??=projections(band,gem)
      svg.innerHTML=sheet(layout,drawing)
      face=svg.querySelector('.elevation')
      page=svg.querySelector('.sheet')
      groups=[...svg.querySelectorAll('[data-from]')].map(el=>({
        el,start:+el.dataset.from,end:+el.dataset.until,labels:el.querySelectorAll('text')
      }))
    }
    if(svg.hasAttribute('hidden'))svg.removeAttribute('hidden')
    const seconds=t*2.25
    for(const g of groups){
      const k=phase(seconds,g.start,g.end)
      if(g.last===k)continue
      g.last=k
      g.el.style.strokeDasharray=k===1?'none':'1 1'
      g.el.style.strokeDashoffset=1-k
      g.el.style.opacity=phase(k,0,.12)
      for(const n of g.labels)n.style.opacity=phase(k,.5,.98)
    }
    const slide=phase(t,1.08,1.61)
    page.style.opacity=1-phase(t,1.12,1.58)
    page.setAttribute('transform',`translate(${w/2} ${h/2}) scale(${1+.48*slide}) translate(${-w/2} ${-h/2})`)
    face.style.opacity=1-phase(t,1.044,1.315)
    face.setAttribute('transform',`matrix(${-rot[0]*scale} ${rot[1]*scale} ${-rot[3]*scale} ${rot[4]*scale} ${cx} ${cy})`)
  }
}
