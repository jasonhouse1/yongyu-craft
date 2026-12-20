import { mix, phase, tau } from './model.js'
import { mobile, opening } from './story.js'

export const concepts = ['一滴熔金','金絲拉線','星芒點金','熔爐微光','原版光團']
export const boundary = 1500
export const seatStart = 2520
export const handoff = 3200

export function reviewOptions(search){
  const params=new URLSearchParams(search)
  const id=params.get('act1')
  return {choice:/^[1-5]$/.test(id)?Number(id):1, autoplay:params.get('autoplay')==='1'}
}

// 成環後繼續鍛造同一個中空截面。先對準戒肩、再長六爪，第三幕完全沿用原曲線。
export function firstAct(ms,choice){
  const base=opening(ms)
  if(choice===5||ms>=handoff)return base
  const t=ms/1000, phone=mobile.matches
  const p=(a,b)=>phase(t,a,b)
  const shape=p(1.79,2.50), studio=p(2.04,2.50), camera=p(1.90,2.95)
  const strike=p(1.03,1.60), turn=p(1.02,2.35)
  const hand=phone?1.03:1
  const settle=p(.68,1.12)
  const pull=p(-.05,1.05)
  const tip=p(.05,1.05)
  const wide=p(-.085,.956)
  let lens
  switch(choice){
    case 1:
      lens={x:1.31-.62*settle,y:0,z:0,zoom:(phone?1.55:1.48)-.19*settle,
        dy:(phone?-.145:-.19)*(1-settle),focus:0,lamp:-.71+.93*p(-.08,.88)}
      break
    case 2:
      lens={x:.69-.16*pull,y:phone?-.45:-.21,z:(phone?1.12:.77)-.9*pull,
        zoom:(phone?1.50:1.91)-(phone?.25:.56)*pull,dy:0,focus:.69*(1-p(-.06,phone?.44:.67)),lamp:-.92+1.28*pull}
      break
    case 3:
      lens={x:.23+.26*tip,y:phone?-.29:.17,z:(phone?-.57:.18)+.18*tip,
        zoom:1.46-.1*tip,dy:0,focus:.82*(1-p(.12,.71)),lamp:.86-.93*tip}
      break
    case 4:
      lens={x:-.46+.93*wide,y:phone?-.22:.12,z:(phone?1.05:.44)-.62*wide,
        zoom:1.23*Math.pow(phone?11.8:14.8,1-wide)*(1-(phone?.108:.054)*p(.43,.79)),dy:0,focus:.82*(1-p(.235,.865)),lamp:-.7+1.66*wide}
      break
    default: return base
  }
  // 先從背面取景，讓環口持續可見，避免轉向鑲座的途中側立成一條線。
  // 金滴舉起、金絲翻腕、筆鋒向前、爐口向下，分別保留原先動勢。
  const [pitch,yaw,roll,zoom,light]=[
    [.86,.35,-.58,1.10,.86],
    [.18,-.98,.33,1.17,-.92],
    [-.48,.47,-.88,1.14,1.17],
    [.96,-.46,.38,1.09,-.64]
  ][choice-1]
  const rotate=choice===2?turn:mix(strike,turn,.57)
  lens.x=mix(lens.x,pitch,rotate)
  lens.y=Math.PI+mix(lens.y,yaw,rotate)
  lens.z=mix(lens.z,roll,turn)
  lens.zoom=mix(lens.zoom,zoom*(phone?.95:1),strike)
  lens.lamp=mix(lens.lamp,light,turn)
  const result={...base,gravity:0,heat:0,form:1}
  if(camera<1)for(const [key,value] of Object.entries(lens))result[key]=mix(value,base[key],camera)
  if(ms>=seatStart)return {...result,worked:true}
  result.intro={
    choice,shape,studio,strike,background:p(1.12,2.32),
    fall:p(-.07,.52), impact:p(.515,.685), spread:p(.54,1.04),
    mirror:choice===1?.34*(1-p(.65,.955)):0,
    sweep:tau*(choice===2?.057+.943*pull:.014+.986*tip),
    gauge:hand*(choice===2?.011+.012*pull+.053*p(.90,1.16):.002+.039*tip+.052*p(.81,1.18)),
    star:choice===3?(.52+.48*p(0,.18))*(1-p(.18,.56)):0
  }
  return result
}
