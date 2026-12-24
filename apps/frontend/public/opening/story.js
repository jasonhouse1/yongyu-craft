import { mix, phase, tau } from './model.js'

export const delay = 1500
export const duration = 12000
export const handoff = 5500
export const closing = 9800
// 第一幕前 2.4 秒保留慢速，最後 600 毫秒把速度平滑帶回原速。
// 對速度曲線積分，3 秒時位置與速度都接上原本的 1.5 秒。
export function storyTime(ms){
  // 交界兩端速度都是 1，中段留出 800 毫秒給不同工法，收尾另留 700 毫秒。
  if(ms>=3000)return ms-delay-800*phase(ms,3000,handoff)-700*phase(ms,closing,duration)
  const q=Math.max(0,(ms-2400)/600)
  return (4*ms+3000*q*q*q*(1-.5*q))/9
}
// 每秒 24 格以上都依實際經過時間走，十二秒就是十二秒。
// 停頓更久時才延長播放，不用下一格追趕，分鏡不會被跳過。拖曳、逐格與略過另走指定時間。
export function suspendedTime(last,now){
  return last===null?0:Math.max(0,now-last-1000/24)
}
export const chapters = [
  [0, '第一幕', '零維起源'], [3000, '第二幕', '拓撲鍛造'],
  [handoff, '第三幕', '光之聖殿'], [7800, '第四幕', '永恆之環'],
  [closing, '第五幕', '落款']
]
export const mobile = matchMedia('(max-width:760px)')
const short = matchMedia('(max-width:760px) and (max-height:710px)')

// 結尾與展示台共用這一份構圖。手機改為上方留給主石、下方留給字標和材質。
export function exhibit(index=0){
  const [x,y,z,zoom,focus]=[
    [.65,.61,-.43,1,.29], [1.43,.21,-.08,2.03,1.498], [.105,-.33,0,1.86,1.17]
  ][index]
  return {x,y,z,zoom,focus,dx:mobile.matches?0:-.187,dy:mobile.matches?(short.matches?.255:.225):0,
    fit:mobile.matches?(short.matches?.51:.70):.93}
}

// 以秒取樣，任意來回拖時間都從同一條曲線求值，沒有依賴上一格的粒子或模擬。
export function opening(ms){
  const t=ms/1000, phone=mobile.matches
  const end=exhibit()
  const p=(a,b)=>phase(t,a,b)
  const inhale=p(0,1.46), form=p(1.02,3.12), wind=p(1.18,2.96)
  const arch=p(2.52,3.2), court=p(3.06,4.29)
  const drop=p(4.62,5), rise=p(3.02,4.35)
  const breathe=p(5.08,5.58), distance=p(5.49,6.37)
  const turn=p(5.85,7.62), reveal=p(6.35,7.54), lock=p(7.03,7.97)
  const beat=p(4.77,5)*(1-p(5,5.38))
  const lift=3.15-2.43*rise-.72*drop
  const close=phone?1.58:1.78
  const base=1.14+.25*inhale-.50*wind
  const approach=mix(base,close,court)+(phone?.38:.77)*drop+.12*breathe
  const rest=p(6.74,7.7)*(1-p(7.7,8.78))
  const size=mix(mix(approach,.424,distance),phone?.91:1.065,reveal)+.098*rest
  return {
    x:mix(.13+.58*inhale-.34*wind-.07*court+.23*drop+.21*breathe-.5*distance+.58*turn,end.x,lock),
    // 落座近拍多轉一點，讓一支前爪立在正中，兩支分立左右，座底不再疊成一團。
    y:.5*p(4.1,4.8)*(1-p(5.35,6.2))+mix(-.66+.78*inhale+2.68*wind-2.57*court+.25*drop+.27*breathe+tau*turn,end.y+tau,lock)+.24*rest,
    z:mix(-.44+.69*wind-.36*court+.048*drop-.24*breathe+.53*distance-.75*turn,end.z,lock),
    zoom:mix(size,1,lock), fit:mix(1,end.fit,lock),
    focus:mix(mix(.01+.32*arch,phone?1.69:1.82,court)-(phone?.24:.37)*drop-.033*breathe-1.13*distance,end.focus,lock),
    dx:end.dx*lock,dy:end.dy*lock,form,grow:arch,
    twist:2.38*(1-p(3.06,4.42)),lift: t>=5?0:lift,
    heat:1-p(2.01,3.2),time:t,beat,
    lamp:-.52+.85*inhale-.59*wind+.38*court-.23*drop+.11*lock+.62*rest,
    showStone:t>=2.97, gravity:1-p(1.48,3.17),
    temple:p(2.81,3.95)*(1-p(5.33,6.5)),
    veil:0,
    // 落座前燈光收暗，主石入座才放出火光。火光只展開一次，隨戒身轉動掃過暗室後淡去。
    hush:p(4.28,4.86), dim:.8*p(4.34,4.86)*(1-p(4.96,5.2)),
    fan:t<4.96?0:p(4.96,5.14)*(1-.45*p(5.4,6))*(1-p(6.05,7.35)), reach:t<4.96?0:3.1*(1-Math.exp(-4.6*(t-4.96)))+.5*(t-4.96),
    title:p(7.72,8.02),tools:p(8.64,8.98)
  }
}
