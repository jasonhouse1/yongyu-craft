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
  // 序列化與回滾只是記憶體模擬，並非 PostgreSQL 隔離等級的驗收。
  let queue = Promise.resolve()
  const prisma = {
    async $transaction(fn, options) {
      if (options?.isolationLevel === 'ReadCommitted') faults.onInquiryTransaction?.()
      const task = queue.then(async () => {
        const saved = structuredClone({ rows, events })
        const tx = {
          ...prisma,
          async $executeRaw(strings, key) {
            if (options?.isolationLevel !== 'ReadCommitted'
              || !strings.join('?').includes('pg_advisory_xact_lock(hashtextextended(?, 0))')) {
              throw Error('TEST inquiry transaction lock contract')
            }
            await faults.afterInquiryLock?.(key)
            return 1
          },
          async $queryRaw(strings, id, aggregateId, eventType, retryCount, status, lastRetryAt) {
            if (strings.join('?').includes('clock_timestamp()')) return [{ now: new Date() }]
            if (strings.join('?').includes('FROM "outbox_events"')) {
              return events.filter(event => matches(event, {
                eventId: id, aggregateId, eventType, retryCount, aggregateType: 'inquiry', status, lastRetryAt,
              })).map(event => ({ eventId: event.eventId }))
            }
            if (!strings.join('?').includes('WHERE "id" = ? AND "status" = \'published\' FOR SHARE')) {
              throw Error('TEST inquiry work lock contract')
            }
            return works.filter(w => w.id === id && w.status === 'published').map(w => ({ id: w.id }))
          },
        }
        // 容量測試可接到同一個離線 pg.Pool，讓每筆交易實際借還一個槽。
        const release = await faults.acquireTransaction?.(options)
        try { return await fn(tx) } catch (error) {
          rows.splice(0, rows.length, ...saved.rows)
          events.splice(0, events.length, ...saved.events)
          throw error
        } finally {
          release?.()
        }
      })
      queue = task.catch(() => {})
      return task
    },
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
      async findUnique({ where, select }) {
        await faults.beforeReadInquiry?.()
        return project(rows.find(row => row.id === where.id) ?? null, select)
      },
      async findMany({ where, skip = 0, take = rows.length, select, cursor }) {
        const ordered = rows.filter(row => matches(row, where))
          .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
        const start = skip + (cursor ? ordered.findIndex(r => r.id === cursor.id) : 0)
        return ordered.slice(start, start + take).map(row => project(row, select))
      },
      async count({ where }) { return (await this.findMany({ where })).length },
      async updateMany({ where, data }) {
        const row = await this.findUnique({ where })
        if (!row || (where.updatedAt && +row.updatedAt !== +where.updatedAt)) return { count: 0 }
        Object.assign(row, { updatedAt: new Date(Math.max(Date.now(), +row.updatedAt + 1)) }, data)
        return { count: 1 }
      },
    },
    outboxEvent: {
      async createMany({ data }) {
        for (const event of data) {
          events.push({ ...event, eventId: crypto.randomUUID(), retryCount: 0, createdAt: new Date() })
          if (faults.enqueue) throw Error('TEST enqueue unavailable')
        }
        return { count: data.length }
      },
      async findMany({ where, take = events.length, select }) {
        return events.filter(event => matches(event, where)).slice(0, take).map(row => project(row, select))
      },
      async updateManyAndReturn({ where, data, select }) {
        const found = events.filter(event => matches(event, where))
        await this.updateMany({ where, data })
        return found.map(event => project(event, select))
      },
      async updateMany({ where, data }) {
        if (faults.ack && data.status === 'processed') throw Error('TEST ack unavailable')
        const found = events.filter(event => matches(event, where))
        const { retryCount, ...patch } = data
        for (const event of found) {
          if (retryCount) event.retryCount += retryCount.increment
          Object.assign(event, patch)
        }
        return { count: found.length }
      },
    },
  }
  function matches(row, where) {
    return Object.entries(where).every(([key, value]) => {
      if (value?.in) return value.in.includes(row[key])
      if (value?.lt !== undefined) return row[key] < value.lt && (value.gte === undefined || row[key] >= value.gte)
      if (value?.lte !== undefined) return row[key] != null && row[key] <= value.lte
      if (value === null) return row[key] == null
      if (value instanceof Date) return +row[key] === +value
      if (value === undefined) return true
      return value === row[key]
    })
  }
  const transport = {
    async send(mail) {
      const recipient = mail.to === 'test-inbox@example.invalid' ? 'studio' : 'customer'
      if (faults.mail || faults[recipient] === 'reject') return { data: null, error: { statusCode: 422 } }
      inbox.push(mail)
      if (faults[recipient] === 'timeout') throw Error('TEST ' + mail.to)
      if (faults[recipient] === 'missing') return { data: {}, error: null }
      if (faults[recipient] === 'network') return { data: null, error: { statusCode: null } }
      return { data: { id: String(inbox.length) }, error: null }
    },
  }
  const express = loadPackage(path.join(root, '../node_modules/express'))
  const modules = new Map([
    ['express', express],
    ['zod', loadPackage(path.join(root, '../node_modules/zod'))],
    ['node:crypto', crypto],
    ['express-rate-limit', loadPackage(path.join(root, '../node_modules/express-rate-limit'))],
    ['node:util', loadPackage('node:util')],
    ['resend', { Resend: class { emails = transport } }],
    ['shared/db/prisma', { prisma }],
    // 僅測畫面的更新／衝突流程。資料庫版本保證由實庫套件驗收。
    ['modules/admin/inquiry-status', { updateInquiryStatus: args => prisma.inquiry.updateMany(args) }],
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
    if (!/^(modules\/(inquiry\/inquiry(?:\.(controller|service|repository|events|subscribers)|-products|-mail-claim)|admin\/(admin-inquiries\.controller|inquiry-reconciliation))|shared\/(shutdown|middleware\/(admin-auth\.middleware|inquiry-limits)|email\/email\.service|outbox\/(outbox-processor|poll-loop)))$/.test(id)) {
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
  const { processInquiryMail } = load('modules/inquiry/inquiry.subscribers')
  const app = express()
  const api = {
    app, rows, events, inbox, log, faults, request, poll: processInquiryMail,
    fillAdminLogin: page => page.getByLabel("ADMIN KEY").fill(session),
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
