// 以頂點編號作為固定種子。每粒金屑在三維空間有獨立的半徑、轉速、景深與歸位時間。
import { liquid } from './liquid.js'
export const grainsVertex=`#version 300 es
precision highp float;
uniform vec2 projection,offset;
uniform mat3 rotation;
uniform float time,bend,age,density;
uniform int concept;
out vec4 tint;
out vec2 basis;
out float sharp;
${liquid}
float seed(float n){
  vec3 v=fract(vec3(n)*vec3(.1031,.1030,.0973));
  v+=dot(v,v.yzx+33.33);
  return fract((v.x+v.y)*v.z);
}
void main(){
  float i=float(gl_VertexID)+1.;
  float group=concept==1?mod(i-1.,9.)+1.:i;
  float a=seed(31.*group),b=seed(5.*group),c=seed(7.*group),d=seed(53.*group);
  vec3 p;
  float size,opacity,direction;
  if(concept==1){
    // 從冠緣飛出的微滴沿短拋物線回落，同一條路徑在鏡面下方作倒影。
    float start=.596+.049*c;
    float flight=clamp((time-start)/(.227+.083*d),0.,1.);
    float alpha=6.2831853*(group-1.)/9.;
    float u=alpha;
    for(int j=0;j<4;j++)u=alpha-(.71*sin(3.*u)+.37*cos(5.*u))/9.;
    vec2 source=crownProfile(u,-1.07,start);
    float height=-source.y*(1.-flight)+.099*flight+4.*flight*(1.-flight)*(.173+.169*a);
    float radius=mix(source.x,.775+.07*b,flight);
    u+=(b-.5)*flight*.25;
    p=vec3(sin(u)*radius,cos(u)*radius,-height);
    float show=smoothstep(0.,.092,flight)*(1.-smoothstep(.878,1.,flight));
    opacity=show;
    if(i>9.){p.z*=-1.;opacity*=.23*(1.-smoothstep(.71,.97,time));}
    size=(6.8+8.5*b)*show;
    sharp=.87;
    direction=0.;
  }else if(concept==6){
    float dt=max(0.,age)*2.25;
    float s=a<.5?-1.:1.;
    float vx=s*(.72+2.18*b), vy=.52+3.36*c;
    p=vec3(s*(.141+.083*d)+vx*dt,-.10-.605*bend+vy*dt-6.5*dt*dt,.12+dt*(d-.28));
    opacity=smoothstep(0.,.026,dt)*(1.-smoothstep(.17,.51,dt+.09*b));
    direction=atan(vy-13.*dt,vx);
    size=5.8+9.2*d;
    sharp=.9;
  }else{
    float phi=6.2831853*a;
    float arm=2.0943951*mod(i,3.)+5.41*pow(b,1.33)+.18*(a-.5);
    float pack=smoothstep(-.13+.29*b,.71+.338*c,time);
    float theta=mix(arm,phi,step(.79,c))-.87*time+.83*(1.-pack)+.23*pack*sin(phi);
    float orbit=mix(.84+1.98*pow(b,1.5),.82,pack);
    float shell=.098*(1.-smoothstep(.72,1.12,time))+.041;
    orbit+=(d-.5)*(shell+.17*(1.-pack));
    float depth=(c-.41)*((.57+1.42*step(.79,c))*(1.-pack)+.14)+.095*sin(arm*2.)*(1.-pack);
    p=vec3(sin(theta)*orbit,cos(theta)*orbit,depth);
    direction=-theta;
    float nearPlane=1.-smoothstep(.18,1.28,abs(depth));
    sharp=.42+.58*nearPlane;
    size=(1.72+2.58*pow(d,4.)+1.48*(1.-nearPlane))*(.91+.26*c);
    opacity=(.34+.66*nearPlane)*(.73+.27*b)*(1.-smoothstep(.784,1.154,time+.096*d));
  }
  vec3 v=rotation*(p*vec3(-1.,1.,-1.));
  float w=1.-v.z/8.;
  gl_Position=vec4(v.xy*projection+w*offset,-v.z*.22,w);
  gl_PointSize=max(1.35,density*size/w);
  basis=vec2(cos(direction),sin(direction));
  vec3 gold=mix(vec3(1.,.442,.081),vec3(1.,.908,.66),d);
  tint=vec4(gold,opacity);
}`
export const grainsFragment=`#version 300 es
precision highp float;
uniform highp int concept;
in vec4 tint;
in vec2 basis;
in float sharp;
out vec4 color;
void main(){
  vec2 q=(gl_PointCoord-.5)*vec2(2.,-2.);
  if(concept==6)q=vec2(dot(q,basis),3.7*dot(q,vec2(-basis.y,basis.x)));
  float body=1.-smoothstep(.22*sharp,1.,length(q));
  if(concept==1){
    vec3 glint=mix(vec3(.269,.108,.015),vec3(1.,.784,.302),smoothstep(.12,.88,length(q)));
    glint+=vec3(.91,.75,.33)*exp(-8.*length(q-vec2(-.29,.35)));
    glint+=vec3(.89,.636,.28)*(1.-smoothstep(.12,.36,abs(q.x+.29*q.y)));
    color=vec4(glint,tint.a*(1.-smoothstep(.74,1.,length(q))));
  }else color=vec4(tint.rgb,tint.a*body);
}`
