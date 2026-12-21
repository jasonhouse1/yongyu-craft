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

// 濕墨沿著纖維先滲開。筆腹積墨，筆鋒挑出紙白，金只留在部分隆起的鋒線。
vec3 wash(vec2 p,float grain){
  vec2 tip=vec2(-.852108,.523366)*.82;
  float r=length(p),theta=atan(p.x,p.y);
  float a=mod(theta+1.02+tau,tau)/tau;
  float wet=smoothstep(.117,.242,time);
  float run=smoothstep(.199,.84,time);
  float lift=smoothstep(.718,1.62,time);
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
  float light=.3+.70*exp(-.67*dot(p+vec2(.21,.13),p+vec2(.21,.13)));
  vec3 sheet=vec3(.675,.636,.552)*light*(1.-.44*lift);
  sheet+=.076*valley+.119*(fibre-.5)+.032*grain+.037*(noise(p*33.)-.5);
  sheet+=vec3(.122,.104,.068)*fleck*light;
  float cloud=noise(p*5.1)-.5;
  float bark=noise(p*18.6)-.5;
  float edge=.58*cloud+.27*bark+.15*(noise(p*68.)-.5);
  float dist=length(p-tip)+.091*edge+.054*(fibre-.5);
  float drift=.174*lift+.063*turn*sin(3.*theta-2.8*time);
  // 弧長延伸到兩頭的筆尖。行筆時壓力由重到輕，末段向內收鋒。
  float plume=r-.82-drift+.102*edge+.04*sin(theta*4.-.8)+.053*sin(theta+.62);
  float nib=max(0.,min(a-run,1.-a))*5.15;
  float pressure=.116+.099*cos(2.*theta+1.28)+.054*cos(theta-.55);
  float b=max(.046,pressure+.124*edge+.034);
  float bristle=noise(vec2((plume+.035*edge)*86.,a*6.2));
  float broken=.055*(fibre-.5)+.07*(bristle-.5);
  float d=abs(plume)-b-.034*bristle+broken;
  float age=max(0.,time-.159-.49*min(a,(1.-a)*3.7));
  float bloom=sqrt(clamp(age*2.4,0.,1.));
  float haloSpeed=sqrt(clamp(age*.98,0.,1.));
  float pool=dist-.232*wet-.026*sin(14.*atan(p.y-tip.y,p.x-tip.x)+edge*14.);
  float soak=min(d+nib*nib*4.1+.27*nib,pool);
  // 淡墨在紙的凹處走得遠，積水退去後留下兩道濃淡不同的水痕。
  float tide=soak+.073*edge+.052*bark-(.15+.154*fibre+.34*cloud)*bloom;
  float stain=tide-haloSpeed*(.131+.23*edge+.088*fibre);
  float tea=1.-smoothstep(-.145,.035,stain);
  float halo=1.-smoothstep(-.136,.012,tide);
  float body=1.-smoothstep(-.024,px*1.65,soak);
  float route=r-.82-drift+.066*sin(3.*theta+.93)+.035*valley+.036*sin(theta+.4);
  float reed=noise(vec2(68.*route,2.*sin(theta)+cos(theta)));
  float rake=noise(vec2(189.*route,4.*cos(theta)-1.2*sin(theta)));
  float ridge=noise(vec2(31.*route+.18*bark,a*2.9));
  float dry=smoothstep(.16,.88,.47-.38*cos(theta*2.+.45)+.23*sin(theta*5.));
  float split=smoothstep(.48,.79,.45*reed+.24*rake+.31*ridge+.245*dry);
  float gap=smoothstep(.114,.82,abs(plume)/(b+.01));
  float strand=split*(.32+.68*gap)*(.16+.84*dry);
  float feather=stroke(soak+.007,.005,px)*smoothstep(.36,.72,fibre);
  vec3 smoke=vec3(.154,.157,.16)*(.77+.71*cloud+.44*fibre);
  vec3 ink=mix(sheet,smoke,wet*tea*(.20+.24*fibre));
  ink=mix(ink,smoke,wet*halo*clamp(.63+.71*edge+.27*fibre,0.,1.));
  ink*=1.-wet*(.17*stroke(stain,.003,px*1.52)+.26*stroke(tide,.003,px*2.1));
  float pigment=clamp(.83+.33*bristle+.24*edge+.14*ridge,0.,1.);
  ink=mix(ink,vec3(.012,.014,.019)+.014*fibre,wet*body*pigment);
  ink*=1.-.34*wet*feather;
  // 飛白不是噴點。數道平行的乾鋒順著弧度斷續穿透濃墨，露出原紙。
  float veins=smoothstep(.50,.72,reed+.19*(rake-.5))*smoothstep(.17,.82,dry);
  float gash=stroke(route-.069,.003,px)+stroke(route-.083,.0014,px);
  gash+=stroke(route+.134,.002,px)*smoothstep(.25,.74,ridge);
  float white=clamp(strand+.36*veins*gap+.69*gash*dry,0.,1.);
  ink=mix(ink,sheet,wet*body*white);
  // 金線晚於墨鋒抵達，只落在筆畫的受光側；起身後留下黑色底筆。
  float drag=max(0.,min(a-run+.053,1.-a));
  float after=1.-smoothstep(.002,.033,drag);
  float blade=route+.052*sin(theta*2.-.9)+.019*edge;
  float line=stroke(blade,.003+.009*reed,px);
  float pair=stroke(blade+.033,.0017,px)+stroke(blade-.018,.002,px);
  float brokenLeaf=1.-smoothstep(-px,px,abs(blade)+.36*broken-.035*ridge-.027*b);
  float islands=smoothstep(.32,.78,.48+.24*cos(3.*theta)+.71*edge+.41*(reed-.5));
  float leaf=clamp(.6*line+.57*pair*bristle+brokenLeaf*islands,0.,1.);
  float puddle=stroke(dist-.142*wet,.004,px)*smoothstep(.24,.69,bristle);
  float gold=wet*max(puddle,leaf*body*after)*(1.-.8*white)*(1.-.59*lift);
  vec3 foil=mix(vec3(.52,.286,.092),vec3(.996,.841,.49),clamp(.47+edge+.44*reed+.24*grain,0.,1.));
  ink=mix(ink,foil,gold);
  // 邊緣是落墨的深色飛點，位置鎖定在紙面，隨毛細前緣依序出現。
  vec2 cell=p*16.;
  vec2 tile=floor(cell);
  float seed=hash(tile);
  vec2 local=fract(cell)-.27-.46*vec2(hash(tile+1.),hash(tile-2.));
  float speck=1.-smoothstep(.03,.055+.16*seed*seed,length(local));
  float drops=wet*speck*smoothstep(.78,.93,seed)*tea;
  ink=mix(ink,vec3(.018,.02,.025),drops);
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
