// 新案只沿用既有戒圈的參數網格，無第二套戒指。截面角 v 正向朝鏡面下方。
export const originVertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
uniform mat3 rotation;
uniform vec2 projection, offset;
uniform float focus, strike, time;
out vec3 localPosition, localNormal, viewPosition;
uniform int concept;
uniform float joinShape, fall, impact, spread, sweep, gauge;
uniform bool mirrored;
out vec3 originUV;
const float loop=6.283185307;
vec2 axis(float a){return vec2(sin(a),cos(a));}

vec3 molten(float u,float v){
  float lower=sin(v), face=max(.0,cos(v));
  // 肚腹沉在下端，細頸在下降時稍微縮短，落點固定在 z=0。
  float neck=pow(max(-lower,0.),4.);
  float r=.202*face*(1.+.32*lower)*(1.+.048*fall);
  float z=.237*(lower-1.)-.145*neck*(1.-.74*fall)-.667*(1.-fall);
  float wave=sin(3.14159265*spread);
  float scallop=.54+.29*sin(9.*u+.67)+.17*cos(5.*u);
  float lip=pow(.5+.5*cos(v-.32),4.);
  float radius=.218+.59*spread;
  float width=.205-.124*smoothstep(0.,.62,spread)+.026*spread;
  float bulge=wave*scallop;
  float edge=radius+width*cos(v)+.027*bulge*lip;
  float surface=(.023+.075*spread*spread)*(lower-1.)-.113*bulge*lip;
  surface+=.022*wave*sin(3.*u)*sin(v);
  return vec3(axis(u)*mix(r,edge,impact),mix(z,surface,impact)+.102*smoothstep(.8,1.1,time));
}

// 金絲尚未纏入圓周的長度沿切線放出。端點、切線和截面一起運動。
vec3 drawn(float u,float v,bool wire){
  float closed=smoothstep(.87,1.04,time);
  // 首尾各留一圈頂點收成實心金絲斷面，合攏後恢復同一組環帶參數。
  float s=wire?mix(clamp((u-.026)*loop/(loop-.052),0.,loop),u,closed):u;
  float a=min(s,sweep), tail=max(s-sweep,0.);
  vec2 radial=axis(a), tangent=vec2(radial.y,-radial.x);
  float along=clamp(u/max(.001,sweep),0.,1.);
  float nib=mix(.29+.78*pow(max(0.,sin(3.14159*along)),.67),1.,closed);
  float taper=mix(smoothstep(0.,.055,sweep-u),1.,closed);
  float cap=mix(smoothstep(0.,.028,min(u,loop-u)),1.,closed);
  float thickness=wire?gauge*cap:gauge*nib*taper;
  float bend=wire?.16*(1.-closed):0.;
  float r=.82+thickness*cos(v);
  float z=thickness*sin(v)*(wire?.84:1.19)+bend*(a/loop-.5);
  vec2 p=radial*r;
  if(wire){
    p+=tangent*tail;
    z+=bend*(tail/loop+.068*tail*tail);
  }
  return vec3(p,z);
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

// 四種鍛面始終保留內孔。先扭轉徑向截面，最後才把整圈嵌回原始戒身頂點。
vec3 worked(float u,float v){
  float c=cos(v), s=sin(v);
  float run=2.*u-2.8*time;
  float r=.94, z=0., twist=0.;
  vec2 cut;
  if(concept==1){
    // 金滴的液冠逐漸平復，留下三段起伏的圓肩。
    float swell=sin(3.*u+time*3.1);
    r+=.028*swell;
    z=.108*cos(run)+.038*swell;
    cut=vec2(.13*c,.177*s)*(1.+.19*swell);
    twist=.83*sin(run+.51);
  }else if(concept==2){
    // 沿金絲的拉伸方向軋出兩條相連的脊線。
    float groove=1.-.235*pow(abs(c),8.);
    cut=vec2(.071*c*groove,.133*s);
    z=.062*sin(run-.4);
    twist=1.17*sin(3.*u-3.3*time);
  }else if(concept==3){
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
  vec2 profile=mat2(cos(twist),sin(twist),-sin(twist),cos(twist))*cut;
  return vec3(axis(u)*(r+profile.x),z+profile.y);
}

vec3 surfacePoint(float u,float v){
  vec3 p;
  if(concept==1)p=molten(u,v);
  else if(concept==4)p=fired(u,v);
  else p=drawn(u,v,concept==2);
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
