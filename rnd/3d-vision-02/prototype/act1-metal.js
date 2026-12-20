// 不透明拋光金。反射窗、黑旗、熱邊都在表面法線的反射方向取樣，沒有透射光。
import { goldSurface } from './optics.js'

export const originFragment = `#version 300 es
precision highp float;
in vec3 localPosition, localNormal, viewPosition;
uniform vec3 metal;
uniform mat3 lamp, rotation;
uniform float heat, time, reflection;
const bool original=false;
out vec4 color;
${goldSurface}
in vec3 originUV;
uniform highp int concept;
uniform float joinStudio, sweep;
uniform bool mirrored;

vec3 polished(vec3 view){
  vec3 n=normalize(rotation*localNormal);
  if(dot(n,view)<0.)n=-n;
  vec3 r=lamp*reflect(-view,n);
  float u=originUV.x,v=originUV.y;
  float grazing=pow(1.-clamp(dot(n,view),0.,1.),3.);
  float arc=r.y+.19*r.x+.15*r.z+.11*sin(3.8*r.x+1.3*r.z);
  float wall=r.x-.33*r.z-.16*r.y;
  float edge=max(.002,fwidth(arc)*.45);
  float key=strip(arc,.46,.126,.071+edge);
  float rim=strip(arc,.25,.018,.009+edge);
  float floorLight=strip(arc,-.48,.14,.19+edge);
  float flag=strip(wall,.28,.14,.085);
  vec3 gold=vec3(1.,.425,.085);
  vec3 warm=vec3(1.,.74,.325);
  vec3 image=gold*(.046+.24*smoothstep(-.4,.82,r.z)+.64*floorLight);
  image+=gold*(1.47*key+.32*strip(arc,.73,.19,.17));
  image*=1.-.951*flag;
  image+=warm*(2.35*rim+1.2*strip(arc,-.71,.023,.021+edge));
  image+=warm*(2.89*strip(wall,-.79,.049,.03)+1.9*strip(wall,.72,.031,.033));
  image+=gold*(.98*strip(wall,-.61,.08,.14)+.95*strip(arc,.92,.016,.012+edge));
  image+=vec3(1.,.81,.52)*(.46+.57*r.y*r.y)*grazing;
  if(concept==1){
    // 液滴下緣映入暗地平線，接觸後亮線改由液冠的曲率產生。
    float side=r.x+.24*r.z-.12*r.y;
    float horizon=r.y+.065*r.x+.15*r.z;
    float panel=smoothstep(-.98,-.64,side)*(1.-smoothstep(-.19,.11,side));
    float high=.5+.5*r.y;
    image=gold*(.018+.064*high+.84*panel+.27*pow(high,4.));
    image+=warm*2.3*strip(side,-.53,.052,.055);
    image+=gold*.9*strip(side,.61,.145,.14);
    image+=warm*1.7*strip(side,.74,.019,.022);
    image*=1.-.89*strip(horizon,-.12,.114,.026);
    image+=gold*.56*strip(horizon,-.64,.14,.16);
    image+=warm*1.69*strip(horizon,-.298,.009,.014);
    image+=vec3(1.12,.59,.15)*grazing+.21*gold*pow(1.-abs(r.y),5.);
    float lip=smoothstep(.48,.72,time);
    float fold=r.x+.39*r.y-.17*r.z;
    image*=1.-.85*strip(fold,.21,.083,.084)*(.44+.56*lip);
    image+=warm*.94*strip(fold,-.068,.023,.025)*(.25+.75*lip);
    image+=vec3(1.15,.52,.048)*strip(horizon,.67,.04,.096)*lip;
  }else if(concept==2){
    float slit=strip(u-5.4*time,.41,.12,.82);
    float cord=sin(v+.43*sin(2.*u-.6*time));
    vec3 spun=gold*(.11+.52*pow(abs(cord),3.));
    spun+=warm*(1.38*strip(cord,.43,.105,.24)+.68*strip(cord,-.75,.14,.25));
    image=mix(spun,image,.14+.86*smoothstep(.82,1.08,time))*(.68+1.05*slit);
  }else if(concept==3){
    // 筆鋒先亮，走過的弧段逐漸恢復金屬明暗。沒有沿軌道移動的圓光點。
    float trail=exp(-max(sweep-u,0.)*.91)*(1.-smoothstep(.77,1.08,time));
    image+=vec3(2.48,1.19,.27)*trail*(.61+.39*cos(v));
    image+=gold*.10*(1.-smoothstep(.56,1.08,time));
  }else if(concept==4){
    // 橫越拋光面的是一條爐口，細紋順著金圈延伸；遠處用螢幕導數消去鋸齒。
    float track=v+.022*sin(7.*u)+.013*cos(u*11.);
    float brushing=sin(371.*track+3.*sin(97.*track))*.55+.45*sin(829.*track+1.6*sin(5.*u));
    float hearth=arc+.17*sin(2.*u)-.29*time;
    float sweepLight=sin(track+.19*sin(u+time*.95)+.24*time);
    float groove=cos(track+.17*sin(u+time*.64));
    float soot=.98*strip(groove,-.31,.16,.12);
    vec3 forgeGold=vec3(1.,.359,.053);
    image*=.098+.16*smoothstep(-.04,.04,sweepLight);
    image+=(.018+.12*pow(abs(groove),2.))*forgeGold;
    image+=vec3(.88,.13,.006)*(.17*strip(hearth,.03,.098,.43)+.27*strip(groove,.66,.12,.18));
    image+=vec3(1.13,.39,.057)*(.45*strip(groove,.29,.12,.19)+.87*strip(groove,-.72,.06,.12));
    image*=1.-soot;
    image+=warm*1.64*strip(groove,.134,.009,.021);
    image+=vec3(.91,.346,.029)*strip(groove,-.43,.014,.019);
    image+=warm*1.71*strip(hearth,-.43,.011,.027);
    image*=1.+.27*brushing*(1.-smoothstep(.002,.014,fwidth(track)));
  }
  // 收成實心截面後由實體反光板接手。厚邊遮住對側內壁，亮暗分界跟著曲面走。
  float set=smoothstep(concept==4?.86:.82,1.18,time);
  if(set>0.){
    float inside=smoothstep(-.12,.59,dot(localNormal.xy,normalize(localPosition.xy)));
    vec3 tint=concept==4?vec3(1.,.414,.093):vec3(1.,.58,.182);
    vec3 panels=studio(reflect(-view,n));
    float seam=r.x-.38*r.y+.13*r.z;
    float bank=r.y+.22*r.z-.12*r.x;
    panels*=1.-.94*strip(bank,-.115,.107,.025);
    panels+=vec3(2.48)*strip(seam,.43,.032,.024);
    panels+=vec3(1.19)*strip(bank,-.72,.081,.039);
    vec3 polishedGold=(.052+pow(panels,vec3(1.16))*.76)*tint;
    polishedGold*=1.-.64*inside;
    polishedGold+=grazing*vec3(.32,.21,.065);
    if(concept==4){
      // 跨過截面首尾時先插值正弦，免得 2π 回捲把一道車紋畫成虛線。
      float side=abs(originUV.z);
      polishedGold+=vec3(1.,.23,.032)*(.37*strip(side,.833,.054,.052)+.053);
      polishedGold*=1.-.77*strip(side,.54,.028,.029);
    }
    image=mix(image,polishedGold,set);
  }
  return image;
}
void main(){
  vec3 eye=normalize(vec3(0.,0.,8.)-viewPosition);
  vec3 value=mix(polished(eye),goldsmith(eye)*.81,joinStudio);
  vec3 mapped=clamp((value*(2.51*value+.03))/(value*(2.43*value+.59)+.14),0.,1.);
  color=vec4(pow(mapped,vec3(1./2.2))*.983,1.);
  if(mirrored)color.rgb=mix(vec3(.017,.013,.009),color.rgb,reflection*(1.-smoothstep(.0,.89,-localPosition.z)));
}`
