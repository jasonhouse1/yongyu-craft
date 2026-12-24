// 同一個角度函式給液冠和離開尖端的九顆金珠，避免起飛時偏離冠緣。
export const liquid=`
float crownWeight(float t){
  return smoothstep(.466,.654,t)*(1.-smoothstep(.709,.957,t));
}
float summit(float u){
  float a=9.*u+.71*sin(3.*u)+.37*cos(5.*u);
  float point=pow(.5+.5*cos(a),3.45);
  return .31+.68*point*(.93+.24*sin(5.*u+.32))+.064*sin(4.*u+.17);
}
vec2 crownProfile(float u,float v,float t){
  float s=smoothstep(.48,1.04,t);
  float peak=summit(u), c=crownWeight(t);
  float lip=pow(.5+.5*cos(v+1.07),3.);
  float width=.174-.117*smoothstep(0.,.52,s)+.054*s;
  float edge=.174+.634*s+width*cos(v)+c*(.16*lip*peak+.018*sin(6.*u+.74));
  float z=(.027+.082*s*s)*(sin(v)-1.)-.382*c*lip*peak;
  z+=.019*c*sin(4.*u+t*5.)*sin(v);
  z+=.007*sin(13.*u+1.74*sin(5.*u)-15.*t)*sin(v)*c;
  return vec2(edge,z);
}`

// 只處理倒影。金滴本身在這一層之後才畫，不會隨倒影一起失焦。
export const mirrorFragment=`#version 300 es
precision highp float;
uniform sampler2D plate;
uniform vec2 resolution;
uniform float horizon;
out vec4 color;
void main(){
  vec2 uv=gl_FragCoord.xy/resolution;
  float depth=smoothstep(-.028,.425,horizon-uv.y);
  vec2 radius=vec2(.0045,.0026)*depth;
  vec3 c=texture(plate,uv).rgb*3.;
  for(int i=0;i<12;i++){
    float k=float(i)+.5;
    vec2 delta=vec2(cos(2.4*k),sin(2.4*k))*sqrt(k/12.);
    c+=texture(plate,uv+delta*radius).rgb;
  }
  color=vec4(c/15.,1.);
}`

export function reflectionPass(gl){
  let plate,w,h
  return function soften(program,u,width,height,horizon){
    if(!width){
      if(plate)gl.deleteTexture(plate)
      plate=null
      return
    }
    if(!plate||w!==width||h!==height){
      if(plate)gl.deleteTexture(plate)
      plate=gl.createTexture()
      w=width;h=height
      gl.bindTexture(gl.TEXTURE_2D,plate)
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGB8,w,h)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
      for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE)
    }
    gl.bindTexture(gl.TEXTURE_2D,plate)
    gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,w,h)
    gl.disable(gl.DEPTH_TEST)
    gl.useProgram(program)
    gl.uniform1f(u.horizon,horizon)
    gl.uniform2f(u.resolution,w,h)
    gl.bindVertexArray(null)
    gl.drawArrays(gl.TRIANGLES,0,3)
    gl.enable(gl.DEPTH_TEST)
    gl.bindTexture(gl.TEXTURE_2D,null)
  }
}