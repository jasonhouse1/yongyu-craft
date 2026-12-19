import { once } from 'node:events'
import { retryCases } from './release-retry.mjs'

export default async function check(context) {
  if (!process.send) throw Error('缺少隔離驗收父程序')
  await retryCases(context, async (id, stage) => {
    const reply = once(process, 'message', { signal: AbortSignal.timeout(15000) })
    process.send(id + '/' + stage)
    if ((await reply)[0] !== 'ok') throw Error(id + ' 實庫查核失敗')
  })
}
