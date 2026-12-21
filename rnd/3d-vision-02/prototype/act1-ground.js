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
  float wet=smoothstep(.176,.346,time);
  float run=smoothstep(.208,.841,time);
  float r=length(p);
  float a=mod(atan(p.x,p.y)+1.02+tau,tau)/tau;
  float lift=smoothstep(.77,1.6,time);
  float turn=smoothstep(1.,2.91,time);
  a=fract(a-.13*turn+1.);
  float edge=noise(p*5.+.26*time)*.58+noise(p*19.)*.26+noise(p*68.)*.16-.50;
  float plume=r-.82-.25*lift-.089*turn*sin(3.*atan(p.y,p.x)-3.*time)+.18*edge+.031*sin(4.*atan(p.y,p.x)+.74);
  float trail=1.-smoothstep(run-.055,run+.032,a+.009*edge);
  float bristle=noise(vec2(plume*193.,a*8.5+edge*.72));
  float b=.068+.097*pow(.5+.5*cos(9.*a-.77),2.)+.032*edge+.026*bristle;
  float width=abs(plume)-b;
  float line=trail*(1.-smoothstep(-.049,.029,width+.062*(bristle-.48)));
  float dist=length(p-tip)+.113*edge;
  float pool=1.-smoothstep(.118*wet,.236*wet+.033,dist);
  // 筆尖著紙先積墨，濕潤的墨暈先於金粉沿紙絲擴張。
  float flower=sin(9.*atan(p.y-tip.y,p.x-tip.x)+edge*12.);
  float margin=dist+.023*flower*wet-.045*edge;
  float rim=stroke(margin-.235*wet,.003,.019)*wet*(1.-smoothstep(.345,.6,time));
  float base=wet*max(line,pool);
  float bleed=wet*max(trail*exp(-abs(plume)*4.9),exp(-3.97*dist));
  // 纖維有長短與方向，濕墨前緣沿纖維滲開。所有顆粒都固定在紙面。
  vec2 curl=p+vec2(.014,.021)*edge;
  float fiber=noise(curl*vec2(16.,218.)+edge*2.);
  float longFiber=noise(vec2(dot(curl,vec2(.81,.59))*47.,dot(curl,vec2(-.59,.81))*461.));
  float thread=clamp((fiber+.61*longFiber-.59)*1.8,0.,1.);
  float soak=sqrt(clamp((time-.212-.497*a)*1.55,0.,1.));
  float capillary=trail*wet*(1.-smoothstep(-.021,.037,width-soak*(.033+.079*thread)));
  float fray=noise(vec2(plume*317.+edge*4.7,a*16.));
  float voids=smoothstep(.51,.82,fray+.24*bristle)*smoothstep(.012,.081,abs(plume));
  base=clamp(base+.23*capillary*thread,0.,1.)*(1.-.95*voids);
  base*=1.-.67*lift;
  bleed*=1.-.5*lift;
  vec3 paper=vec3(.068,.082,.089)*(.88+.77*edge+.29*fiber)+.027*grain+.021*(longFiber-.52);
  paper+=vec3(.044,.035,.013)*smoothstep(.72,.976,longFiber)*fiber;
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
  ink+=vec3(.142,.081,.036)*capillary*thread*(1.-.72*lift);
  ink+=vec3(.64,.488,.235)*smoothstep(.92,1.,hash(floor(p*297.)))*base;
  ink*=1.-.62*voids*capillary;
  ink+=vec3(.43,.31,.18)*rim*(.2+.8*thread);
  return ink;
}
vec3 plan(vec2 p,float px,float grain){
  vec2 grid=abs(fract(p*6.+.5)-.5)/6.;
  vec2 major=abs(fract(p*1.5+.5)-.5)/1.5;
  float net=stroke(min(grid.x,grid.y),.01*px,px)+.85*stroke(min(major.x,major.y),.08*px,px);
  vec3 page=vec3(.029,.065,.104)+vec3(.024,.038,.053)*net+.012*grain;
  page+=vec3(.011,.014,.019)*(noise(p*vec2(159.,28.))-.5);
  float guide=0.,draw=0.;
  float r=length(p);
  float run=smoothstep(-.22,.62,time);
  float opening=smoothstep(1.19,2.53,time);
  float rim=atan(p.x,p.y)/tau+.5;
  // 內圍分度依參數角排布。標的是相對尺寸 D、W 與剖切 A，沒有假造商品數字。
  float teeth=abs(fract(rim*72.+.5)-.5);
  float majorTick=1.-step(.5,abs(fract(rim*12.+.5)-.5)*6.);
  float lengthTick=.025+.036*majorTick;
  draw+=stroke(teeth*r*tau/72.,0.,px*.82)*step(.675-lengthTick,r)*step(r,.675)
    *smoothstep(.06,.28,time-.32*rim);
  guide+=stroke(r-.675,0.,px*.84)*.61*run;
  vec2 dim=p-vec2(0.,1.055);
  // 直徑符號和 D，筆畫按各自的端點繪製。
  float diameter=stroke(length(dim+vec2(.054,0.))-.035,px*.33,px);
  diameter+=segment(dim,vec2(-.09,-.056),vec2(-.018,.056),px*1.25);
  diameter+=segment(dim,vec2(.012,-.047),vec2(.012,.047),px*1.2);
  diameter+=stroke(length(vec2(max(dim.x-.038,0.),dim.y))-.047,0.,px*1.32)*step(.012,dim.x);
  draw+=diameter*smoothstep(.075,.341,time);
  guide+=stroke(p.x,0.,px)*step(abs(p.y),1.084)+stroke(p.y,0.,px)*step(abs(p.x),1.08);
  guide+=stroke(r-.82,.06*px,px)*step(.4,fract(atan(p.y,p.x)*12.));
  // 兩道延長線、一條外徑標線，線端留有機械製圖的斜切口。
  vec2 a=vec2(abs(p.x),p.y);
  draw+=segment(a,vec2(.918,.06),vec2(.918,1.135),px);
  draw+=segment(a,vec2(.132,1.05),vec2(.984,1.05),px);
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
  // 剖面寬度 W 和一對 A 剖切標，窄螢幕改放在戒圈下方。
  vec2 letter=vec2(abs(d.x),d.y+.44);
  float widthTag=segment(letter,vec2(.055,.042),vec2(.025,-.042),px*1.25);
  widthTag+=segment(letter,vec2(.025,-.042),vec2(.0,.018),px*1.25);
  vec2 tag=vec2(abs(abs(p.x)-1.125),p.y);
  float sectionTag=segment(tag,vec2(.034,-.045),vec2(.0,.045),px*1.26);
  sectionTag+=segment(tag,vec2(.019,-.012),vec2(0.,-.012),px);
  detail+=under+widthTag+sectionTag;
  detail+=segment(a,vec2(.98,.028),vec2(1.036,0.),px)
         +segment(a,vec2(.98,-.028),vec2(1.036,0.),px);
  vec2 start=phone?vec2(.65,-.65):vec2(.65,.65);
  vec2 bend=phone?vec2(.81,-1.406):vec2(1.08,.3);
  detail+=segment(p,start,bend,px)+segment(p,bend,section+(phone?vec2(.26,0.):vec2(-.23,.3)),px);
  draw+=detail*smoothstep(.06,.423,time-.16*d.y);
  float paperToMetal=smoothstep(1.15,2.6,time);
  vec2 cut=p/(1.+opening*.34);
  float guideRing=stroke(length(cut)-1.2,.12*px,px)*step(.22,fract(atan(cut.x,cut.y)*8.));
  // 三張不同深度的紙面，依次從鏡頭外緣退出。
  guide+=guideRing*opening*.78;
  float rail=stroke(abs(cut.x)-.41,0.,px)*step(.12,cut.y)*step(cut.y,1.72);
  guide+=rail*opening*1.33;
  draw*=1.-.34*paperToMetal;
  float pressure=noise(p*207.);
  draw*=.71+.29*pressure;
  // 下筆的兩次壓痕只有很近才可見。
  float shadow=stroke(a.x-.927+.002*pressure,0.,px*.82)*step(.07,a.y)*step(a.y,1.14);
  shadow+=stroke(a.y-1.061+.003*pressure,0.,px*.87)*step(.152,a.x)*step(a.x,1.);
  draw+=.24*pressure*shadow*run;
  vec3 gold=vec3(.88,.674,.382);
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
  if(concept==7){
    vec2 scroll=mix(p,q*vec2(1.,.88),smoothstep(1.09,2.46,time));
    paper=wash(scroll,grain);
  }
  else if(concept==8){
    float travel=smoothstep(1.16,2.58,time);
    vec2 plane=mix(p,q,travel*.41)/(1.+1.41*travel+1.7*smoothstep(2.24,2.86,time));
    plane.y+=.19*travel;
    paper=plan(plane,px/(1.+1.41*travel+1.7*smoothstep(2.24,2.86,time)),grain);
  }
  else if(concept==9){
    vec2 arc=uv-.5;
    float space=exp(-4.*length(arc*vec2(.85,1.3)));
    paper=vec3(.015,.018,.034)+vec3(.04,.059,.098)*space+.006*grain;
  }else{
    // 接觸時只有貼近地面的金色倒光，沒有全畫面亮度脈衝。
    float soft=smoothstep(.399,.487,time)*(1.-smoothstep(.48,.738,time));
    float skim=exp(-abs(q.y)*71.-abs(q.x)*2.9);
    float age=max(.0,time-.46);
    // 掠射角下的三道液脊，有明暗兩面，隨接觸面展寬衰減。
    vec2 plane=vec2(q.x,q.y*4.);
    float r=length(plane);
    float wave=r-1.58*sqrt(age+.0001);
    float bands=0.;
    for(int i=0;i<3;i++){
      float k=float(i);
      float angle=atan(plane.y,plane.x);
      float crest=sin(angle*7.+k+age*4.)*.012+sin(angle*4.+1.8*k-age*6.)*.017;
      float delta=wave+.097*k+crest;
      float lip=exp(-119.*abs(delta))+.22*exp(-37.*abs(delta+.023));
      float rake=.065+.78*pow(abs(cos(angle*2.6-k*.49+age*.91)),4.);
      bands+=(.83-.136*k)*lip*rake*smoothstep(.012+k*.022,.064+k*.022,age);
    }
    float shine=bands*(.25+.75*pow(abs(plane.x)/(r+.001),3.));
    shine*=smoothstep(0.,.094,age)*(1.-smoothstep(.137,.621,age));
    paper=vec3(.012,.009,.006)+soft*vec3(.41,.221,.05)*skim+vec3(.88,.655,.28)*shine;
    float caustic=exp(-8.*abs(r-.46))*exp(-15.*abs(q.y+.035));
    paper+=caustic*smoothstep(.0,.17,age)*(1.-smoothstep(.28,.58,age))*vec3(.11,.058,.019);
  }
  color=vec4(paper*(1.-.42*smoothstep(.23,.68,length(uv-.5))),1.);
}`
