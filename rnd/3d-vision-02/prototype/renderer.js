import { brilliant, metalwork, orient, turnY, transform, clamp, phase } from './model.js'
import { forge } from './forge.js'
import { originVertex } from './act1-shapes.js'
import { originFragment } from './act1-metal.js'
import { optics } from './optics.js'
import { screen, scenery, glints } from './space.js'
import { vaultVertex, vaultFragment } from './vault.js'
import { mobile } from './story.js'

function link(gl, vertex, fragment){
  const program=gl.createProgram()
  for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type)
    gl.shaderSource(shader,source)
    gl.compileShader(shader)
    gl.attachShader(program,shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  return program
}
function bindings(gl,program){
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
    throw Error(gl.getProgramInfoLog(program)+gl.getAttachedShaders(program).map(s=>gl.getShaderInfoLog(s)).join())
  }
  const uniforms={}
  for(let i=0;i<gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);i++){
    const {name}=gl.getActiveUniform(program,i)
    uniforms[name]=gl.getUniformLocation(program,name)
  }
  return uniforms
}
function upload(gl,{vertices,indices}){
  const vao=gl.createVertexArray()
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW)
  for(const i of [0,1]){
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i,3,gl.FLOAT,false,24,12*i)
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(indices),gl.STATIC_DRAW)
  return (count=indices.length,firstIndex=0)=>{
    gl.bindVertexArray(vao)
    gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_SHORT,firstIndex*Uint16Array.BYTES_PER_ELEMENT)
  }
}

export async function renderer(gl){
  const canvas=gl.canvas
  const parallel=gl.getExtension('KHR_parallel_shader_compile')
  const programs=[link(gl,forge,optics),link(gl,screen,scenery),link(gl,screen,glints),link(gl,vaultVertex,vaultFragment),
    link(gl,originVertex,originFragment)]
  const [jewels,background,sparks,vault,origin]=programs
  const gem=brilliant(), band=metalwork()
  const drawMetal=upload(gl,band), drawGem=upload(gl,gem.target)
  while(parallel&&programs.some(p=>!gl.getProgramParameter(p,parallel.COMPLETION_STATUS_KHR))){
    if(gl.isContextLost())return null
    await new Promise(requestAnimationFrame)
  }
  const [main,b,g,v,first]=programs.map(p=>bindings(gl,p))
  gl.useProgram(jewels)
  gl.uniform4fv(main['planes[0]'],new Float32Array(gem.planes))
  gl.uniform1i(main.planeCount,gem.planes.length/4)
  gl.uniform1i(main.hoopVertices,band.hoopVertices)
  gl.disable(gl.DITHER)
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA)
  const alloys=[[.94,.914,.883],[1.,.56,.168],[1.,.434,.277]]
  return (pose,alloy,quality)=>{
    const {x,y,z,zoom,focus,lift=0,twist=0,dx=0,dy=0,fit=1,flash=0,roll=0,
      time=9,original=false,form=1,grow=1,heat=0,beat=0,gravity=0,temple=0,veil=0,lamp=0}=pose
    const intro=pose.intro
    const w=canvas.clientWidth,h=canvas.clientHeight
    if(!w||!h)return
    const ratio=Math.min(devicePixelRatio||1,2,Math.sqrt([2050000,850000,440000][quality]/(w*h)))*[1,.9,.76][quality]
    const width=Math.round(w*ratio),height=Math.round(h*ratio)
    if(canvas.width!==width||canvas.height!==height){
      canvas.width=width
      canvas.height=height
      gl.viewport(0,0,width,height)
    }
    const rot=orient(x,y,z), spin=turnY(twist)
    const full=Math.min(w/2.72,h/3.04)
    const layout=mobile.matches?full:Math.min(full,w*.21)
    const size=(full+(layout-full)*clamp(-dx/.187))*zoom*fit
    const offset=dy-.06*clamp(1.5-zoom)*(original?1:fit)
    function project(px,py,pz){
      const [a,d,c]=transform(spin,[px,py,pz])
      const [i,j,k]=transform(rot,[a,d+1.515+lift-focus,c])
      return [.5+dx+i*size/(1-k/8)/w,.5+offset+j*size/(1-k/8)/h]
    }
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.disable(gl.DEPTH_TEST)
    gl.useProgram(background)
    gl.bindVertexArray(null)
    gl.uniform2f(b.resolution,width,height)
    const aim=project(0,0,0)
    gl.uniform2f(b.anchor,.5+(aim[0]-.5)*phase(time,3.56,4.42),.5+(aim[1]-.5)*phase(time,3.56,4.42))
    gl.uniform1f(b.time,time)
    gl.uniform1f(b.gravity,gravity)
    gl.uniform1f(b.startRadius,size*.695/Math.min(w,h))
    gl.uniform1f(b.temple,temple)
    gl.uniform1f(b.converge,phase(time,4.21,5)*(1-phase(time,5.06,5.97)))
    gl.uniform1f(b.veil,veil)
    gl.uniform1f(b.beat,beat)
    gl.uniform1i(b.phone,mobile.matches)
    gl.uniform1i(b.economy,quality>0)
    if(intro){
      gl.clearColor(.012,.009,.006,1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      if(intro.background>0){
        gl.enable(gl.BLEND)
        gl.blendColor(0,0,0,intro.background)
        gl.blendFunc(gl.CONSTANT_ALPHA,gl.ONE_MINUS_CONSTANT_ALPHA)
        gl.drawArrays(gl.TRIANGLES,0,3)
        gl.disable(gl.BLEND)
        gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA)
      }
    }else gl.drawArrays(gl.TRIANGLES,0,3)

    if(temple>0){
      gl.useProgram(vault)
      gl.enable(gl.BLEND)
      gl.uniform1f(v.aspect,width/height)
      gl.uniform2f(v.resolution,width,height)
      gl.uniform1f(v.t,time)
      gl.uniform1f(v.intensity,temple)
      gl.uniform1f(v.glow,beat)
      gl.uniform1f(v.gather,phase(time,4.25,5)*(1-phase(time,5.05,5.94)))
      gl.drawArrays(gl.TRIANGLES,0,3*32*(quality===2?2:4))
      gl.disable(gl.BLEND)
    }
    gl.enable(gl.DEPTH_TEST)
    const u=intro?first:main
    gl.useProgram(intro?origin:jewels)
    gl.uniform2f(u.projection,2*size/w,2*size/h)
    gl.uniform2f(u.offset,dx*2,offset*2)
    gl.uniformMatrix3fv(u.rotation,false,rot)
    gl.uniformMatrix3fv(u.lamp,false,turnY(lamp))
    gl.uniform1f(u.focus,focus)
    gl.uniform1f(u.time,time)
    gl.uniform1f(u.heat,heat)
    gl.uniform3fv(u.metal,alloys[alloy])
    if(intro){
      gl.uniform1i(u.concept,intro.choice)
      gl.uniform1f(u.joinShape,intro.shape)
      gl.uniform1f(u.strike,intro.strike)
      gl.uniform1f(u.joinStudio,intro.studio)
      for(const k of ['fall','impact','spread','sweep','gauge'])gl.uniform1f(u[k],intro[k])
      if(intro.mirror>0){
        gl.uniform1f(u.reflection,intro.mirror)
        gl.uniform1i(u.mirrored,1)
        drawMetal(band.hoopCount)
        gl.clear(gl.DEPTH_BUFFER_BIT)
      }
      gl.uniform1i(u.mirrored,0)
    }else{
      gl.uniform1f(u.form,form)
      gl.uniformMatrix3fv(u.spin,false,spin)
      gl.uniform1f(u.lift,lift)
      gl.uniform1f(u.grow,grow)
      gl.uniform1f(u.beat,beat)
      gl.uniform1i(u.original,original)
      gl.uniform1i(u.maxBounces,quality===0?5:3)
      gl.uniform1i(u.channels,quality===2?1:3)
      gl.uniform1i(u.stone,0)
    }
    if(pose.worked){
      // 新案的戒身已完整成形。只讓戒肩與鑲座從頂點生長，保留原版的收束方式。
      gl.uniform1f(u.grow,1)
      drawMetal(band.hoopCount)
      if(grow>0){
        gl.uniform1f(u.grow,grow)
        drawMetal(band.indices.length-band.hoopCount,band.hoopCount)
      }
    }else drawMetal(grow>0?undefined:band.hoopCount)
    if(pose.showStone!==false){
      gl.uniform1i(u.stone,1)
      drawGem()
    }
    const intensity=intro?intro.star:original?flash:beat
    if(intensity>0){
      gl.useProgram(sparks)
      gl.disable(gl.DEPTH_TEST)
      gl.enable(gl.BLEND)
      gl.bindVertexArray(null)
      gl.uniform2f(g.resolution,width,height)
      let a=original?project(-.175,.159,.16):project(-.319,.096,.229)
      if(intro){
        const [i,j,k]=transform(rot,[0,.82-focus,0])
        a=[.5+dx+i*size/(1-k/8)/w,.5+offset+j*size/(1-k/8)/h]
      }
      gl.uniform2f(g.gemA,...a)
      gl.uniform2f(g.gemB,...(intro?[-2,-2]:original?a:project(.301,.096,.229)))
      gl.uniform1f(g.flash,intensity)
      gl.uniform1f(g.span,Math.max(1,ratio*Math.min(original?80:148,size*(intro?.56:.42))*(.53+.47*intensity)))
      gl.uniform1f(g.tilt,original?-roll*Math.PI/180:.19)
      gl.drawArrays(gl.TRIANGLES,0,3)
      gl.disable(gl.BLEND)
    }
  }
}
