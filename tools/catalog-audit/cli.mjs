import { parseArgs } from 'node:util'
import { analyzeCatalog, exitCode, formatText, inputFailure, InputError } from './audit.mjs'
import { readCatalogFile } from './input.mjs'

const args = process.argv.slice(2)
let format = args.some((arg, index) => arg === '--format=json' || arg === '--format' && args[index + 1] === 'json') ? 'json' : 'text'
let report
try {
  let parsed
  try { parsed = parseArgs({ args, allowPositionals: true, strict: true, options: { format: { type: 'string', default: 'text' }, help: { type: 'boolean' } } }) }
  catch { throw new InputError('INPUT_ARGS', '參數無效；使用 --help 查看用法') }
  if (!['text', 'json'].includes(parsed.values.format)) throw new InputError('INPUT_ARGS', 'format 只接受 text 或 json')
  format = parsed.values.format
  if (parsed.values.help) {
    process.stdout.write('用法：node tools/catalog-audit/cli.mjs <本機快照.json> [--format text|json]\n只讀取指定檔案、報告到 stdout；不連網、不修改資料。\n')
  } else {
    if (parsed.positionals.length !== 1) throw new InputError('INPUT_ARGS', '必須且只能指定一個本機 JSON 檔案')
    report = analyzeCatalog(await readCatalogFile(parsed.positionals[0]))
  }
} catch (error) { report = inputFailure(error) }
if (report) {
  process.stdout.write(format === 'json' ? JSON.stringify(report, null, 2) + '\n' : formatText(report))
  process.exitCode = exitCode(report)
}
