// 背景取樣射線指向兩層不同深度的鑽石冠部。外層跟著鏡頭慢轉，內層收光。
export const screen = `#version 300 es
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(p*2.-1.,.999,1.);
}`

export const scenery = `#version 300 es
precision highp float;
uniform vec2 resolution, anchor;
uniform float time, gravity, temple, veil, beat, converge, startRadius;
uniform bool phone, original, economy;
out vec4 color;
const float pi=3.14159265;
mat2 turn(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
float line(float x,float w){return w/(abs(x)+w);}
float noise(vec2 p){
  vec3 q=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
// 一束斜穿暗室的金箔。折射造成的兩條焦散分支在熔滴背後相接。
vec3 fold(vec2 p,float t){
  vec2 q=turn(phone?-.88:-.32)*p;
  float r=length(q);
  float f=1.-.67*startRadius*startRadius/(.013+r*r);
  vec2 k=q*f;
  float a=k.y+.053*sin(5.*k.x+.86*t)-.045*sin(k.x*2.-.86*t)-.037;
  float width=.051+.061*cos(3.7*k.x+.92*t)+.025*sin(8.*k.x-t);
  float b=a-width;
  float fine=sin(480.*b+6.*sin(44.*b-.5*t)+2.*sin(55.*a+1.2*t));
  float waves=.5+.5*sin(119.*a+4.*sin(38.*b)+.3*t);
  float feather=exp(-13.*abs(a))*(.14+.34*waves+.12*fine);
  float fire=line(b,.0022)+.62*line(a,.0015)+.36*line(b-.017,.00065);
  float curls=line(a+.045*sin(k.x*6.+t)-.086,.00075)+.7*line(a+width*.78,.0006);
  vec3 light=vec3(.81,.365,.088)*(feather+.73*fire+.43*curls);
  light+=vec3(.65,.45,.24)*pow(max(0.,fire),2.)+vec3(.3,.12,.024)*exp(-6.*abs(a));
  return light*(1.-smoothstep(.18,1.45,r)*.84);
}
// 以八邊桌面與十六腰稜的交點構成非等寬三角面，模擬沿切面推移的倒影。
vec3 pavilion(vec2 p,float angle,float level,float t){
  float sector=pi/4.;
  float theta=atan(p.y,p.x)+angle;
  float j=floor(theta/sector+.5);
  float side=theta-sector*j;
  vec2 q=length(p)*vec2(cos(side),sin(side));
  float signY=sign(q.y);
  float id=j+level*17.+signY*.18;
  float tilt=.5+.5*sin(id*19.87+level);
  float spread=.72+.25*cos(j*2.1+level*.5);
  float crown=(.26+.085*level+.086*tilt)*spread*(1.-.48*converge);
  float u=q.x/crown;
  float v=abs(q.y)/crown;
  float d=v-.414214*(1.45-u)*.81;
  float e=v-.414214*(u-.37)*1.62;
  float h=v-.414214*u;
  float cut=min(min(abs(d),abs(e)),min(abs(h),abs(u-1.)));
  float edge=min(cut,abs(v));
  float facet=step(0.,d)+3.*step(e,0.)+5.*step(1.,u);
  float mirror=sin(16.73*id+12.69*facet);
  float normal=mirror*.93+t*.087+angle*1.5;
  vec3 n=normalize(vec3(cos(normal*4.),sin(normal*4.),.31+tilt));
  vec3 ray=reflect(normalize(vec3(p,-.84-.34*level)),n);
  float light=ray.x+.58*ray.y+.29*ray.z;
  float band=.5+.5*sin(9.*light+mirror*4.);
  float gate=smoothstep(.43,.95,u+.62*v);
  float mask=smoothstep(.21,.52,length(p)*2.+.22*converge);
  float ridge=exp(-edge*92.)*.13+exp(-edge*15.)*.038;
  float beam=line(light-.17,.026)*.53+line(light+.68,.013)*.42;
  float streak=pow(band,6.)*.105+.033*band+.016;
  vec3 silver=mix(vec3(.32,.43,.59),vec3(1.,.865,.68),.5+.5*mirror);
  vec3 c=silver*(streak+beam+ridge)*(.51+.49*tilt);
  c+=vec3(.93,.79,.61)*line(d,.002)*(.24+.32*tilt);
  // 光譜只在反射板邊緣分色，寬度隨夾角與景深改變。
  float edgeLight=(light-.17)*(.8+tilt);
  vec3 fire=exp(-abs(vec3(edgeLight)+vec3(-.022,0.,.024))*44.);
  c+=fire*.085*(.18+.82*converge);
  c+=vec3(.64,.71,.9)*line(h,.0018)*(.26+beat*.57);
  return c*gate*mask;
}
void main(){
  vec2 uv=gl_FragCoord.xy/resolution;
  vec2 p=(uv-.5)*resolution/min(resolution.x,resolution.y);
  vec2 jewel=(uv-anchor)*resolution/min(resolution.x,resolution.y);
  float r=length(p);
  float grain=noise(gl_FragCoord.xy)-.5;
  vec3 light=vec3(.034,.03,.026);
  vec2 room=p+vec2(phone?0.:.28,phone?-.22:.01);
  light+=vec3(.112,.088,.06)*exp(-2.1*dot(room,room));
  light+=vec3(.039,.031,.025)*exp(-5.*abs(room.x-.37*room.y+.33));
  if(gravity>0.){
    light+=gravity*(fold(p,time)+vec3(.21,.075,.013)*exp(-5.*r));
  }
  if(temple>0.){
    vec2 star=jewel+vec2(.023*sin(time),.013*cos(time));
    float a=.21*time+.23*converge;
    vec3 faces=pavilion(star,a,0.,time);
    if(!economy)faces+=pavilion(star*1.3,-a*.65,1.,time)*.48;
    float power=.55+.24*converge+.18*beat;
    light+=faces*power*temple;
    light+=vec3(.1,.124,.18)*temple*exp(-length(star)*3.);
    light+=vec3(.18,.13,.079)*beat*exp(-length(star)*4.);
  }
  if(veil>0.){
    vec2 k=turn(.38-.27*time)*p;
    float d=k.y+.15*sin(4.*k.x+time*1.5)+.45*sin(1.4*k.x-time);
    float silk=line(d,.0025)+.29*line(d+.055*sin(k.x*8.+time*2.),.001);
    light+=veil*vec3(.53,.37,.185)*(silk+.15*exp(-abs(d)*12.));
  }
  float fade=smoothstep(.0,.14,min(uv.y,1.-uv.y));
  float vignette=1.-.43*smoothstep(.24,1.04,r);
  vec3 mapped=1.-exp(-light*vignette);
  color=vec4(mix(vec3(.035,.031,.027),mapped+grain*.021,fade),1.);
}`

// 兩道非對稱的刻面星芒以寶石表面頂點投影定位，僅在落座瞬間相遇。
export const glints = `#version 300 es
precision highp float;
uniform vec2 resolution, gemA, gemB;
uniform float flash, span, tilt;
out vec4 color;
float ray(vec2 p,float a,float width){
  vec2 q=mat2(cos(a),-sin(a),sin(a),cos(a))*p;
  float x=abs(q.x);
  float w=width*pow(max(0.,1.-x),3.)+.003;
  return (1.-smoothstep(.0,w,abs(q.y)))*max(0.,1.-x);
}
float flare(vec2 p,float a){
  return ray(p,a,.059)+ray(p*.82,a+1.5708,.044)+
    .59*ray(p*2.2,a+.7854,.052)+.59*ray(p*2.2,a-.7854,.052)+.66*exp(-length(p)*8.);
}
void main(){
  vec2 q=gl_FragCoord.xy;
  float a=flare((q-gemA*resolution)/span,tilt);
  float b=flare((q-gemB*resolution)/(span*.57),tilt-.32);
  float alpha=min(1.,(a+b*.76)*flash);
  color=vec4(1.,.975,.897,alpha);
}`
