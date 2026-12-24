// 第一輪原始 7.2 秒運鏡，三版一律按實際毫秒定位。
import { phase, tau } from './model.js'
const { pow, abs, max } = Math
const mobile = matchMedia('(max-width:760px)')
export function reference(ms){
  const t=ms/1000, pulse=phase(t,0,.86)-phase(t,.86,1.88)
  const turn=phase(t,1.71,3.42), drop=phase(t,3.31,4.39)
  const rise=phase(t,.41,1.22), settle=phase(t,4.35,5.85), end=phase(t,5.35,6.55)
  const lift=rise*(1-drop)*1.34
  const entrance=phase(t,0,1.63), angle=phase(t,3.45,4.58)
  const framing=mobile.matches ? 0 : .165
  const glint=(at,width)=>pow(max(0,1-abs(t-at)/width),1.48)
  return {
    x:.65-.48*entrance+.28*angle-.32*end,
    y:.61*(1-entrance)+tau*turn-.37*angle+.37*end,
    z:-.43*(1-entrance)+.12*angle-.12*end,
    zoom:1+.74*pulse-.24*entrance+.185*angle+.015*settle-(mobile.matches ? .46 : .40)*end-framing*(entrance-drop),
    focus:.29+.52*(rise-drop),lift,twist:1.75*(rise-drop),
    dx:mobile.matches?0:-.165*end,dy:mobile.matches ? .16*end : 0,
    flash:glint(4.55,.25)+.72*glint(5.19,.23),roll:t<4.9?9:33,
    title:phase(t,5.76,6.54)
  }
}
