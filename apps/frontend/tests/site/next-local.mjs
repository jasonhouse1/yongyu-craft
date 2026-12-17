// 由 run.mjs 的隔離目錄啟動，僅接受 loopback。禁止 Next 開發模式查詢版本或下載字型。
import net from 'node:net'
import http from 'node:http'
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const opts = Array.isArray(args[0]) ? args[0][0] : args[0]
  const host = typeof opts === 'object' ? opts?.host : typeof args[1] === 'string' ? args[1] : undefined
  if (host && !['127.0.0.1', 'localhost', '::1'].includes(host)) throw Error('僅允許本機連線')
  return connect.apply(this, args)
}

const { default: next } = await import('next')
const host = '127.0.0.1'
const app = next({ dev: true, dir: process.cwd(), hostname: host, webpack: true })
const handle = app.getRequestHandler()
const server = http.createServer((req, res) => handle(req, res))
app.prepare().then(() => server.listen(0, host, () => process.send(server.address().port)))
process.on('disconnect', () => process.exit(0))
