// 金工拋光的紋路順著圓周走。固定於物件座標，以單一畫素所覆蓋的寬度濾掉遠景細紋。
export const burnish=`
float score(float v,float phase){
  float pitch=fwidth(v);
  float tooth=abs(fract(v+.5)-.5);
  float amount=1.-smoothstep(.012,.054+min(.42,pitch*.53),tooth);
  return amount*(1.-smoothstep(.21,.78,pitch))*phase;
}
vec3 finishMetal(vec3 base,vec3 p,vec3 n,vec3 light,float factor){
  float r=length(p.xy);
  float grain=p.z*.83+r*.51+.0017*sin(p.y*18.+5.*p.x);
  float f=grain*236.+.38*cos(31.*grain+1.7*p.x);
  float filtered=1.-smoothstep(1.12,3.08,fwidth(f));
  float fine=sin(f)*.41+sin(2.13*f+1.42*p.y)*.22+cos(.47*f-7.*p.x)*.37;
  float spread=.5+.5*sin(.63*f-.78*p.x);
  float cut=score(48.2*grain+.62*p.x+.37*sin(5.*p.y),spread);
  cut+=score(65.*grain+.65*p.y-.42*cos(6.*p.x),1.-spread);
  float sectionMask=pow(max(.0,cos(p.x*14.+p.y*5.+p.z*35.)),3.);
  float brush=score(37.*r+2.3*p.y+8.4*p.z,sectionMask);
  float tilt=dot(light,vec3(.676,.544,-.496));
  float rake=(.12+.88*smoothstep(-.63,.62,tilt))*(.32+.68*abs(n.z));
  float patchLight=.5+.5*sin(27.*p.x-31.*p.y+grain*134.);
  float scratch=(cut+.49*brush)*rake*(.47+.53*patchLight);

  float tooth=fine*filtered;
  vec3 film=base*(1.+.05*tooth-.12*scratch);
  film+=vec3(1.,.865,.688)*(.092*scratch+.015*filtered*(.47+.53*tooth))*rake;
  return mix(base,film,factor);
}`

// 大型主光窗、右後窄條輪廓光與下方暖色工作臺。暗旗削去正面平光，保留厚度。
export const silkBox=`
vec3 bench(vec3 d,vec3 n,vec3 v,float u,float molten,float slim){
  float floorY=d.y+.19*d.x-.068*d.z;
  float x=d.x-.27*d.y+.115*d.z;
  float f=pow(1.-clamp(dot(n,v),0.,1.),5.);
  vec3 gold=mix(vec3(.981,.656,.248),vec3(1.),f);
  float aw=max(.006,.52*fwidth(x));
  float w=max(.005,.46*fwidth(floorY));
  float ceiling=exp(-10.6*pow(abs(floorY-.466),2.));
  float sky=exp(-4.5*pow(abs(x+.18),2.));
  vec3 env=vec3(.031,.024,.021)+vec3(.83,.84,.86)*ceiling*(.29+sky*.82);
  float window=strip(x,-.595,.18,.083+aw);
  float wash=.28+.72*smoothstep(-.66,.51,floorY);
  env+=vec3(.94,.97,1.06)*window*wash*(.43+2.*smoothstep(-.72,-.374,x));
  env+=vec3(.92,.76,.55)*exp(-abs(floorY+.67)*6.35)*(.37+.54*sky);
  env*=1.-.955*strip(floorY,-.105,.082,.126+w);
  env*=1.-.875*strip(x,.289,.155,.135+aw);
  env+=slim*vec3(1.48,1.5,1.61)*strip(x,.728,.032,.052+aw)*(.51+.49*d.z);
  env+=slim*vec3(2.42,2.18,1.94)*strip(floorY,.82,.018,.039+w)*smoothstep(-.61,.55,d.x);
  env+=slim*vec3(1.31,1.03,.71)*strip(floorY,-.282,.008,.012+w)*(.55+.45*sky);
  env+=slim*vec3(.72,.61,.49)*strip(x,-.782,.012,.032+aw)*wash;
  env+=vec3(.168,.14,.094)*smoothstep(.54,.97,-d.y);
  float heat=molten*(.5+.5*cos(3.*u+2.1*d.x+1.4*d.y));
  vec3 value=env*gold*mix(vec3(1.),vec3(1.16,.837,.61),heat);
  return value+f*vec3(.117,.098,.069);
}`