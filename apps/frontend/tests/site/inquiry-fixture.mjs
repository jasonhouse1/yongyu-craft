import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
// 僅供離線測試。執行後端原始碼，依賴採白名單，絕不載入 server、DB 或郵件 SDK。
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import crypto from 'node:crypto'
const loadPackage = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../backend/src')

function inquiryFixture(works = []) {
  const rows = [], events = [], inbox = [], log = []
  const faults = { enqueue: false, mail: false, configured: true }
  const prisma = {
    work: {
      async findFirst({ where }) {
        return works.find(w => w.id === where.id && w.status === where.status) ?? null
      },
    },
    inquiry: {
      async create({ data }) {
        if (data.id && rows.some(row => row.id === data.id)) throw Object.assign(Error('duplicate'), { code: 'P2002' })
        const row = { ...data, id: data.id ?? crypto.randomUUID(), createdAt: new Date() }
        rows.unshift(row)
        return row
      },
      async findUnique({ where }) { return rows.find(row => row.id === where.id) ?? null },
      async findMany({ where, skip = 0, take = rows.length }) {
        return rows.filter(row => !where.status || row.status === where.status).slice(skip, skip + take)
      },
      async count({ where }) { return (await this.findMany({ where })).length },
      async update({ where, data }) { return Object.assign(await this.findUnique({ where }), data) },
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
  // Express 僅替代路由註冊與 res 介面。驗證規則、狀態碼、寫入、訂閱與輪詢使用專案實作。
  const modules = new Map([
    ['express', { Router: () => ({
      use() {},
      get(route, fn) { this['GET ' + route] = fn },
      post(route, fn) { this['POST ' + route] = fn },
      put(route, fn) { this['PUT ' + route] = fn },
    }) }],
    ['zod', fs.existsSync(path.join(root, '../node_modules/zod/package.json'))
      ? loadPackage(path.join(root, '../node_modules/zod')) : loadPackage('next/dist/compiled/zod')],
    ['node:crypto', crypto],
    ['resend', { Resend: class { emails = transport } }],
    ['shared/db/prisma', { prisma }],
    ['shared/middleware/admin-auth.middleware', { adminAuthMiddleware: () => {} }],
  ])
  const env = {
    RESEND_FROM_EMAIL: 'test-studio@example.invalid',
    INQUIRY_NOTIFY_EMAIL: 'test-inbox@example.invalid',
    get RESEND_API_KEY() { return faults.configured },
  }
  function load(id) {
    if (modules.has(id)) return modules.get(id)
    if (!/^(modules\/(inquiry\/inquiry\.(controller|service|repository|subscribers)|admin\/admin-inquiries\.controller)|shared\/(email\/email\.service|outbox\/outbox-processor))$/.test(id)) {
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
  async function request(route, { body, headers = {}, query = {}, params = {} } = {}) {
    const result = { status: 200 }
    const router = route.startsWith('POST') ? inquiryRouter : adminInquiriesRouter
    await router[route]({ body, query, params, get: name => headers[name.toLowerCase()] }, {
      status(code) { result.status = code; return this },
      json(value) { result.body = JSON.parse(JSON.stringify(value)) },
    })
    return result
  }
  return { rows, events, inbox, log, faults, request, poll: () => outboxProcessor.processPending() }
}

export { inquiryFixture }
