// 工藝圖按模型比例繪製，以主石腰圍直徑 D 為相對單位。圖紙不代表販售規格。
import { phase, tau } from './model.js'

const round=x=>Math.round(x*100)/100
const point=(r,a)=>round(r*Math.sin(a))+' '+round(-r*Math.cos(a))
const repeat=(n,fn)=>Array.from({length:n},(_,i)=>fn(i,i*tau/n)).join('')
const group=(x,y,s,body)=>`<g transform="translate(${x} ${y}) scale(${s})" style="${s===1?'':'--pen:'+1/s}">${body}</g>`
const trace=(d,c='outline')=>`<path class="${c}" d="${d}" pathLength="1"/>`
const circle=(r,c='outline')=>trace(`M0 -${r}a${r} ${r} 0 1 1 0 ${2*r}a${r} ${r} 0 1 1 0 -${2*r}`,c)
const label=(x,y,t,size,anchor='middle',c='')=>
  `<text class="${c}" x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}">${t}</text>`
const ruling=(a,b,y,h)=>trace(`M${a} ${y+h}v${-h}m-4 0H${b+4}m-4 ${h}v${-h}M${a-3} ${y+4}l6 -8M${b-3} ${y+4}l6 -8`,'measure')
const lead=d=>trace(d,'measure')+trace(d,'pencil')
const both=body=>body+'<g transform="scale(-1 1)">'+body+'</g>'
const cross=(x,y)=>trace(`M-${x} 0H${x}M0 -${y}V${y}`,'datum')
function stage(start,end,body){
  return `<g data-from="${start}" data-until="${end}">${body}</g>`
}

// 所有視圖共用主石剖面。腰圍半徑 50，冠高 15，亭深 42.9，桌面寬 56.5。
function stone(){
  return trace('M-50 -1.1L-28.25 -16.1H28.25L50 -1.1V1.1L0 44 -50 1.1Z')+
    trace('M-50 -1.1H50M-50 1.1H50M-28 -16L-19 -1 -7 32 0 44 7 32 19 -1 28 -16M-39 -1L-28 -16 0 -1 28 -16 39 -1M-39 1L0 44 39 1M0 1V44','facet')+
    trace('M-50 -1L-40 -10 -19 -1 0 -16 19 -1 40 -10 50 -1M-19 1L0 44 19 1','fine')
}
function basket(){
  return both(trace('M5 47C23 45 45 20 46 -3Q45 -10 41 -9Q38 -8 39 -4C42 7 24 35 3 40Z')+
    trace('M0 11H42Q45 14 41 16H0M20 39Q35 24 42 4','fine')+
    trace('M9 40l-3 5M16 36l-4 7M23 31l-4 8M29 24l-4 10M35 15l-4 11M39 6l-3 11','hatch'))
}
function front(r,fs,compact){
  const k=r/100,u=fs/k
  const head=group(0,-152.7,1,stone()+basket())+
    both(trace('M45 -80Q57 -124 36 -136M72 -63C60 -88 64 -115 39 -140M67 -65Q55 -106 51 -119','fine'))
  const ticks=trace(repeat(72,(i,a)=>'M'+point(86,a)+'L'+point(i%6===0?80:84,a)),'hatch')
  const rail=trace('M-134 0H-49M49 0H134M0 -180V-12M0 46V119','datum')+circle(100,'datum')
  return group(0,0,k,
    stage(-.18,.41,rail+circle(88,'fine')+circle(112,'fine'))+
    stage(.11,.68,circle(86,'measure')+ticks)+stage(.2,.81,head)+
    stage(.29,.87,ruling(-88,88,17,-11)+
      label(0,11,'戒圍  5.86 D',u)+label(0,34,'內徑  1.86 D',u*.91,'middle','blue')+
      lead('M-44 -149Q-62 -147 -80 -130L-112 -130')+
      label(-111,-135,'六爪座',u,'start')+
      trace('M-125 -4l8 4 -8 4M125 -4l-8 4 8 4','measure')+
      label(-131,5,'A',u,'end')+label(131,5,'A',u,'start'))+
    stage(.53,1.03,lead('M68 66Q89 82 96 91L125 91')+
      label(124,85,'戒臂',u,'end')+
      (compact?'':label(0,128,'正　視',u*1.04))))
}
function profile(){
  return trace('M-13 109Q-15 3 -10 -63Q-8 -96 -6 -110H6Q8 -96 10 -63Q15 3 13 109Z')+
    both(trace('M10 108Q12 -50 3 -108M5 108L3 -97','fine'))+
    trace('M-13 93H13M-12 -15H12M0 -190V124M-60 0H60','datum')+
    group(0,-153,1,stone()+basket()+trace('M-6 40Q-17 24 -21 -7Q-20 -10 -16 -7Q-11 16 0 32Q11 16 16 -7Q20 -10 21 -7Q17 24 6 40'))+
    ruling(-13,13,127,-15)+lead('M13 127Q30 129 43 115L63 115')
}
function plan(){
  const girdle=repeat(8,(i,a)=>{
    const b=a+tau/8,m=a+tau/16
    return 'M'+point(28.25,a)+'L'+point(40.15,m)+'L'+point(28.25,b)+
      'M'+point(50,a)+'L'+point(40.15,m)+'L'+point(50,b)+'M'+point(40.15,m)+'L'+point(50,m)
  })
  const prongs=repeat(6,(i,a)=>`<g transform="rotate(${30+i*60})">`+
    trace('M-3 -45Q0 -39 3 -45L3.6 -50Q0 -57 -3.6 -50Z','claw')+
    trace('M-2 -49L1 -51M-1 -45L3 -48','fine')+'</g>')
  return both(trace('M48 -8Q72 -8 105 -13V13Q72 8 48 8M54 -7V7M98 -12V12')+
    trace('M51 -4L104 -9M53 4L104 9','fine'))+cross(119,66)+
    circle(50)+circle(48,'fine')+trace('M'+repeat(8,(i,a)=>point(28.25,a)+' ')+'Z')+
    trace(girdle,'facet')+prongs+trace('M0 0L-32 -55M0 0L32 -55M-30 -52A60 60 0 0 1 30 -52','measure')
}
function section(){
  return cross(70,59)+stone()+basket()+trace('M-12 46H12L16 56H-16Z')+
    trace('M-13 53L-7 46M-8 56L2 46M0 56L10 46M8 56L14 50','hatch')+
    ruling(-50,50,-34,29)+lead('M30 -16H67M52 -1H67M62 -26V11M59 -13L65 -19M59 2L65 -4')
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
function scale(r,x,y,fs){
  const length=r*.998
  const line=trace(`M0 0H${length}M0 5H${length}`,'measure')
  const blocks=repeat(10,i=>{
    const s=length/10
    return trace('M'+s*i+' 0h'+s+'v5h-'+s+'Z',i%2?'measure':'solid')
  })
  return group(x,y,1,line+blocks+label(0,-6,'0',fs,'start')+label(length/2,-6,'½',fs)+label(length,-6,'D',fs,'end'))
}
function title(w,h,fs){
  const line=trace(`M0 0H${w}M0 ${h*.5}H${w}M0 0V${h}M${.57*w} 0V${h}`,'fine')
  const row=(x,y,key,value)=>label(x+fs*.73,y,key,fs*.95,'start','blue')+
    label(x+fs*3.45,y,value,fs,'start')
  return line+row(0,h*.345,'品名','六爪單鑽戒')+row(0,h*.846,'圖號','YY – 08')+
    row(w*.57,h*.345,'材質','PT950')+row(w*.57,h*.846,'比例','1 : 1')
}
function sheet({width:w,height:h,left,y,r,cx,cy,compact}){
  const fs=compact?Math.min(12,w/29,h/33):Math.min(16,h/39)
  const caption=(x,y,t)=>label(x,y,t,fs,'middle','view-name')
  const edge=trace(`M0 0H${w}V${h}H0Z`,'frame')
  const corners=repeat(4,i=>{
    const a=i%2?w:0,b=i>1?h:0
    return trace(`M${a} ${b}h${i%2?-19:19}M${a} ${b}v${i>1?-19:19}`,'measure')
  })
  const tw=compact?w:Math.min(w*.326,fs*25),th=compact?fs*4.1:fs*5.4
  const titleBlock=group(w-tw,h-th,1,title(tw,th,fs))
  const x=compact?w*.146:w*.138, z=compact?h*.729:h*.482
  const planX=compact?w*.454:w*.803,planY=compact?h*.712:h*.213
  const cutX=compact?w*.805:w*.80,cutY=compact?h*.715:h*.617
  const rs=compact?Math.min(h*.065,w*.106):h*.181
  const rp=compact?Math.min(h*.084,w*.142):Math.min(h*.194,w*.149)
  const rc=compact?Math.min(h*.071,w*.117):h*.166
  const side=group(x,z,1,group(0,0,rs/100,profile())+
    label(rs*.38,rs*1.06,'W',fs)+caption(0,rs*1.4+fs,'側視')+
    (compact?'':label(0,rs*1.4+fs*2.68,'戒臂寬  W ≈ 0.27 D',fs*.93,'middle','blue')))
  const top=group(planX,planY,1,group(0,0,rp/100,plan())+
    label(0,-rp*.63-fs*.31,'6 × 60°',fs)+caption(0,rp*.64+fs,'俯視'))
  const detail=group(cutX,cutY,1,group(0,0,rc/100,section())+
    label(0,-rc*.36-fs*.47,compact?'主石 Ø D':'主石直徑  Ø D',fs)+
    label(rc*.68,-rc*.019,'H',fs,'start')+
    caption(0,rc*.63+fs,compact?'六爪剖面':'A — A　六爪剖面')+
    (compact?'':label(0,rc*.63+fs*2.57,'冠高  H = 0.15 D',fs*.9,'middle','blue')))
  const notes=compact?
    label(0,h*.055,'正視',fs,'start')+group(w-r*1.18,fs*1.7,1,scale(r,0,0,fs))+
    label(w*.5,h-th-fs*.61,'戒臂寬  W ≈ 0.27 D　　 冠高  H = 0.15 D',fs*.9):
    group(w*.138-r*.5,h*.912,1,scale(r,0,0,fs))+
    label(w*.138,h*.912+fs*2.01,'以主石直徑為基準',fs*.88,'middle','blue')+
    label(w*.138,h*.096,'永 裕 工 藝',fs*1.32)+
    label(w*.138,h*.149,'鑲 座 研 究 稿',fs*.88,'middle','blue')
  const fields=stage(-.49,.68,edge+corners)+stage(.13,.9,side)+stage(.26,1.12,top)+
    stage(.49,1.26,detail)+stage(.13,.86,group(compact?fs*.65:0,0,1,notes))+stage(.57,1.36,titleBlock)
  return `<g class="sheet">${group(left,y,1,fields)}</g><g class="elevation">${front(r,fs,compact)}</g>`
}
export function drafting(svg){
  let key,groups,face,page
  return (layout,t,scale=1,rot=null)=>{
    if(!layout||t>=1.61){
      if(!svg.hasAttribute('hidden'))svg.setAttribute('hidden','')
      return
    }
    const {w,h,cx,cy}=layout
    if(key!==w+'x'+h){
      key=w+'x'+h
      svg.setAttribute('viewBox','0 0 '+w+' '+h)
      svg.innerHTML=sheet(layout)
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
