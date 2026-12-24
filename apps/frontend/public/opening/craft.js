// 戒圈以外的頂點按原網格次序讀取。只在第二幕移動整件零件、沿筆畫揭露表面。
// 最後一格所有位移、覆色均為零。頂點與索引本身不變。
const drawingJig=`
float insert(float start,bool shoulder,float t){
  float q=clamp((t-start-.115)/(shoulder?.465:.595),0.,1.);
  float settle=smoothstep(0.,.842,q);
  float recoil=sin(3.14159265*smoothstep(.798,1.,q));
  return settle+.015*recoil*recoil;
}
vec3 slide(bool shoulder,bool collar,float side,float a){
  return shoulder?vec3(side*.51,.147,0.):collar?vec3(0.,.68,0.):
      vec3(.475*cos(a),.34,.475*sin(a));
}
`
export const assemblyVertex=`
uniform highp int method;
out vec3 etch;
${drawingJig}
void setting(){
  int part=gl_VertexID-hoopVertices;
  bool shoulder=part<1476;
  bool collar=part>=1476+6*944;
  int id=clamp((part-1476)/944,0,5);
  int within=(part-1476)%944;
  float side=position.x<0.?-1.:1.;
  float line=shoulder?float((part%738)/18)/40.:
    collar?float((part-7140)/14)/100.:
    within<450?.71*float(within/18)/24.:
    within<684?.71+.21*float((within-450)/18)/12.:
    .92+.08*float((within-684)/20)/12.;
  float a=(float(id)+.5)*1.047197551;
  if(method==8){
    // 拱橋沿左右兩道定位線靠攏。腰箍沿垂直軸落位，六爪成對徑向入榫。
    float start=shoulder?1.915:collar?2.105:2.234+.071*float(id%3);
    float join=insert(start,shoulder,time);
    // 零件靠上定位面時只有一次微小回彈，之後精確歸零。
    vec3 shift=slide(shoulder,collar,side,a);
    localPosition+=shift*(1.-join);
    etch=vec3((time-start)*8.6-line,1.-join,line);
  }else{
    // 兩肩一起從戒圈往上長，六個筆鋒再從中心挑起，等筆鋒過了腰線才繞上腰箍。每一段都有所依附，不留懸空的斷片。
    float start=shoulder?1.93:collar?2.5:2.2+float(id)*.022;
    float span=shoulder?.4:collar?.4:.47;
    float trace=(time-start)/span-line;
    etch=vec3(trace,(1.-smoothstep(-.04,.31,trace))*(1.-smoothstep(3.,3.155,time)),line);
  }
}`

// 以獨立曲線帶跟著戒背運行，線條前後的遮蔽由同一個深度緩衝處理。
export const brushVertex=`#version 300 es
precision highp float;
uniform mat3 rotation;
uniform vec2 projection,offset;
uniform float time,focus;
out vec3 uv;
uniform bool guides;
${drawingJig}
void main(){
  if(guides){
    // 剖切圖的投影線跟著零件到位，虛線端點與成品共用同一組三維座標。
    int id=gl_VertexID/2;
    bool arm=id>=6&&id<8,collar=id>=8;
    float side=id%2==0?-1.:1.;
    float a=(float(id)+.5)*1.047197551;
    float start=arm?1.915:collar?2.105:2.234+.071*float(id%3);
    float k=1.-insert(start,arm,time);
    float x=float(gl_VertexID%2);
    vec3 anchor=arm?vec3(side*.82,.55,0.):collar?vec3(side*.392,1.386,0.):
      vec3(.075*cos(a),1.063,.075*sin(a));
    vec3 p=anchor+slide(arm,collar,side,a)*k*x;
    vec3 v=rotation*(p-vec3(0.,focus,0.));
    float w=1.-v.z/8.;
    gl_Position=vec4(v.xy*projection+w*offset,-v.z*.22,w);
    uv=vec3(x,k*smoothstep(start-.13,start+.1,time),-1.);
    return;
  }
  int brush=gl_VertexID/386;
  int n=gl_VertexID%386;
  float across=float(n%2)*2.-1.;
  float j=float(brush);
  float s=float(n/2)/192.;
  float begin=1.044+j*.069;
  float phase=smoothstep(begin,2.487+j*.092,time);
  float lead=smoothstep(1.57+j*.065,2.885+j*.063,time);
  float path=mix(lead,phase,s);
  float angle=-6.2831853*(1.-path)+.076*j;
  float loop=angle*3.+time*2.3+j*.261;
  float taper=sin(3.14159265*s);
  float radial=.923+.19*cos(loop)+.083*(1.-phase)+.034*j;
  float size=(brush==0?.086:.017)*pow(max(0.,taper),.68);
  float r=radial+across*size+.008*sin(47.*path+j);
  vec3 p=vec3(r*sin(angle),r*cos(angle),.227*sin(loop)-.037*j);
  float up=smoothstep(.905,1.,path);
  p=mix(p,vec3(.12*j-.11+across*size,1.19+.21*path,.16*cos(loop)),up);
  vec3 v=rotation*(p-vec3(0.,focus,0.));
  float w=1.-v.z/8.;
  gl_Position=vec4(v.xy*projection+w*offset,-v.z*.22,w);
  uv=vec3(s,across,j);
}`

export const brushFragment=`#version 300 es
precision highp float;
uniform float time;
in vec3 uv;
out vec4 color;
void main(){
  if(uv.z<0.){
    color=vec4(.91,.773,.514,uv.y*(.18+.67*step(.4,fract(uv.x*9.))));
    return;
  }
  float dry=sin(uv.y*39.+sin(17.*uv.x))*.5+.5;
  float fiber=sin(uv.y*14.+sin(37.*uv.x)*.41)*.5+.5;
  float edge=1.-smoothstep(.42,1.,abs(uv.y)+.24*dry);
  float end=smoothstep(1.035,1.4,time)*(1.-smoothstep(2.54,2.966,time));
  float a=end*edge*(.53+.47*fiber)*(.47+.53*dry);
  color=vec4(mix(vec3(.63,.314,.073),vec3(1.,.896,.614),fiber),a);
}`