// 只在離線 Edge 的空白頁繪製測試卡。不取用商品照片、麥克風或攝影機。
export async function syntheticMedia(page) {
  const data = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    const paint = (label, color, x) => {
      const { width, height } = canvas
      ctx.fillStyle = color
      ctx.fillRect(0, 0, width, height)
      ctx.fillStyle = '#fff'
      ctx.font = 'bold ' + Math.floor(width / 16) + 'px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('合成測試・非商品', width / 2, height * 0.46)
      ctx.fillText(label, width / 2, height * 0.61)
      ctx.fillRect(x, height * 0.75, width / 10, height / 12)
    }
    canvas.width = 960
    canvas.height = 960
    const photos = ['#265554', '#673949', '#3d4871'].map((color, i) => {
      paint('TEST ' + (i + 1), color, (i + 1) * 200)
      return canvas.toDataURL('image/webp').split(',')[1]
    })
    canvas.width = 480
    canvas.height = 320
    const mimeType = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=vp9'].find(t => MediaRecorder.isTypeSupported(t))
    if (!mimeType) throw Error('本機 Edge 無可用的 MP4 錄製器')
    const stream = canvas.captureStream(15)
    const recorder = new MediaRecorder(stream, { mimeType })
    const chunks = []
    const recorded = new Promise((resolve, reject) => {
      recorder.ondataavailable = e => chunks.push(e.data)
      recorder.onerror = () => reject(Error('測試影片編碼失敗'))
      recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/mp4' }))
    })
    try {
      recorder.start()
      for (let i = 0; i < 36; i++) {
        paint('TEST MP4', '#26304f', 10 + 11 * i)
        await new Promise(resolve => setTimeout(resolve, 70))
      }
      recorder.stop()
      const blob = await recorded
      const reader = new FileReader()
      const video = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = () => reject(Error('讀回測試影片失敗'))
        reader.readAsDataURL(blob)
      })
      return { photos, video, mimeType }
    } finally {
      stream.getTracks().forEach(track => track.stop())
    }
  })
  console.log('合成測試影片', data.mimeType)
  return [...data.photos, data.video].map(value => Buffer.from(value, 'base64'))
}
