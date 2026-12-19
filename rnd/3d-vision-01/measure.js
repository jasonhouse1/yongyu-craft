// 在已顯示全貌的獨立原型頁面上，以開發者工具執行。只在本頁記憶體中取樣。
// 前五秒全貌，後五秒主鑽。透過與實際按鍵相同的事件路徑驅動，記錄實際繪圖回呼。
(async () => {
  if (film || tween || !draw || document.hidden) throw Error('請先回到全貌，待畫面穩定再量測')
  const times = []
  const render = draw
  const start = performance.now()
  let closeUp = false
  draw = (...args) => {
    times.push(document.timeline.currentTime)
    render(...args)
  }
  try {
    while (performance.now() - start < 10000) {
      if (document.hidden) throw Error('量測期間頁面須維持前景')
      if (!closeUp && performance.now() - start >= 5000) {
        views[1].click()
        closeUp = true
      } else if (!tween) {
        canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
      }
      await new Promise(requestAnimationFrame)
    }
  } finally {
    draw = render
  }
  const elapsed = performance.now() - start
  const intervals = times.slice(1).map((time, i) => time - times[i]).sort((a, b) => a - b)
  const percentile = q => intervals[Math.ceil(intervals.length * q) - 1]
  const round = n => Math.round(n * 100) / 100
  return {
    ms: round(elapsed), frames: times.length, medianFps: round(1000 / percentile(.5)),
    averageFps: round(times.length * 1000 / elapsed), p95ms: round(percentile(.95)),
    firstPaint: performance.getEntriesByName('first-paint')[0]?.startTime,
    contentPaint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
    interactive: round(performance.getEntriesByName('ring-next-frame')[0].startTime),
    transferred: performance.getEntriesByType('navigation')[0].transferSize
  }
})()
