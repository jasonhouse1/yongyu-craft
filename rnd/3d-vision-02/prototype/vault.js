// 將圓鑽冠部的桌面、星面、風箏面放大成四層鏡牆。光軸在底尖與鑲座之間移動。
export const vaultVertex = `#version 300 es
uniform float t, gather, aspect;
out vec3 wall;
out vec3 bary;
flat out vec3 normal;
const float stepAngle=6.283185307/16.;
vec3 vertex(int layer,int facet){
  float j=float(facet), k=float(layer);
  float even=mod(j,2.);
  float a=j*stepAngle+.163*mod(k,2.)+.11*k+.12*sin(t*.8+k*.73)+.031*gather*k;
  float z=1.05+k*.65+.21*even+.085*cos(3.*a-t*.74);
  float radius=1.65-.24*k+.19*even+.083*sin(3.*a+.67*k);
  radius*=1.-.27*gather+.07*sin(t*.98);
  vec2 stretch=aspect>1.?vec2(aspect*.67,1.):vec2(.83,1./aspect*.74);
  return vec3(radius*stretch*vec2(cos(a),sin(a)),z);
}
void main(){
  int triangle=gl_VertexID/3, point=gl_VertexID%3;
  int k=triangle/32, j=(triangle%32)/2;
  vec3 a=vertex(k,j), b=vertex(k+1,j+1);
  vec3 c=triangle%2==0?vertex(k,j+1):vertex(k+1,j);
  wall=point==0?a:point==1?b:c;
  normal=normalize(cross(a-b,a-c));
  bary=vec3(point==0,point==1,point==2);
  float z=wall.z;
  vec2 p=wall.xy*min(vec2(1.),vec2(1./aspect,aspect));
  gl_Position=vec4(2.*p,.3,z);
}`

export const vaultFragment = `#version 300 es
precision highp float;
in vec3 wall,bary;
flat in vec3 normal;
uniform float t, gather, glow, intensity;
uniform vec2 resolution;
out vec4 color;
float flare(float x,float w){return w/(w+abs(x));}
void main(){
  vec3 ray=reflect(normalize(wall),normal);
  float x=ray.x+.34*ray.y+.48*sin(t*.73)+.17*gather;
  float y=ray.y-.54*ray.x+.38*cos(t*.66);
  float edge=min(bary.x,min(bary.y,bary.z));
  float glint=pow(max(0.,1.-edge*11.),4.);
  float ridge=1.-smoothstep(.0,1.1*max(fwidth(edge),.0001),edge);
  float cut=.47+.53*abs(sin(normal.x*12.+normal.y*9.));
  float slit=flare(x-.21,.028)+.49*flare(y+.33,.035);
  float face=abs(dot(ray,normalize(vec3(-.82,.3,.57))));
  vec3 tint=mix(vec3(.34,.51,.73),vec3(1.,.77,.43),.5+.5*sin(normal.z*17.+normal.x*9.));
  float window=pow(.5+.5*sin(9.*ray.x+5.*ray.z+3.*t),3.);
  float silk=flare(y+.15*ray.z-.23,.013)+.48*flare(y+.15*ray.z-.27,.011);
  vec3 panel=tint*(.031+.17*pow(face,5.)+.62*slit+.34*glint*slit+.09*window);
  panel+=vec3(.51,.54,.59)*silk*cut*.67;
  panel+=vec3(.85,.87,.99)*(.026*glint+.21*ridge)*cut*cut;
  panel+=vec3(.98,.84,.63)*flare(y-.061,.009)*(.38+.37*gather);
  // 色散限於反射窗的窄邊緣，中心仍為白光。
  vec3 band=vec3(x-y*.21+.37)+vec3(.015,0.,-.013)*abs(normal.x);
  panel+=.34*exp(-abs(band)*46.);
  float depth=smoothstep(.10,.31,length(wall.xy/wall.z));
  vec2 uv=gl_FragCoord.xy/resolution;
  float fade=smoothstep(.0,.18,min(uv.y,1.-uv.y));
  color=vec4(panel*(.66+.20*gather+.12*glow),intensity*fade*depth*.88);
}`
