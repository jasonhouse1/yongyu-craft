// 沿用第一輪切面追跡，新增可轉燈箱、熔金反射和單次落座回光。
import { burnish } from './polish.js'
export const goldSurface = `${burnish}
float strip(float x,float center,float width,float feather){
  return 1.-smoothstep(width,width+feather,abs(x-center));
}
vec3 studio(vec3 d){
  d=lamp*d;
  float y=d.y+.13*d.x-.08*d.z;
  float s=d.x-.32*d.y+.15*d.z;
  vec3 l=vec3(.022,.020,.018)+vec3(.26,.23,.20)*smoothstep(-.4,1.,y);
  l+=vec3(1.12,1.08,1.03)*strip(y,.53,.17,.19)*(.35+.65*smoothstep(-.75,.3,d.z));
  l+=vec3(.60,.63,.68)*strip(y,-.49,.17,.31);
  l+=vec3(.31,.25,.18)*strip(y,-.88,.08,.16);
  l*=1.-.94*strip(y,.12,.076,.065);
  l*=1.-.88*strip(s,.41,.09,.08);
  l+=vec3(3.5,3.55,3.6)*strip(s,-.68,.095,.065)*smoothstep(-.6,.32,d.y);
  l+=vec3(2.7,2.45,2.1)*strip(s,.79,.035,.027)*smoothstep(-.85,.34,d.z);
  l+=vec3(1.65,1.69,1.75)*strip(y,-.21,.016,.018);
  l+=vec3(3.7,3.65,3.6)*strip(y,.84,.035,.06);
  l+=vec3(1.15,1.13,1.09)*strip(s,.07,.12,.13)*smoothstep(.12,.78,d.z);
  if(!original){
    // 兩側窄燈箱和介於其中的黑卡，留下拋光邊。
    l*=1.-.57*strip(s,-.14,.042,.065);
    l+=vec3(.93,.82,.68)*strip(y-.34*s,.18,.012,.025);
    l+=vec3(.28,.31,.35)*strip(s+.28*y,-.32,.014,.029);
  }
  return l;
}
vec3 goldsmith(vec3 v){
  vec3 n=normalize(rotation*localNormal);
  if(dot(n,v)<0.) n=-n;
  vec3 r=reflect(-v,n);
  float edge=pow(1.-clamp(dot(n,v),0.,1.),5.);
  vec3 F=metal+(1.-metal)*edge;
  vec3 env=studio(r);
  // 戒圈的內壁可見對側戒身，鑲座下方則以局部遮蔽壓低亮度。
  vec3 p=localPosition;
  float inner=smoothstep(.0,.93,dot(localNormal.xy,normalize(p.xy)))*(1.-smoothstep(.98,1.18,p.y));
  float occlusion=1.-.48*inner;
  float under=1.-smoothstep(.25,.66,length(p-vec3(0.,1.49,0.)));
  occlusion*=1.-.55*under*(1.-smoothstep(1.23,1.52,p.y));
  env=mix(env,studio(vec3(r.x,-r.y,r.z))*metal*.67,inner*strip(p.z,0.,.072,.046)*.76);
  vec3 spec=pow(env,vec3(1.14))*F*occlusion*.76;
  spec+=1.9*F*pow(max(0.,dot(r,normalize(vec3(-.68,.64,.38)))),150.);
  spec+=.035*F*(.45+.55*n.y);
  if(heat>0.){
    // 熔金表面的拉絲與窗形反射共用同一組反射方向。
    vec3 d=lamp*r;
    float a=d.y-.35*d.x+.28*sin(d.z*4.+d.x*3.+heat*2.)+.09*sin(d.x*8.+d.y*5.);
    float b=d.x+.64*d.z+.27*sin(d.y*6.-d.z*2.);
    float vein=.5+.5*sin(74.*a+6.*sin(5.*b)+4.*d.y);
    vec3 hot=vec3(.055,.013,.002)+.06*spec;
    hot+=vec3(1.5,.42,.056)*strip(a,.27,.09,.24)*(.7+.3*vein);
    hot+=vec3(2.4,1.17,.29)*strip(a,.31,.035,.042);
    hot+=vec3(1.6,.52,.061)*strip(b,-.62,.04,.25);
    hot+=vec3(2.9,1.62,.65)*strip(b,-.55,.014,.033);
    hot+=vec3(1.7,.42,.045)*strip(a,-.58,.045,.12);
    hot+=vec3(3.2,1.85,.56)*strip(a,-.49,.012,.03);
    hot+=vec3(1.7,.54,.12)*pow(1.-abs(dot(n,v)),1.7);
    hot*=.76+.19*vein;
    hot+=vec3(.32,.072,.008)*strip(a+.03*vein,.03,.005,.05);
    spec=mix(spec,pow(hot,vec3(1.24))*.82,heat);
  }
  if(!original&&heat<.001)spec=finishMetal(spec,p,n,lamp*r,.79);
  return spec;
}`

export const optics = `#version 300 es
precision highp float;
in vec3 localPosition, localNormal, viewPosition;
uniform vec3 metal;
uniform mat3 lamp;
uniform float heat, beat, passage, rimEnd, hush;
uniform highp int method;
in vec3 etch;
uniform bool original;
uniform mat3 rotation, spin;
uniform bool stone;
uniform vec4 planes[89];
uniform int planeCount, maxBounces, channels;
out vec4 color;

// 攝影棚用長條反光板、黑旗和一面暖牆塑造輪廓，取樣方向固定在視圖空間。
${goldSurface}

// 內部光線與凸多面體的出射面取最近交點。各色獨立通過臨界角與反射判斷。
vec3 lightBox(vec3 d){
  d=lamp*d;
  float a=d.x+.21*d.z, b=d.y-.27*d.x;
  float window=strip(a,-.44,.26,.032)+strip(a,.43,.19,.025)+strip(b,.72,.18,.018);
  float flag=strip(b,-.08,.11,.03)+strip(a,.03,.047,.015);
  vec3 c=mix(vec3(.015,.020,.037),vec3(.24,.29,.4),.5+.5*d.y);
  c+=vec3(1.12,1.22,1.44)*window;
  c*=1.-.985*min(1.,flag);
  c*=1.-.96*strip(b+.48*a,.42,.05,.018);
  c+=vec3(4.,4.,4.)*strip(b-.19*a,.18,.02,.006);
  c+=vec3(3.,2.55,1.9)*strip(b,-.57,.05,.012);
  c+=vec3(5.2)*strip(a,.85,.05,.01);
  return c;
}
// 三色的折射方向相差不到半度，幾乎總是打在同一個切面。每次反彈只找一次切面，再各自求交點、臨界角與出射，
// 有一色先離開時由其餘的色接著帶路。
vec3 travelAll(vec3 origin,vec3 incident,vec3 outward,vec3 ior,mat3 turn){
  vec3 dir[3],at[3];
  bvec3 inside=bvec3(true);
  for(int c=0;c<3;c++){dir[c]=refract(incident,outward,1./ior[c]);at[c]=origin+dir[c]*.00001;}
  vec3 gain=vec3(0.),found;
  float attenuation=1.;
  for(int bounce=0;bounce<maxBounces;bounce++){
    vec3 rd=inside.y?dir[1]:inside.x?dir[0]:dir[2],p=inside.y?at[1]:inside.x?at[0]:at[2];
    float dist=10.;
    vec4 hit=vec4(outward,0.);
    for(int j=0;j<planeCount;j++){
      vec4 plane=planes[j];
      float denom=dot(rd,plane.xyz);
      float numerator=plane.w-dot(p,plane.xyz);
      if(denom>.00001 && numerator<dist*denom && numerator>.000001){
        dist=numerator/denom;
        hit=plane;
      }
    }
    if(dist>5.) break;
    for(int c=0;c<3;c++)if(inside[c]){
      at[c]+=dir[c]*max(0.,(hit.w-dot(at[c],hit.xyz))/max(.00001,dot(dir[c],hit.xyz)));
      vec3 exitRay=refract(dir[c],-hit.xyz,ior[c]);
      if(dot(exitRay,exitRay)>.01){
        dir[c]=exitRay;
        gain[c]=attenuation;
        inside[c]=false;
      }else dir[c]=reflect(dir[c],hit.xyz);
    }
    if(!any(inside))break;
    attenuation*=.92;
  }
  // 取光放在迴圈外只寫一次，編譯較快。
  for(int c=0;c<3;c++)found[c]=(inside[c]?attenuation*.28:gain[c])*lightBox(turn*dir[c])[c];
  return found;
}
vec3 diamond(vec3 v){
  mat3 turn=rotation*spin;
  vec3 ray=transpose(turn)*(-v);
  vec3 n=normalize(localNormal);
  vec3 spectrum=vec3(0.);
  const vec3 indices=vec3(2.407,2.420,2.445);
  // 省電檔只取中間一色。它在 travelAll 裡一直是帶路的那一色，結果與單獨追一次相同，不另寫一套追跡。
  spectrum=travelAll(localPosition,ray,n,indices,turn);
  if(channels==1)spectrum=spectrum.g*vec3(.96,1.,1.06);
  float normalF=pow((2.42-1.)/(2.42+1.),2.);
  float F=normalF+(1.-normalF)*pow(1.-clamp(dot(-ray,n),0.,1.),5.);
  vec3 reflected=turn*reflect(ray,n);
  vec3 flash=.41*studio(reflected)+vec3(4.)*strip(reflected.x-.3*reflected.z,.13,.028,.02);
  vec3 fire=mix(vec3(dot(spectrum,vec3(.25,.6,.15))),spectrum,original?.9:.73);
  flash+=beat*vec3(1.8,1.62,1.23)*strip(reflected.x-.5*reflected.z,-.18,.14,.12);
  return mix(fire*.81,flash,F)+vec3(.009,.011,.015);
}
void main(){
  vec3 eye=normalize(vec3(0.,0.,8.)-viewPosition);
  vec3 value=stone?diamond(eye):goldsmith(eye);
  if(!original){
    if(stone)value=pow(value,vec3(1.24))*.54;
    else{
      value*=.81+.19*heat;
      if(passage>0.&&passage<1.&&localPosition.y<1.15){
        // 掠過實際外圈的長形亮面，受截面法線和內壁遮擋，沒有發光點。
        float a=atan(localPosition.x,localPosition.y)-rimEnd-6.2831853*passage;
        float profile=dot(normalize(localPosition.xy),normalize(localNormal.xy));
        float window=pow(.5+.5*cos(a),13.)*smoothstep(.09,.67,profile);
        float silver=1.-smoothstep(.015,.092,abs(localPosition.z+.052));
        float gate=smoothstep(0.,.13,passage)*(1.-smoothstep(.86,1.,passage));
        value+=vec3(1.14,.782,.324)*window*(.36+1.46*silver)*gate;
      }
    }
  }
  if(etch.y>0.){
    float cut=pow(.5+.5*cos(etch.z*69.115),26.);
    vec3 guide=method==8?mix(.24*value+vec3(.031,.063,.097),vec3(.844,.487,.136),cut):
      mix(vec3(.91,.365,.039),vec3(2.8,1.65,.52),.5+.5*cos(etch.x*30.));
    value=mix(value,guide,etch.y*(method==8?.77:.66));
  }
  value*=1.-hush;
  vec3 mapped=clamp((value*(2.51*value+.03))/(value*(2.43*value+.59)+.14),0.,1.);
  color=vec4(pow(mapped,vec3(1./2.2))*(original?1.:.983),1.);
}`
