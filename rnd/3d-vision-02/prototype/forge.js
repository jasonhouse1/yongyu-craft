// 戒圈表面的第 i 列、第 j 個截面與第一輪網格同序。終點直接送原始頂點與法線。
import { assemblyVertex } from './craft.js'
export const forge = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
uniform mat3 rotation, spin;
uniform vec2 projection, offset;
uniform float focus, lift, form, grow, time;
uniform int hoopVertices;
uniform bool stone;
out vec3 localPosition, localNormal, viewPosition;

${assemblyVertex}
vec3 fluid(float u,float v){
  float q=cos(u), s=sin(u);
  float shoulder=smoothstep(.45,.97,q);
  float t=sign(cos(v))*pow(abs(cos(v)),.76);
  float r=.992+t*(t<0.?.069:.102)+shoulder*(.027+.02*t);
  float z=(.133-.047*shoulder)*(1.-.09*t)*sign(sin(v))*pow(abs(sin(v)),.78);
  // 由封口的旋轉曲面展開孔洞。兩側沿著同一條中心線扭轉，再回到戒肩。
  float m=sin(3.14159265*form);
  float lava=.695+.023*sin(3.*u+2.*time)*cos(v)+.012*cos(5.*u+3.*v-time)*cos(v)+.009*sin(7.*v+time*3.);
  float outside=max(0.,cos(v));
  float radius=mix(outside*lava,r,form)+m*form*(.185*sin(3.*u+time*2.4)+.13*cos(2.*u-time));
  radius=max(.00005,radius);
  float depth=mix(lava*sin(v),z,form);
  float twist=.52*m*smoothstep(0.,.4,form)*sin(2.*u+time*1.7);
  vec2 section=mat2(cos(twist),sin(twist),-sin(twist),cos(twist))*vec2(radius-form,depth);
  section.y+=m*(.31*sin(2.*u+2.1*time)+.12*sin(3.*u-time));
  float a=u+.19*m*sin(u*2.-time);
  return vec3(vec2(sin(a),cos(a))*max(.00005,section.x+form),section.y);
}
void main(){
  etch=vec3(2.,0.,0.);
  localPosition=position;
  localNormal=normal;
  if(!stone && gl_VertexID<hoopVertices && form<1.){
    float u=6.283185307*float(gl_VertexID/44)/208.;
    float v=6.283185307*float(gl_VertexID%44)/44.;
    localPosition=fluid(u,v);
    vec3 du=fluid(u+.00063,v)-fluid(u-.00063,v);
    vec3 dv=fluid(u,v+.0001)-fluid(u,v-.0001);
    vec3 n=cross(du,dv);
    if(dot(n,n)>1.e-23)localNormal=normalize(n);
  }else if(!stone && gl_VertexID>=hoopVertices && (method==7||method==8)){
    setting();
  }else if(!stone && grow<1.){
    vec3 anchor=vec3(0.,1.018,0.);
    localPosition=mix(anchor,position,grow);
  }
  // 在主石腰稜經過之前，六個爪尖先沿各自的徑向讓位。落座時位移恰為零。
  if(!stone && time<5. && time>4.03 && position.y>1.396){
    float spread=.109*smoothstep(4.03,4.56,time)*smoothstep(0.,.076,lift);
    float bend=smoothstep(1.396,1.576,position.y);
    localPosition.xz+=normalize(position.xz)*spread*bend;
  }
  vec3 p=stone ? spin*position*.495+vec3(0.,1.515+lift,0.) : localPosition;
  viewPosition=rotation*(p-vec3(0.,focus,0.));
  float w=1.-viewPosition.z/8.;
  // 未畫到的筆段交由裁切面截去，鑽石重疊的背面仍可在折射計算之前先做深度測試。
  float clip=max(-etch.x,0.)*160.*w;
  gl_Position=vec4(viewPosition.xy*projection+offset*w,-viewPosition.z*.22+clip,w);
}`
