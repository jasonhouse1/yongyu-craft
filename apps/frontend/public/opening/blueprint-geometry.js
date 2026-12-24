// 只讀繪圖器已建立的網格。正視沿 +Z 看，側視沿 +X 看，俯視沿 +Y 看。
// 內部座標以戒圈中線半徑為 100，圖面不顯示任何生產尺寸。
const fmt=v=>Math.round(v*100)/100
const xy=([x,y])=>fmt(x)+' '+fmt(y)
const line=points=>'M'+points.map(xy).join('L')
const loop=points=>line(points)+'Z'
const front=([x,y])=>[x,-y]
const side=([,y,z])=>[z,-y]
const top=([x,,z])=>[x,z]
const read=(mesh,index)=>mesh.vertices.slice(index*6,index*6+3)

function rowsOf(band){
  let start=0
  function part(n,m){
    const rows=Array.from({length:n},(_,i)=>Array.from({length:m},(_,j)=>read(band,start+i*m+j)))
    start+=n*m
    return rows
  }
  const hoop=part(209,44)
  const bridge=[part(41,18),part(41,18)]
  const claws=Array.from({length:6},()=>({leg:part(25,18),cap:part(13,18),bead:part(13,20)}))
  const collar=part(101,14)
  if(start*6!==band.vertices.length)throw Error('工藝圖與戒圈的分段不符')
  return {hoop,bridge,claws,collar}
}

// 取沿曲線各截面的投影極值。兩側曲線保留戒肩收窄、爪根與爪尖的厚度。
function outline(rows,view){
  const centers=rows.map(row=>view(row.reduce((sum,p)=>sum.map((v,j)=>v+p[j]/row.length),[0,0,0])))
  const a=[],b=[]
  rows.forEach((row,i)=>{
    const [x,y]=centers[Math.min(i+1,rows.length-1)]
    const [s,t]=centers[Math.max(0,i-1)]
    const weight=([u,v])=>(x-s)*v-(y-t)*u
    const points=row.map(view).sort((p,q)=>weight(p)-weight(q))
    a.push(points[0]);b.push(points.at(-1))
  })
  return loop([...a,...b.reverse()])
}

// 切面各自擁有頂點。同一平面的多邊形只畫周界，不畫三角化的對角線。
function facets(gem,axis,project){
  let result=''
  for(let start=0;start<gem.vertices.length;){
    const normal=gem.vertices.slice(start+3,start+6)
    let end=start+6
    while(end<gem.vertices.length&&normal.every((v,i)=>gem.vertices[end+3+i]===v))end+=6
    if(normal[axis]>.00001){
      const points=[]
      for(let j=start;j<end;j+=6)points.push(project(read(gem,j/6)))
      result+=loop(points)
    }
    start=end
  }
  return result
}

export function projections(band,gem){
  const {hoop,bridge,claws,collar}=rowsOf(band)
  const radius=hoop[52][11][0]
  const k=100/radius
  const view=fn=>p=>fn(p).map(v=>v*k)
  const face=view(front),profile=view(side),plan=view(top)
  const rail=j=>loop(hoop.map(row=>face(row[j])))
  const [outer,inner]=[hoop[52][0][0],hoop[52][22][0]].map(v=>v*k)
  // 主石的縮放與落座高度對照 forge.js，和開場結束時一樣沒有旋轉或升降。
  const stone=p=>p.map((v,i)=>v*.495+(i===1?1.515:0))
  const elevation=facets(gem,2,p=>face(stone(p)))
  const lateral=facets(gem,0,p=>profile(stone(p)))
  const table=facets(gem,1,p=>plan(stone(p)))
  const axisY=profile(stone([0,0,0]))[1]
  const seat=(claw,project)=>outline(claw.leg,project)+outline(claw.cap,project)
  const tips=claws.map(({bead})=>plan(bead[0][0]))
  const guides=tips.map(([x,y])=>line([[0,0],[x*1.39,y*1.39]])).join('')
  const pin=({cap,bead})=>outline(cap,plan)+loop(bead[6].map(plan))
  const half=hoop.slice(0,105)
  const across=[...hoop.slice(156,208),...hoop.slice(0,53)]
  const section=claws.filter(({bead})=>Math.abs(bead[0][0][0])<1e-6)
  // 通過兩枚相對爪的中剖面。只取切面與主石、環箍的實際交線。
  const cut=new Map()
  for(let i=0;i<gem.vertices.length/6;i++){
    const p=read(gem,i)
    if(Math.abs(p[0])<1e-7)cut.set(xy(profile(stone(p))),profile(stone(p)))
  }
  const angle=([x,y])=>Math.atan2(y-axisY,x)
  const girdle=loop([...cut.values()].sort((a,b)=>angle(a)-angle(b)))
  const base=loop(hoop[0].map(profile))
  const hoops=[25,75].map(i=>loop(collar[i].map(profile))).join('')
  return {
    outer,inner,axisY,tips,guides,
    face:rail(0)+rail(22),construction:rail(11),
    head:elevation+bridge.map(rows=>outline(rows,face)).join('')+
      claws.slice(0,3).map(c=>seat(c,face)).join('')+outline(collar.slice(0,51),face),
    profile:outline(half,profile)+loop(hoop[0].map(profile))+loop(hoop[104].map(profile))+lateral+claws.filter(c=>c.bead[0][0][0]>=-1e-6)
      .map(c=>seat(c,profile)).join('')+outline(collar.slice(25,76),profile),
    plan:[-1,1].map(sign=>outline(across.filter(row=>sign*row[11][0]>.47),plan)).join('')+
      loop(hoop[52].map(plan))+loop(hoop[156].map(plan)),table,pins:claws.map(pin),
    section:girdle+section.map(c=>seat(c,profile)).join('')+base+hoops,
    hatching:section.map(({leg})=>leg.slice(1,-1).filter((_,i)=>i%2===0)
      .map((row,i)=>line([profile(row[0]),profile(leg[2+2*i][9])])).join('')).join('')
  }
}
