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

// 先讓紙纖維吃進淡墨，再壓下濃墨，最後才由筆腹帶出斷續的金箔。
vec3 wash(vec2 p,float grain){
  vec2 tip=vec2(-.852108,.523366)*.82;
  float r=length(p),theta=atan(p.x,p.y);
  float a=mod(theta+1.02+tau,tau)/tau;
  float wet=smoothstep(.142,.251,time);
  float run=smoothstep(.202,.842,time);
  float lift=smoothstep(.718,1.53,time);
  float turn=smoothstep(1.,2.91,time);
  float px=clamp(length(fwidth(p))*.75,.0015,.014);
  float valley=noise(p*3.4)-.5;
  vec2 thread=p+vec2(valley*.026,valley*.013);
  thread+=vec2(.003,-.004)*(noise(p*19.)-.5);
  float warp=noise(thread*vec2(37.,386.));
  float weft=noise(vec2(dot(thread,vec2(21.,36.)),dot(thread,vec2(-317.,183.))));
  float hair=noise(vec2(dot(thread,vec2(67.,-18.)),dot(thread,vec2(112.,401.))));
  float fibre=warp*.34+weft*.41+hair*.25;
  float fleck=smoothstep(.73,.93,warp)+smoothstep(.77,.98,weft);
  float light=.47+.53*exp(-.96*dot(p+vec2(.43,.29),p+vec2(.43,.29)));
  vec3 sheet=vec3(.296,.316,.316)*light;
  sheet+=.051*valley+.128*(fibre-.5)+.025*grain+.019*(noise(p*33.)-.5);
  sheet+=vec3(.116,.104,.068)*fleck*light;
  float edge=.62*(noise(p*5.1)-.5)+.26*(noise(p*17.)-.5)+.12*(noise(p*65.)-.5);
  float dist=length(p-tip)+.116*edge+.035*(fibre-.5);
  // 毛細滲透的前緣早於主筆。筆鋒位置沿圈前進，筆腹在提起前保留積墨。
  float drift=.162*lift+.059*turn*sin(3.*theta-2.8*time);
  float plume=r-.82-drift+.148*edge+.022*sin(theta*4.-.8);
  // 取到起筆、收筆兩端較短的弧長，避免在極角接縫切出直邊。
  float over=max(0.,min(a-run,1.-a));
  float nib=over*5.15;
  float trail=1.-smoothstep(.017,.121,nib-.131*edge+.092*(fibre-.5));
  float pressure=.076+.114*pow(.5+.5*cos(2.*theta+1.36),2.)+.042*cos(theta-.5);
  float b=max(.067,pressure+.137*edge);
  float bristle=noise(vec2((plume+.09*edge)*106.,a*6.2));
  float bristle2=noise(vec2(257.*(plume+.041*edge),a*12.));
  float broken=.049*(fibre-.5)+.053*(bristle-.5);
  float d=abs(plume)-b-.075*bristle+broken;
  float distanceAlong=min(a,1.-a+.32);
  float spread=sqrt(clamp((time-.16-.43*distanceAlong)*1.7,0.,1.));
  float pool=dist-.219*wet-.024*sin(14.*atan(p.y-tip.y,p.x-tip.x)+edge*14.);
  float soak=min(d+nib*nib*4.1+.29*nib,pool);
  float outer=soak-(.084+.09*fibre+.069*edge)*max(spread,wet*(1.-smoothstep(.1,.42,dist)));
  float halo=1.-smoothstep(-.06,.02,outer);
  float tide=stroke(outer,.001,px*1.4);
  float body=1.-smoothstep(-.009,px*1.2,soak);
  float shin=r-.82-drift+.044*sin(3.*theta+.9)+.038*valley;
  float reed=noise(vec2(77.*shin,2.*sin(theta)+cos(theta)));
  float rake=noise(vec2(188.*shin,4.3*cos(theta)-1.2*sin(theta)));
  float strokes=smoothstep(.57,.77,.74*reed+.26*rake);
  float streak=smoothstep(.41,.78,bristle*.68+bristle2*.32);
  float dry=smoothstep(.12,.98,abs(plume)/(b+.025))*streak;
  float scratch=smoothstep(.63,.87,bristle2+.19*bristle)*smoothstep(.012,.15,abs(plume));
  // 黑墨的濕痕與紙白間保留細乾筆，墨色不因金屬立起而消失。
  vec3 ink=mix(sheet,vec3(.063,.062,.066),wet*halo*(.47+.48*fibre));
  ink*=1.-wet*tide*.31;
  ink=mix(ink,vec3(.009,.011,.016)+.01*fibre,wet*body*(1.-.9*dry));
  ink=mix(ink,sheet,wet*body*max(scratch*(.14+.82*dry),strokes*.8));
  float ridge=plume-.023*sin(3.*theta+.7)+.045*edge;
  float width=.023+.34*b+.027*bristle+.015*reed;
  float leaf=(1.-smoothstep(-px,px,abs(ridge)-width+broken))*trail;
  float puddle=1.-smoothstep(.035,.073,pool+.164*wet+broken);
  float cuts=smoothstep(.48,.76,reed+.18*(rake-.5));
  float gold=wet*max(leaf,puddle)*(1.-.82*scratch)*(1.-.21*lift);
  gold*=1.-.91*cuts*smoothstep(.004,.076,abs(ridge));
  float mineral=clamp(.4+1.35*edge+.42*bristle+.18*grain+.16*cos(3.*theta-1.1*time),0.,1.);
  vec3 foil=mix(vec3(.39,.191,.039),vec3(.986,.835,.52),mineral);
  foil+=vec3(.181,.149,.071)*smoothstep(.64,.87,bristle2);
  ink=mix(ink,foil,gold);
  float split=stroke(plume+.76*b+.015*bristle,.002,px);
  split+=stroke(plume-.83*b+.027*edge,.0018,px)*bristle;
  ink+=vec3(.87,.621,.28)*wet*trail*split*(.47+.43*bristle);
  float shafts=stroke(shin+.072,.0012,px)+stroke(shin+.081,.0017,px);
  shafts+=stroke(shin-.143,.0011,px)+stroke(shin-.132,.001,px);
  ink+=vec3(.57,.42,.22)*wet*trail*shafts*body*smoothstep(.23,.81,reed+.29*bristle);
  vec2 cell=p*23.;
  float seed=hash(floor(cell));
  float dotSize=seed*seed*.147;
  float speck=1.-smoothstep(dotSize*.48,dotSize+.018,length(fract(cell)-.5));
  ink=mix(ink,vec3(.016,.016,.021),speck*step(.855,seed)*wet*halo);
  ink+=vec3(.86,.58,.25)*speck*step(.92,seed)*wet*halo;
  ink+=vec3(.54,.412,.22)*smoothstep(.87,1.,hash(floor(p*251.)))*body*wet*(.23+.68*gold);
  return ink;
}
vec3 plan(vec2 p,float px,float grain){
  // 藍曬紙區分細格、中格和每五格的基準線。圖框與文字由獨立向量層描繪。
  vec2 fine=abs(fract(p*30.+.5)-.5)/30.;
  vec2 grid=abs(fract(p*6.+.5)-.5)/6.;
  vec2 major=abs(fract(p*1.2+.5)-.5)/1.2;
  vec3 paper=vec3(.029,.083,.135)+.015*grain;
  paper+=vec3(.009,.02,.024)*stroke(min(fine.x,fine.y),0.,px)*(1.-smoothstep(.004,.008,px));
  paper+=vec3(.023,.049,.067)*stroke(min(grid.x,grid.y),.04*px,px);
  paper+=vec3(.032,.064,.079)*stroke(min(major.x,major.y),.15*px,px);
  paper+=vec3(.017,.021,.027)*(noise(p*vec2(159.,28.))-.5);
  paper+=.022*(noise(p*1.8)-.5);
  return paper;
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
