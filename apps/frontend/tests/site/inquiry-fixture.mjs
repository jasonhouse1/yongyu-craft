import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
// 僅供離線測試。執行後端原始碼，依賴採白名單，絕不載入 server、DB 或郵件 SDK。
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import crypto from 'node:crypto'
import { once } from 'node:events'
const loadPackage = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../backend/src')

function inquiryFixture(works = []) {
  const rows = [], events = [], inbox = [], log = []
  const faults = { enqueue: false, mail: false, configured: true }
  const project = (row, select) => row && select ? Object.fromEntries(Object.keys(select).map(k => [k, row[k]])) : row
  const prisma = {
    async $transaction(fn) { return fn(prisma) },
    work: {
      async findFirst({ where }) {
        return works.find(w => w.id === where.id && w.status === where.status) ?? null
      },
    },
    inquiry: {
      async create({ data }) {
        if (data.id && rows.some(row => row.id === data.id)) throw Object.assign(Error('duplicate'), { code: 'P2002' })
        const row = { ...data, id: data.id ?? crypto.randomUUID(), adminNote: null, updatedAt: new Date(), createdAt: new Date() }
        rows.unshift(row)
        return row
      },
      async findUnique({ where, select }) { return project(rows.find(row => row.id === where.id) ?? null, select) },
      async findMany({ where, skip = 0, take = rows.length, select }) {
        return rows.filter(row => !where.status || row.status === where.status)
          .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
          .slice(skip, skip + take).map(row => project(row, select))
      },
      async count({ where }) { return (await this.findMany({ where })).length },
      async updateMany({ where, data }) {
        const row = await this.findUnique({ where })
        if (!row || (where.updatedAt && +row.updatedAt !== +where.updatedAt)) return { count: 0 }
        Object.assign(row, data, { updatedAt: new Date() })
        return { count: 1 }
      },
    },
    outboxEvent: {
      async create({ data }) {
        if (faults.enqueue) throw Error('TEST enqueue unavailable')
        events.push({ ...data, eventId: crypto.randomUUID(), retryCount: 0 })
      },
      async findMany({ where, take }) {
        return events.filter(e => e.status === where.status && e.retryCount < where.retryCount.lt).slice(0, take)
      },
      async update({ where, data }) {
        const row = events.find(e => e.eventId === where.eventId)
        const { retryCount, ...patch } = data
        if (retryCount) row.retryCount += retryCount.increment
        Object.assign(row, patch)
      },
    },
  }
  const transport = {
    async send(mail) {
      if (faults.mail) return { data: null, error: { message: 'TEST rejected' } }
      inbox.push(mail)
      return { data: { id: String(inbox.length) }, error: null }
    },
  }
  const express = loadPackage(path.join(root, '../node_modules/express'))
  const modules = new Map([
    ['express', express],
    ['zod', loadPackage(path.join(root, '../node_modules/zod'))],
    ['node:crypto', crypto],
    ['resend', { Resend: class { emails = transport } }],
    ['shared/db/prisma', { prisma }],
  ])
  const session = crypto.randomUUID()
  const env = {
    ADMIN_SECRET_KEY: session,
    RESEND_FROM_EMAIL: 'test-studio@example.invalid',
    INQUIRY_NOTIFY_EMAIL: 'test-inbox@example.invalid',
    get RESEND_API_KEY() { return faults.configured },
  }
  function load(id) {
    if (modules.has(id)) return modules.get(id)
    if (!/^(modules\/(inquiry\/inquiry\.(controller|service|repository|subscribers)|admin\/admin-inquiries\.controller)|shared\/(middleware\/admin-auth\.middleware|email\/email\.service|outbox\/outbox-processor))$/.test(id)) {
      throw Error('未核准測試相依 ' + id)
    }
    const source = fs.readFileSync(path.join(root, id + '.ts'), 'utf8')
    const js = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText
    const exports = {}
    modules.set(id, exports)
    const localRequire = spec => load(spec.startsWith('.') ? path.posix.join(path.posix.dirname(id), spec) : spec)
    new Function('exports', 'require', 'process', 'console', 'crypto', js)(
      exports, localRequire, { env }, { error: (...args) => log.push(args) }, crypto,
    )
    return exports
  }
  const { inquiryRouter } = load('modules/inquiry/inquiry.controller')
  const { adminInquiriesRouter } = load('modules/admin/admin-inquiries.controller')
  load('modules/inquiry/inquiry.subscribers').registerInquirySubscribers()
  const { outboxProcessor } = load('shared/outbox/outbox-processor')
  const app = express()
  const api = {
    app, rows, events, inbox, log, faults, request, poll: () => outboxProcessor.processPending(),
    authorize: (page, url) => page.context().addCookies([{ name: 'admin_key', value: session, url }]),
  }
  app.use(express.json())
  app.use('/api/admin/inquiries', async (_req, res, next) => {
    if (faults.pause) await faults.pause
    if (faults.admin) return res.status(faults.admin).json({})
    next()
  }, adminInquiriesRouter)
  app.use('/api/inquiries', (_req, res, next) => {
    const send = res.json.bind(res)
    res.json = body => api.delay ? setTimeout(() => send(body), api.delay) : send(body)
    next()
  }, inquiryRouter)
  async function request(route, { body, headers = {}, query = {}, params = {} } = {}) {
    const server = app.listen(0, '127.0.0.1')
    try {
      await once(server, 'listening')
      const [method, suffix] = route.split(' ')
      const base = method === 'POST' ? '/api/inquiries' : '/api/admin/inquiries'
      const url = new URL(base + suffix.replace(':id', params.id), 'http://127.0.0.1:' + server.address().port)
      url.search = new URLSearchParams(query)
      const res = await fetch(url, {
        method, body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(method !== 'POST' && { 'x-admin-key': session }), ...headers },
      })
      return { status: res.status, body: await res.json() }
    } finally {
      server.close()
    }
  }
  return api
}

export { inquiryFixture }
