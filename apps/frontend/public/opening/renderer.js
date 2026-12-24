import { brilliant, metalwork, orient, turnY, transform, clamp, phase } from './model.js'
import { brushVertex, brushFragment } from './craft.js'
import { mirrorFragment, reflectionPass } from './liquid.js'
import { forge } from './forge.js'
import { originVertex } from './act1-shapes.js'
import { originFragment } from './act1-metal.js'
import { groundFragment } from './act1-ground.js'
import { hammerVertex, hammerFragment, hammerMesh } from './act1-hammer.js'
import { grainsVertex, grainsFragment } from './act1-grains.js'
import { optics } from './optics.js'
import { screen, scenery, glints } from './space.js'
import { vaultVertex, vaultFragment } from './vault.js'
import { castLight, fireVertex, fireFragment, stride } from './fire.js'
import { drafting, sheetLayout } from './blueprint.js'
import { wireframe, wireVertex, wireFragment } from './wire.js'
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

// 模型的三角面朝向不一。只調整頂點順序讓外側一致朝外，形狀與法線都不變，供背面剔除使用。
function outward({vertices:v,indices}){
  const turned=[...indices]
  for(let t=0;t<turned.length;t+=3){
    const [a,b,c]=turned.slice(t,t+3).map(k=>v.slice(k*6,k*6+6))
    const s=[0,1,2].map(k=>b[k]-a[k]),r=[0,1,2].map(k=>c[k]-a[k])
    const facing=(s[1]*r[2]-s[2]*r[1])*a[3]+(s[2]*r[0]-s[0]*r[2])*a[4]+(s[0]*r[1]-s[1]*r[0])*a[5]
    if(facing<0)[turned[t+1],turned[t+2]]=[turned[t+2],turned[t+1]]
  }
  return {vertices:v,indices:turned}
}

// 先交給顯示晶片編譯，實際出場時才查詢著色器參數。
function prepare(gl,vertex,fragment){
  let program,uniforms
  function start(){return program??=link(gl,vertex,fragment)}
  function use(){
    gl.useProgram(start())
    return uniforms??=bindings(gl,program)
  }
  return {start,use}
}

export async function renderer(gl,choice){
  const canvas=gl.canvas
  const parallel=gl.getExtension('KHR_parallel_shader_compile')
  const forms=new Map()
  function formFor(id){
    if(!forms.has(id)){
      // 案號來自封閉的造形清單，編譯時移除其餘分支，換案後可直接重用。
      forms.set(id,prepare(gl,originVertex(id),originFragment(id)))
    }
    return forms.get(id)
  }
  const ground=prepare(gl,screen,groundFragment)
  const background=prepare(gl,screen,scenery)
  const mirror=prepare(gl,screen,mirrorFragment)
  // 金屬與主石拆成兩支平行編譯，首次可操作較快。來源仍是同一份，只把分支寫死。
  const only=(source,stone)=>source.replace('uniform bool stone;',`const bool stone=${stone};`)
  const jewels=prepare(gl,only(forge,false),only(optics,false))
  const solitaire=prepare(gl,only(forge,true),only(optics,true))
  const sparks=prepare(gl,screen,glints)
  const vault=prepare(gl,vaultVertex,vaultFragment)
  const fire=prepare(gl,fireVertex,fireFragment)
  const hammer=prepare(gl,hammerVertex,hammerFragment)
  const grains=prepare(gl,grainsVertex,grainsFragment)
  const ink=prepare(gl,brushVertex,brushFragment)
  const wire=prepare(gl,wireVertex,wireFragment)
  const first=[choice===5?jewels:formFor(choice)]
  if(choice===1)first.push(mirror)
  if(choice===5)first.push(solitaire,background)
  if([7,8,9].includes(choice))first.push(ground)
  if(choice===6)first.push(hammer)
  if(choice===3)first.push(sparks)
  if(choice===9)first.push(grains)
  const startup=first.map(p=>p.start())
  // 其餘場景同時交給顯示晶片平行編譯，不等首幕完成。
  for(const pass of [solitaire,jewels,vault,fire,background,ground,grains,sparks,ink,wire])pass.start()
  const gem=brilliant(), band=metalwork()
  const draft=drafting(document.querySelector('#draft'),band,gem.target)
  const drawMetal=upload(gl,band), drawGem=upload(gl,outward(gem.target))
  const spots=castLight(gem.planes), spotCount=spots.length/stride
  const spotArray=gl.createVertexArray()
  gl.bindVertexArray(spotArray)
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER,spots,gl.STATIC_DRAW)
  for(const [i,size,at] of [[0,3,0],[1,3,3],[2,3,6],[3,2,9]]){
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i,size,gl.FLOAT,false,stride*4,at*4)
  }
  const wires=wireframe(band,gem.target), wireArray=gl.createVertexArray()
  gl.bindVertexArray(wireArray)
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER,wires,gl.STATIC_DRAW)
  for(const [i,size,at] of [[0,3,0],[1,2,3]]){
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i,size,gl.FLOAT,false,20,at*4)
  }
  gl.bindVertexArray(null)
  const soften=reflectionPass(gl)
  let drawHammer,main
  // 畫布此時還沒顯示，尺寸取自外框，和首格的圖紙相同。
  const {clientWidth:stageW,clientHeight:stageH}=canvas.parentElement
  const rehearsal=choice===8&&stageW&&stageH
    ?draft.rehearse(sheetLayout(stageW,stageH,document.documentElement.classList.contains('in-site')),orient(.015,Math.PI,0)):null
  while(parallel&&startup.some(p=>!gl.getProgramParameter(p,parallel.COMPLETION_STATUS_KHR))){
    if(gl.isContextLost())return null
    await new Promise(requestAnimationFrame)
  }
  function prepareStone(){
    const facets=solitaire.use()
    gl.uniform4fv(facets['planes[0]'],new Float32Array(gem.planes))
    gl.uniform1i(facets.planeCount,gem.planes.length/4)
    main=jewels.use()
    gl.uniform1i(main.hoopVertices,band.hoopVertices)
  }
  gl.disable(gl.DITHER)
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA)
  const alloys=[[.94,.914,.883],[1.,.56,.168],[1.,.434,.277]]
  // 首格送出後，依出場順序預熱其餘光影與鑲座，無須等到第一幕結束。
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    if(gl.isContextLost())return
    for(const pass of [ground,grains,background,ink,jewels,solitaire,vault,fire,sparks])pass.start()
  }))
  // 開播前等其餘場景編譯完成，避免落座前後才由顯示晶片臨時準備而停頓。
  draw.settle=async()=>{
    await rehearsal
    const rest=[ground,grains,background,jewels,solitaire,vault,fire,sparks,ink,wire].map(p=>p.start())
    while(parallel&&rest.some(p=>!gl.getProgramParameter(p,parallel.COMPLETION_STATUS_KHR))){
      if(gl.isContextLost())return
      await new Promise(requestAnimationFrame)
    }
  }
  return draw
  function draw(pose,alloy,quality){
    const {x,y,z,zoom,focus,lift=0,twist=0,dx=0,dy=0,fit=1,flash=0,roll=0,
      time=9,original=false,form=1,grow=1,heat=0,beat=0,gravity=0,temple=0,veil=0,lamp=0,hush=0,fan=0,reach=0}=pose
    const intro=pose.intro
    const method=pose.method??0
    const separate=method===7||method===8
    const w=canvas.clientWidth,h=canvas.clientHeight
    if(!intro?.mirror||quality===2||!w||!h)soften()
    if(!w||!h)return
    // 滿版時維持接近原桌面畫布的像素預算，避免落鑽近拍時臨時重設緩衝。
    const ratio=Math.min(devicePixelRatio||1,2,Math.sqrt([805000,650000,440000][quality]/(w*h)))*[1,.9,.76][quality]
    const width=Math.round(w*ratio),height=Math.round(h*ratio)
    if(canvas.width!==width||canvas.height!==height){
      canvas.width=width
      canvas.height=height
      gl.viewport(0,0,width,height)
    }
    const rot=orient(x,y,z), spin=turnY(twist)
    const full=Math.min(w/2.72,h/3.04)
    const layout=mobile.matches?full:Math.min(full,w*.21)
    const approach=original?1:1+(.043*phase(time,0,1.34)-.025)*(1-phase(time,1.45,3.2))
    // 滿版增加了垂直視野，落座近拍留出戒肩空間。保留三色折射及原有反彈次數。
    const closeUp=mobile.matches||original?1:1-.124*phase(time,3.2,4.86)*(1-phase(time,5.74,6.37))
    let size=(full+(layout-full)*clamp(-dx/.187))*zoom*fit*approach*closeUp
    let offset=dy-.06*clamp(1.5-zoom)*(original?1:fit)
    let center=dx
    if(method===8&&time<1.61){
      const layout=sheetLayout(w,h,document.documentElement.classList.contains('in-site'))
      const weight=1-phase(time,.992,1.61)
      size+=(layout.r/.82-size)*weight
      center+=(layout.cx/w-.5-center)*weight
      offset+=(.5-layout.cy/h-offset)*weight
      // 圖紙的圓心跟著鏡頭焦點走，平面線稿與立體線稿才會重合。
      const [ox,oy,oz]=transform(rot,[0,-focus,0]),reach=size/(1-oz/8)
      draft({...layout,cx:(.5+center)*w+ox*reach,cy:(.5-offset)*h-oy*reach},time,.82*size/layout.r,rot)
    }else draft(null)
    function align(uniforms){
      gl.uniform2f(uniforms.projection,2*size/w,2*size/h)
      gl.uniform2f(uniforms.offset,center*2,offset*2)
      gl.uniformMatrix3fv(uniforms.rotation,false,rot)
    }
    function project(px,py,pz){
      const [a,d,c]=transform(spin,[px,py,pz])
      const [i,j,k]=transform(rot,[a,d+1.515+lift-focus,c])
      return [.5+center+i*size/(1-k/8)/w,.5+offset+j*size/(1-k/8)/h]
    }
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.disable(gl.DEPTH_TEST)
    gl.bindVertexArray(null)
    if(!intro||intro.background>0){
      const b=background.use()
      gl.uniform2f(b.resolution,width,height)
      const aim=project(0,0,0)
      gl.uniform2f(b.anchor,.5+(aim[0]-.5)*phase(time,3.56,4.42),.5+(aim[1]-.5)*phase(time,3.56,4.42))
      gl.uniform1f(b.time,time)
      gl.uniform1f(b.gravity,gravity)
      gl.uniform1f(b.startRadius,size*.695/Math.min(w,h))
      gl.uniform1f(b.temple,temple*(1-hush))
      gl.uniform1f(b.converge,phase(time,4.21,5)*(1-phase(time,5.06,5.97)))
      gl.uniform1f(b.veil,veil)
      gl.uniform1f(b.beat,beat)
      gl.uniform1i(b.phone,mobile.matches)
      gl.uniform1i(b.economy,quality>0)
    }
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

    const contact=intro?.choice===1&&time>.399&&time<1.13
    if(contact||(intro?.choice===9&&time<1.22)||(separate&&time<3.07)){
      const paper=ground.use()
      gl.uniform1i(paper.concept,method||intro.choice)
      gl.uniform1i(paper.phone,mobile.matches)
      gl.uniform2f(paper.resolution,width,height)
      gl.uniform1f(paper.time,time)
      align(paper)
      gl.enable(gl.BLEND)
      const alpha=separate?1-phase(time,method===7?1.4:1.91,3.07):1-phase(time,.873,1.22)
      gl.blendColor(0,0,0,alpha)
      gl.blendFunc(gl.CONSTANT_ALPHA,gl.ONE_MINUS_CONSTANT_ALPHA)
      gl.drawArrays(gl.TRIANGLES,0,3)
      gl.disable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA)
    }
    // 收暗之後鏡牆與背景切面完全退場，只留暖牆，把時間讓給主石與光斑。
    if(temple>0&&hush<1){
      const v=vault.use()
      gl.enable(gl.BLEND)
      gl.uniform1f(v.aspect,width/height)
      gl.uniform2f(v.resolution,width,height)
      gl.uniform1f(v.t,time)
      gl.uniform1f(v.intensity,temple*(1-hush))
      gl.uniform1f(v.glow,beat)
      gl.uniform1f(v.gather,phase(time,4.25,5)*(1-phase(time,5.05,5.94)))
      gl.drawArrays(gl.TRIANGLES,0,3*32*(quality===2?2:4))
      gl.disable(gl.BLEND)
    }
    if(fan>0){
      const c=fire.use()
      gl.bindVertexArray(spotArray)
      align(c)
      gl.uniformMatrix3fv(c.spin,false,spin)
      gl.uniform1f(c.focus,focus)
      gl.uniform1f(c.time,time)
      gl.uniform1f(c.reach,reach)
      gl.uniform1f(c.power,fan)
      gl.uniform1f(c.keep,Math.max(1,(mobile.matches?1.75:2.2)/zoom)**.86)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE,gl.ONE)
      gl.drawArrays(gl.TRIANGLES,0,spotCount)
      gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA)
      gl.disable(gl.BLEND)
      gl.bindVertexArray(null)
    }
    gl.enable(gl.DEPTH_TEST)
    if(!main&&(!intro||(separate&&time>1.914)))prepareStone()
    function light(u){
      align(u)
      gl.uniformMatrix3fv(u.lamp,false,turnY(lamp))
      gl.uniform1f(u.focus,focus)
      gl.uniform1f(u.time,time)
      gl.uniform1f(u.heat,heat)
      gl.uniform3fv(u.metal,alloys[alloy])
    }
    function dress(u){
      gl.uniform1i(u.method,method)
      gl.uniform1f(u.form,form)
      gl.uniformMatrix3fv(u.spin,false,spin)
      gl.uniform1f(u.lift,lift)
      gl.uniform1f(u.grow,grow)
      gl.uniform1f(u.beat,beat)
      gl.uniform1f(u.hush,pose.dim??0)
      gl.uniform1f(u.passage,original?0:phase(time,6.46,7.87))
      gl.uniform1f(u.rimEnd,mobile.matches?3.08:1.19)
      gl.uniform1i(u.original,original)
      // 主石佔滿畫面的落座段最耗顯示晶片。趁落座前收暗時減一次反彈，戒指轉到側面、主石變小後才補回。
      const near=!original&&time>4.86&&time<6.2
      gl.uniform1i(u.maxBounces,quality===0?near?4:5:3)
      gl.uniform1i(u.channels,quality===2?1:3)
    }
    const origin=intro?formFor(intro.choice):null
    const u=intro?origin.use():jewels.use()
    light(u)
    if(intro){
      gl.uniform1f(u.bend,intro.bend??0)
      gl.uniform1f(u.press,intro.press??0)
      gl.uniform1f(u.joinShape,intro.shape)
      gl.uniform1f(u.strike,intro.strike)
      gl.uniform1f(u.joinStudio,intro.studio)
      for(const k of ['fall','impact','spread','sweep','gauge'])gl.uniform1f(u[k],intro[k])
      if(intro.mirror>0){
        gl.uniform1f(u.reflection,intro.mirror)
        gl.uniform1i(u.mirrored,1)
        drawMetal(band.hoopCount)
        if(quality!==2){
          soften(mirror.start(),mirror.use(),width,height,.5+offset)
          origin.use()
        }
        gl.clear(gl.DEPTH_BUFFER_BIT)
      }
      gl.uniform1i(u.mirrored,0)
    }else{
      dress(u)
    }
    if(pose.worked){
      // 新案的戒身已完整成形。只讓戒肩與鑲座從頂點生長，保留原版的收束方式。
      gl.uniform1f(u.grow,1)
      drawMetal(band.hoopCount)
      if(grow>0&&!separate){
        gl.uniform1f(u.grow,grow)
        drawMetal(band.indices.length-band.hoopCount,band.hoopCount)
      }
    }else drawMetal(grow>0?undefined:band.hoopCount)
    if(separate&&time>1.914){
      // 組件與戒身共用模型和深度緩衝，只有各自移入或被筆鋒揭露的時序不同。
      jewels.use()
      align(main)
      gl.uniformMatrix3fv(main.lamp,false,turnY(lamp))
      gl.uniform3fv(main.metal,alloys[alloy])
      gl.uniform1f(main.time,time)
      gl.uniform1f(main.focus,focus)
      gl.uniform1f(main.heat,0)
      gl.uniform1f(main.form,1)
      gl.uniform1i(main.original,0)
      gl.uniform1i(main.method,method)
      gl.uniform1f(main.passage,0)
      drawMetal(band.indices.length-band.hoopCount,band.hoopCount)
    }
    if(pose.showStone!==false){
      if(!intro){
        const facets=solitaire.use()
        light(facets)
        dress(facets)
      }
      // 主石是封閉凸面體，背向鏡頭的切面必被擋住，不必再追一次光。
      gl.enable(gl.CULL_FACE)
      drawGem()
      gl.disable(gl.CULL_FACE)
    }
    if(intro?.choice===6&&intro.raise<1){
      drawHammer??=upload(gl,hammerMesh())
      const tool=hammer.use()
      align(tool)
      for(const k of ['press','bend','raise'])gl.uniform1f(tool[k],intro[k])
      drawHammer()
    }
    // 圖紙退場後，鑲座與主石的線稿留在戒圈上，零件逐件靠上才淡去。
    if(method===8&&time>.95&&time<3){
      const lines=wire.use()
      gl.bindVertexArray(wireArray)
      align(lines)
      gl.uniform1f(lines.time,time)
      gl.uniform1f(lines.focus,focus)
      // 戒圈正側中線的頂點，與圖紙用同一個基準半徑。
      gl.uniform1f(lines.start,.82/band.vertices[(52*44+11)*6])
      gl.enable(gl.BLEND)
      gl.depthMask(false)
      gl.drawArrays(gl.LINES,0,wires.length/5)
      gl.depthMask(true)
      gl.disable(gl.BLEND)
      gl.bindVertexArray(null)
    }
    // 墨金不再拉出金色細帶，鑲座只由筆鋒逐段揭露。藍圖保留定位虛線。
    if(method===8&&time>1.78&&time<3.1){
      const brush=ink.use()
      gl.bindVertexArray(null)
      align(brush)
      gl.uniform1f(brush.time,time)
      gl.uniform1f(brush.focus,focus)
      gl.enable(gl.BLEND)
      gl.depthMask(false)
      gl.uniform1i(brush.guides,true)
      gl.drawArrays(gl.LINES,0,20)
      gl.depthMask(true)
      gl.disable(gl.BLEND)
    }
    const flying=intro?.choice===6&&intro.age>=0&&intro.age<.23
    const spray=intro?.choice===1&&time>.59&&time<.96
    if(spray||flying||(intro?.choice===9&&time<1.16)){
      const grain=grains.use()
      gl.bindVertexArray(null)
      align(grain)
      gl.uniform1i(grain.concept,intro.choice)
      gl.uniform1f(grain.time,time)
      gl.uniform1f(grain.age,intro.age??0)
      gl.uniform1f(grain.bend,intro.bend??0)
      gl.uniform1f(grain.density,ratio*(mobile.matches?.91:1.12))
      gl.enable(gl.BLEND)
      gl.depthMask(false)
      gl.drawArrays(gl.POINTS,0,spray?18:flying?34:Math.round((mobile.matches?4950:11200)*(quality===2?.67:1)))
      gl.depthMask(true)
      gl.disable(gl.BLEND)
    }
    const intensity=intro?intro.star:original?flash:beat
    if(intensity>0){
      const g=sparks.use()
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
