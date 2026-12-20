const {sin, cos, PI, hypot, min, max, abs, pow} = Math
const tau = 2*PI
const clamp = (x,a=0,b=1) => max(a,min(x,b))
const mix = (a,b,t) => a+(b-a)*t
const ease = t => t*t*(3-2*t)
const phase = (t,a,b) => ease(clamp((t-a)/(b-a)))
const add = (a,b) => a.map((v,i)=>v+b[i])
const sub = (a,b) => a.map((v,i)=>v-b[i])
const mul = (a,f) => a.map(v=>v*f)
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const norm = a => mul(a,1/(hypot(...a)||1))
const cross = ([x,y,z],[u,v,w]) => [y*w-z*v,z*u-x*w,x*v-y*u]
const polar = (r,y,a) => [r*cos(a),y,r*sin(a)]
const turnY = a => [cos(a),0,-sin(a),0,1,0,sin(a),0,cos(a)]
function transform(m,[x,y,z]){
  return [0,1,2].map(i=>x*m[i]+y*m[i+3]+z*m[i+6])
}
function compose(a,b){
  return [0,3,6].flatMap(i=>transform(a,b.slice(i,i+3)))
}
function orient(x,y,z){
  const tilt=[1,0,0,0,cos(x),sin(x),0,-sin(x),cos(x)]
  const roll=[cos(z),sin(z),0,-sin(z),cos(z),0,0,0,1]
  return compose(roll,compose(tilt,turnY(y)))
}

// 平滑曲面共用頂點，鑽石各面則保留獨立法線。
function mesh(){return {vertices:[],indices:[]}}
function surface(target,along,around,point,closed=false){
  const start=target.vertices.length/6, du=.0001, dv=.0001
  for(let i=0;i<=along;i++){
    const u=i/along, lo=closed?u-du:max(0,u-du), hi=closed?u+du:min(1,u+du)
    for(let j=0;j<around;j++){
      const v=j*tau/around, a=sub(point(hi,v),point(lo,v)), b=sub(point(u,v+dv),point(u,v-dv))
      const n=norm(cross(a,b))
      target.vertices.push(...point(u,v),...n)
      if(i<along){
        const h=start+i*around, k=h+j, l=h+(j+1)%around
        target.indices.push(k,l,k+around,l,l+around,k+around)
      }
    }
  }
}

function metalwork(){
  const target=mesh()
  // 圓角舒適內圈，外背圓拱，往鑲座收窄。參數由圈頂往右沿順時針方向行進。
  const power=(v,e)=>Math.sign(v)*pow(abs(v),e)
  surface(target,208,44,(u,v)=>{
    const angle=tau*u, q=cos(angle), shoulder=phase(q,.45,.97)
    const t=power(cos(v),.76), back=t<0 ? .069 : .102
    const r=.992+t*back+shoulder*(.027+.02*t)
    const width=(.133-.047*shoulder)*(1.-.09*t)
    return [r*sin(angle),r*q,width*power(sin(v),.78)]
  },true)
  target.hoopCount=target.indices.length
  target.hoopVertices=target.vertices.length/6
  // 沿三次貝茲曲線掃出爪與拱橋的截面。基準軸垂直於該曲線所在的平面。
  function sweep(points,side,radius,count=24){
    const at=t=>{
      const a=1-t
      return [0,1,2].map(i=>a*a*a*points[0][i]+3*a*a*t*points[1][i]+3*a*t*t*points[2][i]+t*t*t*points[3][i])
    }
    surface(target,count,18,(u,v)=>{
      const tangent=norm(sub(at(u+.0001),at(u-.0001)))
      const other=norm(cross(side,tangent)), [x,y]=radius(u)
      return add(at(u),add(mul(side,x*sin(v)),mul(other,y*cos(v))))
    })
  }
  function bead(center,radius){
    surface(target,12,20,(u,v)=>add(center,polar(radius*sin(PI*u),radius*cos(PI*u),v)))
  }
  for(const sign of [-1,1]){
    sweep([[sign*.82,.55,0],[sign*.561,.867,0],[sign*.545,1.26,0],[sign*.363,1.386,0]],
      [0,0,1],t=>[.094-.053*t,.059-.021*t],40)
  }
  for(let j=0;j<6;j++){
    const a=(j+.5)*tau/6, side=[-sin(a),0,cos(a)]
    const path=[[.075,1.063],[.305,1.139],[.516,1.404],[.486,1.545]].map(([r,y])=>polar(r,y,a))
    sweep(path,side,t=>[.054-.019*t,.05-.014*t])
    const tip=polar(.433,1.583,a)
    sweep([path[3],polar(.48,1.574,a),polar(.456,1.582,a),tip],side,t=>[.035-.007*t,.036-.008*t],12)
    bead(tip,.028)
  }
  // 腰下環箍連接六爪，側面保留透光的鏤空。
  surface(target,100,14,(u,v)=>polar(.392+.028*cos(v),1.386+.023*sin(v),u*tau),true)
  return target
}

function brilliant(){
  const target=mesh(), planes=[]
  function facet(...points){
    const a=points[0]
    let n=norm(cross(sub(points[1],a),sub(points[2],a)))
    if(dot(n,a)<0)n=mul(n,-1)
    planes.push(...n,dot(n,a))
    const first=target.vertices.length/6
    for(const p of points)target.vertices.push(...p,...n)
    for(let j=1;j<points.length-1;j++)target.indices.push(first,first+j,first+j+1)
  }
  const step=PI/4, half=cos(step/2)
  const table=i=>polar(.565,.322,i*step)
  const star=i=>polar(.803,.022+.3*(1-.803*half)/.435,(i+.5)*step)
  const top=i=>polar(1,.022,i*step), low=i=>polar(1,-.022,i*step)
  const halfTip=i=>polar(.239,-.88+.858*.239*half,(i+.5)*step)
  const culet=[0,-.88,0]
  // 腰圍每段再細分。新增的弧中點仍在原主切面上，因此冠、亭各面保持平直。
  function arc(a,b,apex,angle){
    const n=cross(sub(b,a),sub(apex,a)), mid=polar(1,0,angle)
    mid[1]=dot(n,sub(a,mid))/n[1]
    return mid
  }
  facet(...Array.from({length:8},(_,i)=>table(i)))
  for(let i=0;i<8;i++){
    facet(table(i),table(i+1),star(i))
    facet(table(i),star(i),top(i),star(i-1))
    facet(culet,halfTip(i),low(i),halfTip(i-1))
    for(const k of [i,i+.5]){
      const a=top(k), b=top(k+.5), c=low(k), d=low(k+.5)
      const high=arc(a,b,star(i),(k+.25)*step)
      const deep=arc(c,d,halfTip(i),(k+.25)*step)
      facet(a,high,b,star(i))
      facet(c,deep,d,halfTip(i))
      facet(a,high,deep,c)
      facet(high,b,d,deep)
    }
  }
  return {target,planes}
}

export { metalwork, brilliant, orient, turnY, transform, clamp, phase, mix, tau }
