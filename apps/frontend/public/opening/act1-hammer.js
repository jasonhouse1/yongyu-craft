// 車製鋼鎚和木柄的旋轉剖面。鎚頭底面在局部 y=0，擊點與金條上緣共用高度。
export function hammerMesh(){
  const vertices=[],indices=[],steps=48
  function lathe(profile,shaft=false){
    const start=vertices.length/6
    profile.forEach(([height,radius],j)=>{
      const [y0,r0]=profile[Math.max(0,j-1)]
      const [y1,r1]=profile[Math.min(j+1,profile.length-1)]
      const slope=Math.atan2(r0-r1,y1-y0)
      for(let i=0;i<steps;i++){
        const a=2*Math.PI*i/steps,s=Math.sin(a),c=Math.cos(a)
        const x=c*radius,z=s*radius
        const nx=c*Math.cos(slope),ny=Math.sin(slope),nz=s*Math.cos(slope)
        if(shaft)vertices.push(height,.411+x,z,ny,nx,nz)
        else vertices.push(x,height,z,nx,ny,nz)
        if(j===0)continue
        const b=start+(j-1)*steps,k=b+i,l=b+(i+1)%steps
        indices.push(k,l,k+steps,l,l+steps,k+steps)
      }
    })
  }
  lathe([[0,0],[0,.204],[.012,.225],[.038,.239],[.091,.239],[.119,.224],
    [.151,.185],[.169,.183],[.173,.166],[.24,.138],[.267,.142],[.281,.171],
    [.298,.179],[.506,.179],[.527,.17],[.539,.134],[.596,.12],[.63,.121],
    [.692,.141],[.72,.141],[.747,.116],[.764,.08],[.771,0]])
  lathe([[.109,.085],[.186,.104],[.223,.101],[.23,.091],[.41,.075],
    [.83,.079],[1.52,.106],[2.91,.119],[2.99,.104],[3.,0]],true)
  return {vertices,indices}
}

export const hammerVertex=`#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
uniform mat3 rotation;
uniform vec2 projection,offset;
uniform float press,bend,raise;
out vec3 n,v,local;
void main(){
  local=position;
  float lift=1.-press;
  float swing=-.31*lift-.55*raise;
  mat2 wrist=mat2(cos(swing),sin(swing),-sin(swing),cos(swing));
  vec3 p=position;
  p.xy=wrist*p.xy+vec2(.082*lift+.37*raise,-.088-.605*bend-.026*press+.59*lift+4.48*raise);
  p.z+=.032;
  v=rotation*(p*vec3(-1.,1.,-1.));
  n=rotation*(vec3(wrist*normal.xy,normal.z)*vec3(-1.,1.,-1.));
  float w=1.-v.z/8.;
  gl_Position=vec4(v.xy*projection+w*offset,-v.z*.22,w);
}`
export const hammerFragment=`#version 300 es
precision highp float;
in vec3 n,v,local;
out vec4 color;
float box(float a,float w){return 1.-smoothstep(w,w+.055,abs(a));}
void main(){
  vec3 N=normalize(n);
  vec3 r=reflect(normalize(v-vec3(0,0,8)),N);
  float u=r.x+.18*r.y+.15*r.z;
  float brush=sin(1287.*local.y+sin(76.*local.x))*.045;
  float silver=.068+.27*pow(abs(r.y),4.)+.58*box(u+.71,.14)+.28*box(u-.21,.18);
  silver+=.57*box(u-.49,.016)+.38*box(u+.23,.03);
  vec3 steel=vec3(.88,.904,.924)*silver*(1.+brush);
  steel+=vec3(.46,.245,.078)*smoothstep(.36,1.,-r.y);
  if(local.x>.182){
    float grain=sin(local.z*337.+local.y*102.+sin(local.x*8.+local.z*99.));
    steel=vec3(.224,.099,.042)*(.95+.19*grain+.81*N.y)+vec3(.182,.105,.064)*box(r.y-.46,.144);
    if(local.x<.23)steel=vec3(1.,.706,.26)*(.27+.85*silver);
  }
  if(local.y>.295&&local.y<.32&&local.x<.18)steel*=vec3(1.43,1.12,.53);
  color=vec4(clamp(steel,.009,.94),1.);
}`
