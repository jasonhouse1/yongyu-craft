// 本機研發頁面載入完成後，在瀏覽器開發工具執行。取樣一整段實際播放，不發送資料。
(async()=>{
  const $=selector=>document.querySelector(selector)
  if(document.hidden||$('#play').disabled)throw Error('請在前景等候立體畫面載入')
  const end=Number($('#seek').max)
  const ms=[],heap=[],sizes=new Set()
  let previous, peakPixels=0, interrupted=false
  const onHide=()=>{if(document.hidden)interrupted=true}
  document.addEventListener('visibilitychange',onHide)
  try{
    $('[data-version="2"]').click()
    $('#replay').click()
    do{
      const timestamp=await new Promise(requestAnimationFrame)
      const {width,height}=$('canvas')
      sizes.add(width+'×'+height)
      peakPixels=Math.max(peakPixels,width*height)
      if(previous!==undefined)ms.push(timestamp-previous)
      previous=timestamp
      if(performance.memory)heap.push(performance.memory.usedJSHeapSize)
      if(interrupted||($('#play').title==='播放'&&Number($('#seek').value)<end))throw Error('量測中斷')
    }while(Number($('#seek').value)<end||$('#play').title!=='播放')
  }finally{document.removeEventListener('visibilitychange',onHide)}
  let cursor=0
  const longestFrames=ms.map(dt=>{cursor+=dt;return [Math.round(cursor),Math.round(dt*10)/10]})
    .sort((a,b)=>b[1]-a[1]).slice(0,5)
  const ordered=ms.slice().sort((a,b)=>a-b)
  const q=p=>ordered[Math.ceil(p*ms.length)-1]
  const round=x=>Math.round(x*100)/100
  const gl=$('canvas').getContext('webgl2')
  const info=gl.getExtension('WEBGL_debug_renderer_info')
  const entries=performance.getEntriesByType('navigation').concat(performance.getEntriesByType('resource'))
  return {
    viewport:[innerWidth,innerHeight,devicePixelRatio],gpu:info&&gl.getParameter(info.UNMASKED_RENDERER_WEBGL),
    firstPaintMs:performance.getEntriesByName('first-paint')[0]?.startTime,
    firstDrawMs:round(performance.getEntriesByName('ring-drawn')[0].startTime),
    interactiveMs:round(performance.getEntriesByName('ring-next-frame')[0].startTime),
    elapsed:round(ms.reduce((a,b)=>a+b,0)),frames:ms.length+1,medianFps:round(1000/q(.5)),p95ms:round(q(.95)),
    worstMs:round(q(1)),over33:ms.filter(t=>t>33.5).length,
    missed60:ms.reduce((n,t)=>n+Math.max(0,Math.round(t*60/1000)-1),0),
    longestFrames,peakHeapBytes:heap.length?Math.max(...heap):null,peakPixels,sizes:[...sizes],
    transferBytes:entries.reduce((n,e)=>n+e.transferSize,0),bodyBytes:entries.reduce((n,e)=>n+e.encodedBodySize,0)
  }
})()
