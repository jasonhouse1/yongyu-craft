// 新案只沿用既有戒圈的參數網格，無第二套戒指。截面角 v 正向朝鏡面下方。
import { liquid } from './liquid.js'
export const originVertex = id=>`#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
uniform mat3 rotation;
uniform vec2 projection, offset;
uniform float focus, strike, time;
out vec3 localPosition, localNormal, viewPosition;
const int concept=${id};
uniform float bend, press, joinShape, fall, impact, spread, sweep, gauge;
uniform bool mirrored;
out vec3 originUV;
const float loop=6.283185307;
vec2 axis(float a){return vec2(sin(a),cos(a));}

${liquid}
vec3 molten(float u,float v){
  float lower=sin(v), face=max(.0,cos(v));
  // 長頸受張力回縮，將下墜的縱向拉伸換成較窄的腰身，底部停在鏡面。
  float stretch=sin(3.14159265*fall);
  float pulse=sin(19.*time+.36)*(.68+.32*stretch);
  float neck=pow(max(-lower,0.),3.4);
  float r=.206*face*(1.+.31*lower)*(1.-.137*stretch+.034*pulse);
  r*=1.+.018*sin(2.*u+time*11.)*face+.015*pulse*lower;
  float rebound=sin(26.*time+.4)*smoothstep(.15,.32,time)*(1.-smoothstep(.32,.47,time));
  r*=1.-.039*rebound+.011*sin(4.*u+lower*6.+time*15.)*face;
  float z=(.229+.061*stretch-.011*pulse+.023*rebound)*(lower-1.);
  z-=(.168+.093*stretch)*neck*(1.-.68*fall)+.638*(1.-fall);
  vec2 lip=crownProfile(u,v,time);
  float edge=lip.x,surface=lip.y;
  vec2 wobble=vec2(.018*neck*sin(15.*time),.012*neck*cos(12.*time))*(1.-impact);
  return vec3(axis(u)*mix(r,edge,impact)+wobble,mix(z,surface,impact)+.106*smoothstep(.84,1.09,time));
}

vec3 drawn(float u,float v){
  float closed=smoothstep(.87,1.04,time);
  float a=min(u,sweep);
  float along=clamp(u/max(.001,sweep),0.,1.);
  float nib=mix(.29+.78*pow(max(0.,sin(3.14159*along)),.67),1.,closed);
  float taper=mix(smoothstep(0.,.055,sweep-u),1.,closed);
  float thickness=gauge*nib*taper;
  return vec3(axis(a)*(.82+thickness*cos(v)),thickness*1.19*sin(v));
}

// 以金條中點為落鎚處，彎曲半徑連續縮小，條端最後在正上方接合。
vec3 forged(float u,float v){
  float close=smoothstep(.87,.998,bend);
  float s=mix(clamp((u-.027)*loop/(loop-.054),0.,loop),u,close)-.5*loop;
  float a=s*bend;
  float lengthPerRad=.55+.27*bend;
  vec2 p=lengthPerRad*vec2(-sin(a),1.-cos(a))/max(.0001,bend);
  if(bend<.0001)p=vec2(-s*lengthPerRad,0.);
  p.y-=.215+.605*bend;
  float cap=mix(smoothstep(.0,.032,min(u,loop-u)),1.,close);
  float dent=press*exp(-5.*s*s)*(1.-close);
  float c=cos(v),h=sin(v);
  float side=(.127-.026*dent)*sign(c)*pow(abs(c),.42);
  float depth=(.151+.014*dent)*sign(h)*pow(abs(h),.44);
  return vec3(p-cap*side*vec2(sin(a),cos(a)),cap*depth);
}

vec3 illustration(float u,float v){
  if(concept==7&&time<.34){
    // 金墨先落在左上方的起筆處，滲入紙面後才沿筆跡起金。
    float drop=smoothstep(-.068,.235,time);
    float size=.151*(1.-smoothstep(.22,.326,time));
    vec2 anchor=axis(-1.02)*.82+vec2(.249,.467)*(1.-drop);
    float y=sin(v);
    float rr=size*max(0.,cos(v))*(1.-.29*y);
    return vec3(anchor+vec2(sin(u)*rr,size*y+.064*pow(max(y,0.),4.)*(1.-drop)),rr*cos(u));
  }
  float grow=1.;
  float thickness=.097;
  if(concept==7){
    float a=.5-.5*cos(u+1.02);
    grow=smoothstep(.619,.956,time-.133*a);
    float lift=sin(3.14159*grow);
    float r=.82+thickness*grow*cos(v)+lift*.026*sin(5.*u+v);
    float fold=lift*(.165+.061*sin(3.*u-1.8))+.112*grow*sin(v);
    fold+=.018*lift*sin(u*6.+time*14.);
    return vec3(axis(u)*r,-fold);
    thickness*=1.+.22*cos(u+1.2);
  }
  if(concept==8){
    float poured=smoothstep(.56,.733,time-.412*u/loop);
    float relief=mix(.09,1.,poured);
    return vec3(axis(u)*(.82+.097*sign(cos(v))*pow(abs(cos(v)),.68)),relief*.132*sin(v));
  }
  if(concept==9)grow=smoothstep(.61,1.095,time+.048*cos(3.*u));
  float c=cos(v),h=sin(v);
  float radius=c;
  return vec3(axis(u)*(.82+thickness*grow*radius),grow*.132*h);
}

vec3 fired(float u,float v){
  float broad=1.-smoothstep(.48,1.08,time);
  float flank=sign(cos(v))*pow(abs(cos(v)),.68);
  float height=sign(sin(v))*pow(abs(sin(v)),.72);
  float r=.82+(.119+.065*broad)*flank;
  float z=(.097+.038*broad)*height;
  z+=.043*sin(2.*u+.56*time)*broad;
  return vec3(axis(u)*r,z);
}

// 各種鍛面始終保留內孔。先扭轉徑向截面，最後才把整圈嵌回原始戒身頂點。
vec3 worked(float u,float v){
  float c=cos(v), s=sin(v);
  float run=2.*u-2.8*time;
  float r=.94, z=0., twist=0.;
  vec2 cut;
  if(concept==1){
    // 金滴的液冠逐漸平復，留下三段起伏的圓肩。起伏要寬而少，反光才會連成厚實的面，不碎成細線。
    float swell=sin(3.*u+time*3.1);
    float ripple=(1.-smoothstep(1.45,2.37,time))*(.012*sin(4.*u-9.*time)+.002*sin(9.*u+2.*v-14.*time));
    r+=.028*swell+ripple;
    z=.108*cos(run)+.038*swell+.65*ripple;
    cut=vec2(.13*c,.177*s)*(1.+.19*swell);
    twist=.83*sin(run+.51);
  }else if(concept==6){
    cut=vec2(.132*sign(c)*pow(abs(c),.52),.163*sign(s)*pow(abs(s),.55));
    z=.059*sin(2.*u-1.3*time);
    twist=.44*sin(3.*u-2.6*time);
  }else if(concept==8){
    cut=vec2(.091*sign(c)*pow(abs(c),.7),.129*s);
    twist=.83*cos(run);
    z=.037*cos(2.*u+time);
  }else if(concept==9){
    cut=vec2(.11*c,.143*s);
    twist=.74*sin(run);
    z=.096*cos(3.*u-time*2.4);
  }else if(concept==3||concept==7){
    // 筆畫的窄鋒和寬腹留在戒背上，削出不對稱刃面。
    float ink=.95+.46*cos(u-1.7*time);
    cut=vec2(.121*c*ink,.119*s*(1.-.64*c));
    z=.11*sin(run+2.2);
    twist=.92*sin(u+2.9*time);
  }else{
    // 爐料先軋平成寬帶，斜切兩側硬邊。
    cut=vec2(.108*sign(c)*pow(abs(c),.48),.216*sign(s)*pow(abs(s),.44));
    twist=.48*sin(run+.9);
    z=.085*cos(run+1.);
  }
  // 戒圈在第一幕已經收圓。鍛造時只留下金屬的餘勢，不再把圓環扭成看不出戒指的形狀。
  float calm=concept==1?.4:concept==7||concept==8?.5:1.;
  twist*=calm;
  z*=calm;
  r=.94+(r-.94)*calm;
  vec2 profile=mat2(cos(twist),sin(twist),-sin(twist),cos(twist))*cut;
  return vec3(axis(u)*(r+profile.x),z+profile.y);
}

vec3 surfacePoint(float u,float v){
  vec3 p;
  if(concept==1)p=molten(u,v);
  else if(concept==4)p=fired(u,v);
  else if(concept==3)p=drawn(u,v);
  else if(concept==6)p=forged(u,v);
  else p=illustration(u,v);
  if(mirrored)p.z=-p.z;
  if(strike>0.)p=mix(p,worked(u,v),strike);
  return p*vec3(-1.,1.,-1.);
}
void main(){
  // 對應另一側的同一頂點，反轉兩個參數以維持法線方向。
  float u=loop*float(208-gl_VertexID/44)/208.;
  float v=loop*float((44-gl_VertexID%44)%44)/44.;
  originUV=vec3(u,v,sin(v));
  vec3 du=surfacePoint(u+.00063,v)-surfacePoint(u-.00063,v);
  vec3 dv=surfacePoint(u,v+.0001)-surfacePoint(u,v-.0001);
  vec3 n=cross(du,dv);
  vec3 startNormal=dot(n,n)>1.e-23?normalize(n):normal;
  localPosition=mix(surfacePoint(u,v),position,joinShape);
  localNormal=mix(startNormal,normal,joinShape);
  viewPosition=rotation*(localPosition-vec3(0.,focus,0.));
  float w=1.-viewPosition.z/8.;
  gl_Position=vec4(viewPosition.xy*projection+offset*w,-viewPosition.z*.22,w);
}`
