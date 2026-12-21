// 紙面與製圖平面共用戒圈的投影。從畫素反算交點，鏡頭推近時筆跡不會滑開。
export const groundFragment=`#version 300 es
precision highp float;
uniform vec2 resolution, projection, offset;
uniform mat3 rotation;
uniform float time;
uniform int concept;
uniform bool phone;
out vec4 color;
const float tau=6.283185307;
float hash(vec2 p){
  vec3 a=fract(p.xyx*vec3(.1031,.11369,.13787));
  a+=dot(a,a.yzx+19.19);
  return fract((a.x+a.y)*a.z);
}
float noise(vec2 p){
  vec2 f=fract(p),i=floor(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
             mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);
}
float stroke(float x,float w,float aa){
  return 1.-smoothstep(w,w+aa,abs(x));
}
float segment(vec2 p,vec2 a,vec2 b,float px){
  vec2 d=b-a;
  float k=clamp(dot(p-a,d)/max(dot(d,d),.00001),0.,1.);
  return stroke(length(p-a-d*k),.18*px,px);
}

vec3 wash(vec2 p,float grain){
  vec2 tip=vec2(-.852108,.523366)*.82;
  float wet=smoothstep(.208,.48,time);
  float run=smoothstep(.208,.841,time);
  float r=length(p);
  float a=mod(atan(p.x,p.y)+1.02+tau,tau)/tau;
  float edge=noise(p*5.+.26*time)*.58+noise(p*19.)*.26+noise(p*68.)*.16-.50;
  float plume=r-.82+.18*edge+.031*sin(4.*atan(p.y,p.x)+.74);
  float trail=1.-smoothstep(run-.055,run+.032,a+.009*edge);
  float bristle=noise(vec2(plume*193.,a*8.5+edge*.72));
  float b=.068+.097*pow(.5+.5*cos(9.*a-.77),2.)+.032*edge+.026*bristle;
  float width=abs(plume)-b;
  float line=trail*(1.-smoothstep(-.049,.029,width+.062*(bristle-.48)));
  float dist=length(p-tip)+.113*edge;
  float pool=1.-smoothstep(.068*wet,.205*wet+.017,dist);
  float base=wet*max(line,pool);
  float bleed=wet*max(trail*exp(-abs(plume)*4.9),exp(-3.97*dist));
  float fiber=noise(p*vec2(16.,218.)+edge*2.);
  vec3 paper=vec3(.068,.082,.089)*(.88+.77*edge+.29*fiber)+.027*grain;
  vec3 ink=mix(paper,vec3(.012,.015,.019),clamp(bleed*2.1,0.,1.));
  ink+=vec3(.32,.214,.116)*bleed*(.53+1.7*edge+grain*.23);
  float mineral=clamp(.45+.31*bristle+edge+.31*grain+.22*sin(a*15.+time*3.),0.,1.);
  vec3 foil=mix(vec3(.25,.116,.032),vec3(.96,.812,.524),mineral);
  ink=mix(ink,foil,base*(.7+.27*bristle));
  ink+=vec3(.55,.41,.19)*base*smoothstep(.84,.99,bristle+.19*grain);
  float dry=stroke(plume+.75*b+.019*bristle,.004,.009);
  ink+=vec3(.56,.4,.23)*dry*trail*wet;
  float hairs=noise(vec2(94.*(plume+.07*edge),a*3.6));
  ink*=1.-.58*trail*wet*smoothstep(.53,.87,hairs)*smoothstep(.012,.122,abs(plume));
  ink+=vec3(.34,.23,.098)*wet*trail*stroke(plume-b*.94+.023*hairs,.003,.012)*hairs;
  // 紙上飛白和滲向外緣的小墨點。靜態纖維跟著筆鋒濕潤，沒有逐格亂數。
  vec2 cell=p*26.;
  float seed=hash(floor(cell));
  float fleck=1.-smoothstep(.025,.21*seed+.035,length(fract(cell)-.5));
  ink+=vec3(.88,.61,.26)*fleck*step(.833,seed)*bleed;
  return ink;
}
vec3 plan(vec2 p,float px,float grain){
  vec2 grid=abs(fract(p*6.+.5)-.5)/6.;
  vec2 major=abs(fract(p*1.5+.5)-.5)/1.5;
  float net=stroke(min(grid.x,grid.y),.01*px,px)+.85*stroke(min(major.x,major.y),.08*px,px);
  vec3 page=vec3(.029,.065,.104)+vec3(.024,.038,.053)*net+.006*grain;
  float guide=0.,draw=0.;
  float r=length(p);
  float run=smoothstep(-.22,.62,time);
  guide+=stroke(p.x,0.,px)*step(abs(p.y),1.084)+stroke(p.y,0.,px)*step(abs(p.x),1.08);
  guide+=stroke(r-.82,.06*px,px)*step(.4,fract(atan(p.y,p.x)*12.));
  // 兩道延長線、一條外徑標線，線端留有機械製圖的斜切口。
  vec2 a=vec2(abs(p.x),p.y);
  draw+=segment(a,vec2(.918,.06),vec2(.918,1.135),px);
  draw+=segment(a,vec2(0.,1.05),vec2(.984,1.05),px);
  draw+=segment(a,vec2(.875,.997),vec2(.961,1.103),px*1.42);
  draw*=smoothstep(-.12,.18,time);
  vec2 section=phone?vec2(.0,-1.403):vec2(1.633,-.012);
  vec2 d=p-section;
  float box=length(max(abs(d)-vec2(.108,.21),vec2(0.)))-.066;
  float detail=stroke(box,.37*px,px);
  detail+=stroke(d.x,0.,px)*step(abs(d.y),.362);
  detail+=stroke(d.y,0.,px)*step(abs(d.x),.247);
  detail+=step(box,0.)*stroke((fract((d.x+d.y)*18.+.5)-.5)/18.,.01*px,px);
  float under=segment(d,vec2(-.175,-.348),vec2(.175,-.348),px);
  under+=segment(abs(d.x)*vec2(1.,0.)+vec2(0.,d.y),vec2(.175,-.3),vec2(.175,-.382),px);
  detail+=under;
  vec2 start=phone?vec2(.65,-.65):vec2(.65,.65);
  vec2 bend=phone?vec2(.81,-1.406):vec2(1.08,.3);
  detail+=segment(p,start,bend,px)+segment(p,bend,section+(phone?vec2(.26,0.):vec2(-.23,.3)),px);
  draw+=detail*smoothstep(.06,.423,time-.16*d.y);
  vec3 gold=vec3(.82,.61,.318);
  return page+vec3(.105,.19,.24)*guide+gold*min(1.,draw)*(.68+.32*run);
}
void main(){
  vec2 uv=gl_FragCoord.xy/resolution;
  vec2 q=(uv*2.-1.-offset)/projection;
  vec3 eye=transpose(rotation)*vec3(0.,0.,8.);
  vec3 ray=transpose(rotation)*vec3(q,-8.);
  vec2 p=(eye-ray*(eye.z/ray.z)).xy*vec2(-1.,1.);
  float grain=hash(gl_FragCoord.xy)-.5;
  float px=2./(resolution.x*projection.x);
  vec3 paper;
  if(concept==7)paper=wash(p,grain);
  else if(concept==8)paper=plan(p,px,grain);
  else if(concept==9){
    vec2 arc=uv-.5;
    float space=exp(-4.*length(arc*vec2(.85,1.3)));
    paper=vec3(.015,.018,.034)+vec3(.04,.059,.098)*space+.006*grain;
  }else{
    // 接觸時只有貼近地面的金色倒光，沒有全畫面亮度脈衝。
    float soft=smoothstep(.399,.487,time)*(1.-smoothstep(.48,.738,time));
    float skim=exp(-abs(q.y)*71.-abs(q.x)*2.9);
    paper=vec3(.012,.009,.006)+soft*vec3(.41,.221,.05)*skim;
  }
  color=vec4(paper*(1.-.42*smoothstep(.23,.68,length(uv-.5))),1.);
}`
