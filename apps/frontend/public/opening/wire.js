// 鑲座與主石的立體線稿。圖紙退場後線條留在戒圈上，跟著同一個鏡位轉動，等零件逐件靠上才淡去。
// 所有線段取自繪圖器已建立的網格，不另外造形。
const read=(mesh,i)=>mesh.vertices.slice(i*6,i*6+3)
export function wireframe(band,gem){
  const out=[]
  const path=(points,part,id)=>{for(let i=1;i<points.length;i++)out.push(...points[i-1],part,id,...points[i],part,id)}
  let at=band.hoopVertices
  const rows=(n,m)=>{const r=Array.from({length:n},(_,i)=>Array.from({length:m},(_,j)=>read(band,at+i*m+j)));at+=n*m;return r}
  for(let i=0;i<2;i++){
    const bridge=rows(41,18)
    for(const j of [0,4,9,13])path(bridge.map(r=>r[j]),1,i)
  }
  for(let i=0;i<6;i++){
    const claw=[...rows(25,18),...rows(13,18)]
    rows(13,20)
    for(const j of [0,6,12])path(claw.map(r=>r[j]),3,i)
  }
  const collar=rows(101,14)
  for(const j of [0,7])path(collar.map(r=>r[j]),2,0)
  if(at*6!==band.vertices.length)throw Error('立體線稿與戒圈的分段不符')
  // 相鄰切面共用的稜線只留一條，腰圍的細直線不畫。縮放與落座高度對照 forge.js。
  const seen=new Set(),v=gem.vertices,key=p=>p.map(x=>x.toFixed(4)).join()
  for(let s=0;s<v.length;){
    const n=v.slice(s+3,s+6),loop=[]
    let e=s
    while(e<v.length&&n.every((x,i)=>v[e+3+i]===x)){loop.push(v.slice(e,e+3));e+=6}
    s=e
    if(Math.abs(n[1])<.01)continue
    loop.forEach((a,i)=>{
      const b=loop[(i+1)%loop.length],k=[key(a),key(b)].sort().join('|')
      if(seen.has(k))return
      seen.add(k)
      path([a,b].map(p=>[p[0]*.495,p[1]*.495+1.515,p[2]*.495]),0,0)
    })
  }
  return new Float32Array(out)
}
export const wireVertex=`#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec2 part;
uniform mat3 rotation;
uniform vec2 projection,offset;
uniform float time,focus,start;
out float ink;
void main(){
  // 第一幕的戒圈比模型小一號，第二幕才長到原尺寸。線稿用同一條曲線放大，始終長在戒圈上。
  vec3 v=rotation*(position*mix(start,1.,smoothstep(1.79,2.5,time))-vec3(0.,focus,0.));
  float w=1.-v.z/8.;
  gl_Position=vec4(v.xy*projection+w*offset,-v.z*.22,w);
  // 每一組線等自己的零件靠上定位面才淡去，起點與 craft.js 的組裝時序相同。
  float join=part.x<.5?2.33:part.x<1.5?1.915:part.x<2.5?2.105:2.234+.071*mod(part.y,3.);
  ink=smoothstep(.96,1.07,time)*(1.-smoothstep(join+.3,join+.62,time))*(part.x<.5?.72:.85);
  // 背向鏡頭的線收淡，看得出前後，不糊成一團。
  float near=(rotation*(position-vec3(0.,1.45,0.))).z;
  ink*=mix(.16,1.,smoothstep(-.16,.2,near));
}`
export const wireFragment=`#version 300 es
precision highp float;
in float ink;
out vec4 color;
void main(){color=vec4(.965,.835,.6,ink);}`
