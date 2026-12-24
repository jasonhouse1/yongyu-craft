// 落座火光。一束平行光射進主石，沿切面折射、全反射，再由另一面離開。
// 切面是平的，走同一條路徑的光彼此平行，落在暗室牆上就是一塊有稜角的光斑。
// 七段波長各走各的折射角，光斑邊緣因此分色。路徑只在載入時算一次，之後由時間決定位置。
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const along=(p,d,t)=>[p[0]+d[0]*t,p[1]+d[1]*t,p[2]+d[2]*t]
const unit=a=>{const l=Math.hypot(...a);return a.map(v=>v/l)}
function refract(d,n,eta){ // n 朝向入射側
  const c=-dot(d,n),k=1-eta*eta*(1-c*c)
  return k<0?null:d.map((v,i)=>eta*v+(eta*c-Math.sqrt(k))*n[i])
}
const reflect=(d,n)=>{const c=2*dot(d,n);return d.map((v,i)=>v-c*n[i])}

// 九段波長，折射率由紅到紫遞增。各色相加正規化為白，疊合處自然回到白光。
const bands=(()=>{
  const bump=(x,c,w)=>Math.exp(-(((x-c)/w)**2))
  const list=Array.from({length:9},(_,i)=>{
    const x=i/8
    return [2.396+.068*x,[bump(x,.13,.23)+.23*bump(x,1,.13),bump(x,.46,.2),bump(x,.82,.2)]]
  })
  const sum=[0,1,2].map(k=>list.reduce((a,b)=>a+b[1][k],0))
  return list.map(([ior,rgb])=>[ior,rgb.map((c,k)=>c/sum[k])])
})()
function hull(points){
  const p=points.sort((a,b)=>a[0]-b[0]||a[1]-b[1]),turn=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0])
  const half=list=>{const h=[];for(const q of list){while(h.length>1&&turn(h.at(-2),h.at(-1),q)<=1e-9)h.pop();h.push(q)}h.pop();return h}
  return [...half(p),...half([...p].reverse())]
}
export function castLight(flat,{sun=[.1,-1,.16],grid=56,keep=110}={}){
  const planes=[]
  for(let i=0;i<flat.length;i+=4)planes.push([flat.slice(i,i+3),flat[i+3]])
  const beam=unit(sun),paths=new Map()
  function leave([x,y,z],[a,b,c]){
    let far=9,face=-1
    for(let i=0,k=0;i<flat.length;i+=4,k++){
      const s=a*flat[i]+b*flat[i+1]+c*flat[i+2];if(s<=1e-6)continue
      const t=(flat[i+3]-x*flat[i]-y*flat[i+1]-z*flat[i+2])/s
      if(t>1e-6&&t<far){far=t;face=k}
    }
    return [far,face]
  }
  for(let i=0;i<grid;i++)for(let j=0;j<grid;j++){
    const x=(i+.5)/grid*2-1,z=(j+.5)/grid*2-1
    if(x*x+z*z>.99)continue
    const from=along([x,0,z],beam,-3)
    let near=-9,first=-1,far=9
    planes.forEach(([n,w],k)=>{
      const a=dot(beam,n),t=(w-dot(from,n))/a
      if(a<0){if(t>near){near=t;first=k}}else if(t<far)far=t
    })
    if(first<0||near>far)continue
    let p=along(from,beam,near),d=refract(beam,planes[first][0],1/2.425)
    const seen=[]
    for(let b=0;b<7;b++){
      const [t,k]=leave(p,d);if(k<0)break
      p=along(p,d,t);seen.push(k)
      const back=planes[k][0].map(v=>-v)
      if(refract(d,back,2.425)){
        const key=first+':'+seen.join()
        if(!paths.has(key))paths.set(key,{first,seen,spots:[]})
        paths.get(key).spots.push(p)
        break
      }
      d=reflect(d,back)
    }
  }
  function direction({first,seen},ior){
    let d=refract(beam,planes[first][0],1/ior)
    for(const k of seen.slice(0,-1))d=reflect(d,planes[k][0])
    return refract(d,planes[seen.at(-1)][0].map(v=>-v),ior)
  }
  const data=[]
  const chosen=[...paths.values()].filter(q=>q.spots.length>2).sort((a,b)=>b.spots.length-a.spots.length).slice(0,keep)
  chosen.forEach((q,index)=>{
    const n=planes[q.seen.at(-1)][0]
    const u=unit(Math.abs(n[1])<.9?[n[2],0,-n[0]]:[1,0,0]),v=[n[1]*u[2]-n[2]*u[1],n[2]*u[0]-n[0]*u[2],n[0]*u[1]-n[1]*u[0]]
    const o=q.spots[0].map((_,i)=>q.spots.reduce((s,p)=>s+p[i],0)/q.spots.length)
    const ring=hull(q.spots.map(p=>{const r=p.map((c,i)=>c-o[i]);return [dot(r,u),dot(r,v)]}))
    if(ring.length<3)return
    const solid=ring.map(([a,b])=>o.map((c,i)=>c+a*u[i]+b*v[i]))
    const strength=Math.pow(.93,q.seen.length),shade=(index*.618)%1
    for(const [ior,rgb] of bands){
      const d=direction(q,ior);if(!d)continue
      const tint=rgb.map(c=>c*strength)
      for(let i=0;i<solid.length;i++)for(const [p,inside] of [[o,1],[solid[i],0],[solid[(i+1)%solid.length],0]])
        data.push(...p,...d,...tint,inside,shade)
    }
  })
  return new Float32Array(data)
}
export const stride=11

export const fireVertex=`#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 direction;
layout(location=2) in vec3 tint;
layout(location=3) in vec2 cut;
uniform mat3 rotation,spin;
uniform vec2 projection,offset;
uniform float focus,reach,power,time,keep;
out vec3 light;
out float inside;
void main(){
  // 主石把大部分的光向上送回。把這束光倒向戒指後方的牆，光斑便以主石為心攤開，也不會蓋住主石。
  vec3 stone=rotation*vec3(0.,1.515-focus,0.);
  mat3 turn=rotation*spin;
  float far=reach*(.72+.56*cut.y);
  vec3 ray=turn*direction;
  ray=vec3(ray.x*1.2-.1,-ray.z*.95+.16,-.28-.8*abs(ray.y));
  vec3 v=stone+turn*position*.495*(1.+.78*far)+ray*far;
  // 牆不跟著戒指縮小。鏡頭拉遠時，光斑仍留在原本的牆面範圍。
  v.xy=stone.xy+(v.xy-stone.xy)*keep;
  float w=1.-v.z/8.;
  gl_Position=vec4(v.xy*projection+w*offset,0.,w);
  inside=cut.x;
  // 每塊光斑亮度各自緩慢起伏，轉動時此起彼落，不同步閃爍。
  // 離主石越遠越暗。目光先落在主石，再順著光斑往外走。
  float away=length((v.xy-stone.xy)*projection.y);
  light=tint*power*(1.-.74*smoothstep(.62,1.55,away))*(.74+.44*sin(cut.y*41.+time*2.6));
}`
export const fireFragment=`#version 300 es
precision highp float;
in vec3 light;
in float inside;
out vec4 color;
void main(){color=vec4(light*smoothstep(0.,.62,inside),1.);}`
