import 'global-jsdom/register'
import { test, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import InquiryForm from '../app/inquiry/_components/InquiryForm'

// React 需要知道這是 act 測試環境。
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// 用 fetch stub 控制 submitInquiry 的成功/失敗/延遲，不連任何後端。
type FetchResult = { ok: boolean; status: number; json: () => Promise<unknown> }
let nextFetch: (body: Record<string, unknown>, init: RequestInit) => Promise<FetchResult>
before(() => {
  globalThis.fetch = ((_url: string, init: RequestInit) =>
    nextFetch(JSON.parse(String(init.body)), init)) as unknown as typeof fetch
})
afterEach(() => { cleanup(); window.sessionStorage.clear() })

const ok = async (): Promise<FetchResult> => ({ ok: true, status: 200, json: async () => ({ inquiryId: 'x', createdAt: 'now' }) })
const fail = async (): Promise<FetchResult> => ({ ok: false, status: 500, json: async () => ({}) })

async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/您的名字/), '王小明')
  await user.type(screen.getByLabelText(/Email/), 'a@example.test')
  await user.type(screen.getByLabelText(/需求說明/), '請問可以調整尺寸嗎？')
}

test('需求說明與姓名不得只填空白，信箱格式交給後端判斷並聚焦錯誤欄位', async () => {
  let calls = 0
  nextFetch = async () => {
    calls++
    return { ok: false, status: 400, json: async () => ({ details: { fieldErrors: { email: ['invalid email'] } } }) }
  }
  const user = userEvent.setup({ delay: null })
  render(createElement(InquiryForm))
  const submit = screen.getByRole('button', { name: '送出詢價' })
  await user.type(screen.getByLabelText(/您的名字/), '測試')
  await user.type(screen.getByLabelText(/Email/), 'a@example.test')
  await user.click(submit)
  const message = screen.getByLabelText<HTMLTextAreaElement>(/需求說明/)
  assert.equal(document.activeElement, message)
  assert.equal(message.validity.valueMissing, true)
  await user.type(message, '   ')
  await user.click(submit)
  assert.equal(message.validity.customError, true)
  await user.type(message, '請問尺寸？')
  const name = screen.getByLabelText<HTMLInputElement>(/您的名字/)
  await user.clear(name)
  await user.type(name, '  ')
  await user.click(submit)
  assert.equal(name.validity.customError, true)
  await user.type(name, '測試')
  await user.clear(screen.getByLabelText(/Email/))
  await user.type(screen.getByLabelText(/Email/), 'a@b')
  assert.equal(calls, 0)
  await user.click(submit)
  await screen.findByRole('alert')
  const email = screen.getByLabelText(/Email/)
  assert.equal(document.activeElement, email)
  assert.equal(email.getAttribute('aria-invalid'), 'true')
  assert.equal(email.getAttribute('aria-describedby'), 'inquiry-submit-error')
  assert.equal(calls, 1)
})

test('指定作品送出失敗後可直接重試，保留作品、類型與需求，送出前去除首尾空白', async () => {
  const bodies: Record<string, unknown>[] = []
  nextFetch = body => {
    bodies.push(body)
    return bodies.length === 1 ? fail() : ok()
  }
  const user = userEvent.setup({ delay: null })
  render(createElement(InquiryForm, { workId: 'w-1', workTitle: '測試用作品' }))
  await user.type(screen.getByLabelText(/您的名字/), '  測試  ')
  await user.type(screen.getByLabelText(/Email/), 'a@example.test')
  await user.type(screen.getByLabelText(/需求說明/), '  請問價格？  ')
  await user.click(screen.getByRole('button', { name: '送出詢價' }))
  await screen.findByRole('alert')
  await user.click(screen.getByRole('button', { name: '送出詢價' }))
  await screen.findByRole('heading', { name: '詢價已送出' })
  assert.match(screen.getByRole('status').textContent ?? '', /測試用作品/)
  assert.deepEqual(bodies[0], {
    name: '測試', email: 'a@example.test', workId: 'w-1', inquiryType: 'artwork', message: '請問價格？',
  })
  assert.deepEqual(bodies, [bodies[0], bodies[0]])
})

test('鍵盤送出成功後：焦點移到成功標題，且容器為 role=status（aria-live）', async () => {
  nextFetch = ok
  const user = userEvent.setup({ delay: null })
  render(createElement(InquiryForm))
  await fillRequired(user)
  // 以鍵盤在 Email 欄按 Enter 觸發表單送出（純鍵盤路徑）。
  await user.type(screen.getByLabelText(/Email/), '{Enter}')
  const heading = await screen.findByRole('heading', { name: '詢價已送出' })
  await waitFor(() => assert.equal(document.activeElement, heading))
  assert.equal(heading.getAttribute('tabindex'), '-1')
  assert.ok(screen.getByRole('status'), '成功區塊應為 role=status')
})

test('送出失敗：顯示 role=alert，按鈕 aria-describedby 指向存在的錯誤 id', async () => {
  nextFetch = fail
  const user = userEvent.setup({ delay: null })
  render(createElement(InquiryForm))
  await fillRequired(user)
  await user.click(screen.getByRole('button', { name: '送出詢價' }))
  const alertEl = await screen.findByRole('alert')
  const btn = screen.getByRole('button')
  const describedby = btn.getAttribute('aria-describedby')
  assert.equal(describedby, 'inquiry-submit-error', '失敗時按鈕應 describedby 指向錯誤訊息')
  // 該 id 實際存在，且正是那個 alert 元素。
  assert.equal(document.getElementById('inquiry-submit-error'), alertEl)
})

test('成功後無錯誤 alert；idle 時按鈕不帶 aria-describedby（describedby 只在錯誤時出現）', async () => {
  nextFetch = ok
  const user = userEvent.setup({ delay: null })
  render(createElement(InquiryForm))
  // idle：按鈕尚無 describedby
  assert.equal(screen.getByRole('button').getAttribute('aria-describedby'), null)
  await fillRequired(user)
  await user.click(screen.getByRole('button', { name: '送出詢價' }))
  await screen.findByRole('heading', { name: '詢價已送出' })
  assert.equal(screen.queryByRole('alert'), null, '成功後不應有錯誤 alert')
})

test('提交中：按鈕 disabled + aria-busy，防止重複送出', async () => {
  let release!: (v: FetchResult) => void
  nextFetch = () => new Promise<FetchResult>((r) => { release = r })
  const user = userEvent.setup({ delay: null })
  render(createElement(InquiryForm))
  await fillRequired(user)
  await user.click(screen.getByRole('button', { name: '送出詢價' }))
  const btn = screen.getByRole('button')
  await waitFor(() => {
    assert.equal(btn.hasAttribute('disabled'), true, '提交中按鈕應 disabled')
    assert.equal(btn.getAttribute('aria-busy'), 'true', '提交中按鈕應 aria-busy=true')
  })
  // 釋放請求並等成功狀態收斂（避免 act 警告）。
  release(await ok())
  await screen.findByRole('heading', { name: '詢價已送出' })
})

test('回應不完整不顯示成功，重整沿用識別，不保留表單個資，成功重整不再送出', async () => {
  const attempts: (string | null)[] = []
  nextFetch = async (_, init) => {
    attempts.push(new Headers(init.headers).get('Idempotency-Key'))
    return attempts.length === 1 ? { ok: true, status: 200, json: async () => ({}) } : ok()
  }
  const user = userEvent.setup({ delay: null })
  const first = render(createElement(InquiryForm))
  await fillRequired(user)
  await user.click(screen.getByRole('button'))
  await screen.findByRole('alert')
  assert.ok(attempts[0])
  assert.doesNotMatch(JSON.stringify(window.sessionStorage), /王小明|a@example\.test|調整尺寸/)
  first.unmount()
  const second = render(createElement(InquiryForm))
  await screen.findByText(/上次送出結果尚未確認/)
  await fillRequired(user)
  await user.click(screen.getByRole('button'))
  await screen.findByRole('heading')
  second.unmount()
  render(createElement(InquiryForm))
  await screen.findByText(/稍早已送出/)
  assert.deepEqual(attempts, [attempts[0], attempts[0]])
  await user.click(screen.getByRole('button', { name: '另填一筆詢價' }))
  assert.equal(screen.getByLabelText<HTMLInputElement>(/Email/).value, '')
})

// 註：螢幕報讀器實際播報、以及 375/390px 視覺斷點，jsdom 無版面與 AT，標記為未在此驗證。
// NOT_RUN: screen-reader actual announcement (requires real AT).
// NOT_RUN: 375/390px responsive layout (jsdom has no layout engine).

test('多位元 JSON 依上限攔截，413 保留草稿，縮短後可送', async () => {
  const { INQUIRY_BODY_LIMIT, submitInquiry } = await import('../lib/api')
  const body = { name: '測試', email: 'test@example.invalid', message: '' }
  const available = INQUIRY_BODY_LIMIT - new TextEncoder().encode(JSON.stringify(body)).length
  const exact = '詢'.repeat(Math.floor(available / 3)) + 'a'.repeat(available % 3)
  let calls = 0
  nextFetch = async () => { calls++; return ok() }
  await assert.rejects(submitInquiry({ ...body, message: exact + '詢' }, 'test'), { message: 'size' })
  assert.equal(calls, 0)
  await submitInquiry({ ...body, message: exact }, 'test')
  assert.equal(calls, 1)

  nextFetch = async () => ({ ok: false, status: 413, json: async () => ({}) })
  const user = userEvent.setup({ delay: null })
  render(createElement(InquiryForm))
  await fillRequired(user)
  const message = screen.getByLabelText<HTMLTextAreaElement>(/需求說明/)
  const original = message.value
  const button = screen.getByRole('button', { name: '送出詢價' })
  await user.click(button)
  assert.match((await screen.findByRole('alert')).textContent ?? '', /請縮短/)
  assert.equal(message.value, original)
  await user.clear(message)
  await user.type(message, '詢問尺寸')
  nextFetch = ok
  await user.click(button)
  await screen.findByRole('heading', { name: '詢價已送出' })
})
