import { mix, phase, tau } from './model.js'
import { mobile, opening, storyTime, delay, handoff } from './story.js'

// 編號是審核台的固定網址，不依選單順序重新編號。
export const concepts = Object.freeze({
  1:'一滴熔金', 3:'星芒點金', 4:'熔爐微光', 5:'原版光團',
  6:'金工鍛打', 7:'墨金暈染', 8:'設計藍圖', 9:'星塵凝聚'
})
export const boundary = 1500+delay
export { handoff }
export const shortlist=Object.freeze([8,7,1,5])
export const methods=Object.freeze({1:'凝金成鏡',7:'筆鋒起爪',8:'依圖合榫'})
// 戒肩舊動畫在原時間 2.52 秒啟動。求反函數，不以毫秒近似切換。
function assemblyStart(){
  let lo=boundary,hi=handoff
  for(let i=0;i<48;i++){
    const mid=(lo+hi)/2
    if(storyTime(mid)<2520)lo=mid
    else hi=mid
  }
  return hi
}
export const seatStart=assemblyStart()

export function reviewOptions(search){
  const params=new URLSearchParams(search)
  const id=params.get('act1')
  return {choice:Object.hasOwn(concepts,id)?Number(id):8, autoplay:params.get('autoplay')==='1'}
}

// 每一鎚的接觸點同時驅動鎚面、金條和火星，金條在鎚面離開後保留變形。
export const blows=[.18,.46,.755]
function forging(t){
  let bend=0, press=0, age=-1
  for(const [i,hit] of blows.entries()){
    const dt=t-hit
    press+=phase(dt,-.162,0)*(1-phase(dt,.018,.122))
    bend+=[.216,.337,.447][i]*phase(dt,-.012,.163)
    if(dt>=0)age=dt
  }
  return {bend,press,age,raise:phase(t,.782,.929)}
}

// 鍛造初段的俯角、側轉、翻腕、鏡位與燈箱。
const poses={
  1:[.86,.35,-.58,1.10,.86],
  3:[-.48,.47,-.88,1.14,1.17],
  4:[.96,-.46,.38,1.09,-.64],
  6:[.39,-.74,.24,1.14,-.91],
  7:[-.20,.54,.64,1.12,-.57],
  8:[.70,-.42,-.62,1.11,.42],
  9:[.47,.43,.82,1.12,1.15]
}

// 以播放毫秒直接求值，粒子、墨暈和倒影均可逆。第三幕起沿用原曲線。
export function firstAct(ms,choice){
  const clock=storyTime(ms)
  const base=opening(clock)
  if(choice===5||ms>=handoff)return base
  const t=clock/1000, phone=mobile.matches
  const p=(a,b)=>phase(t,a,b)
  const shape=p(1.79,2.50), studio=p(2.04,2.50), camera=p(1.90,2.95)
  const strike=p(choice>=6?1.13:1.03,1.60), turn=p(1.02,2.35)
  const tip=p(.05,1.05), wide=p(-.085,.956), settle=p(.685,1.11)
  const raise=p(.86,1.29)
  const hits=choice===6?forging(t):null
  let lens
  switch(choice){
    case 1:
      lens={x:1.32-.63*settle,y:0,z:0,zoom:(phone?1.69:1.60)-.13*p(.51,.77)-.21*settle,
        dy:(phone?-.07:-.225+.109*p(.14,.55))*(1-settle),focus:0,lamp:-.76+1.07*p(-.06,.94)}
      break
    case 3:
      lens={x:.23+.26*tip,y:phone?-.29:.17,z:(phone?-.57:.18)+.18*tip,
        zoom:1.46-.1*tip,dy:0,focus:.82*(1-p(.12,.71)),lamp:.86-.93*tip}
      break
    case 4:
      lens={x:-.46+.93*wide,y:phone?-.22:.12,z:(phone?1.05:.44)-.62*wide,
        zoom:1.23*Math.pow(phone?11.8:14.8,1-wide)*(1-(phone?.108:.054)*p(.43,.79)),dy:0,focus:.82*(1-p(.235,.865)),lamp:-.7+1.66*wide}
      break
    case 6:{
      const close=p(.46,1.08)
      lens={x:.32+.14*close,y:-.21-.19*close,z:(phone?.18:.06)-.16*close,
        zoom:mix(phone?.66:.99,1.16,close),dy:-.052*(1-close),focus:0,lamp:-.83+1.5*p(-.04,1.12)}
      break
    }
    case 7:{
      const paperLift=p(.51,.835)*(1-p(.871,1.29))
      lens={x:.04-.33*raise-.35*paperLift,y:.015+.24*raise,z:-.068+.38*raise,
        zoom:(phone?1.18:1.23)+.05*raise,dy:0,focus:0,lamp:-.78+1.08*p(0,1.13)}
      break
    }
    case 8:
      lens={x:.015+.55*raise,y:-.31*raise,z:-.27*raise,zoom:(phone?1.:1.12)+.14*raise,
        dx:phone?0:-.062*(1-raise),dy:(phone?.095:0)*(1-raise),focus:0,lamp:.84-1.27*p(.19,1.3)}
      break
    case 9:{
      const drift=p(-.15,1.28)
      lens={x:.78-.32*drift,y:.22-.58*drift,z:(phone?-.94:-.48)+.95*drift,
        zoom:(phone?.89:.98)+.28*drift,dy:0,focus:0,lamp:-1.16+1.58*drift}
      break
    }
    default: throw RangeError('未知的第一幕方案')
  }
  const [pitch,yaw,roll,zoom,light]=poses[choice]
  const rotate=mix(strike,turn,.57)
  lens.x=mix(lens.x,pitch,rotate)
  lens.y=Math.PI+mix(lens.y,yaw,rotate)
  lens.z=mix(lens.z,roll,turn)
  lens.zoom=mix(lens.zoom,zoom*(phone?.95:1),strike)
  lens.lamp=mix(lens.lamp,light,turn)
  const result={...base,gravity:0,heat:0,form:1}
  // 第二幕獨立運鏡，進入鑲座特寫前回到同一個鏡位。
  const move=p(1.16,2.04)*(1-p(2.13,2.98))
  if(choice===1){
    lens.x+=.17*move
    lens.lamp+=.61*move
    lens.z-=.31*move
  }
  if(choice===7){
    lens.z+=.44*move
    lens.x-=.185*move
  }
  if(choice===8){
    lens.zoom+=.125*move
    lens.dx+=.032*move
    lens.z+=.49*move
  }
  if(methods[choice])result.method=choice
  if(camera<1)for(const [key,value] of Object.entries(lens))result[key]=mix(value,base[key],camera)
  if(choice===8){
    // 線稿轉身時退一步，讓戒圈與上方的主石線稿同在畫面內。
    const whole=p(1.,1.42)*(1-p(1.61,2.214))
    result.focus+=(phone?.2:.34)*whole
    result.zoom=mix(result.zoom,.98,whole)
  }
  if(choice===8||choice===7){
    const parts=p(1.61,2.214)*(1-p(2.65,3.16))
    result.focus+=(choice===8?.39:.234)*parts
    result.zoom=mix(result.zoom,choice===8?(phone?.857:.673):(phone?1.02:.80),parts)
    result.dy+=(phone?.056:.032)*parts
  }
  if(ms>=seatStart)return {...result,worked:true}
  result.intro={
    choice,shape,studio,strike,background:p(1.12,2.32),
    fall:p(-.063,.468), impact:p(.462,.59), spread:p(.48,1.04),
    mirror:choice===1?.54*(1-p(.71,.97)):0,
    sweep:tau*(.014+.986*tip),gauge:(phone?1.03:1)*(.002+.039*tip+.052*p(.81,1.18)),
    star:choice===3?(.44+.42*p(0,.18))*(1-p(.18,.56)):0,
    ...hits
  }
  return result
}
