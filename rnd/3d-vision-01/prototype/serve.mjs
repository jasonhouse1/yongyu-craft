import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

const port = Number(process.argv[2] ?? 4173)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('請指定 1 至 65535 之間的連接埠。')
  process.exit(1)
}
const document = new URL('./index.html', import.meta.url)
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }
  const path = req.url.split('?')[0]
  if (path !== '/' && path !== '/index.html') {
    res.writeHead(404).end()
    return
  }
  try {
    const html = await readFile(document)
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length })
    res.end(req.method === 'HEAD' ? undefined : html)
  } catch {
    res.writeHead(500).end()
  }
})
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? '連接埠已被使用，請指定其他連接埠。' : '本機預覽無法啟動。')
  process.exitCode = 1
})
server.listen(port, '127.0.0.1', () => console.log('永裕工藝｜本機預覽 http://127.0.0.1:' + port + '/'))
