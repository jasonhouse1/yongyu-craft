import { parseArgs } from 'node:util'
import { auditMedia, formatText } from './audit.mjs'
let format = process.argv.includes('json') || process.argv.includes('--format=json') ? 'json' : 'text'
let report
try {
  const { values } = parseArgs({ strict: true, allowPositionals: false, options: {
    'media-root': { type: 'string' }, 'public-root': { type: 'string' }, references: { type: 'string' }, format: { type: 'string', default: 'text' }, help: { type: 'boolean' },
  } })
  if (!['text','json'].includes(values.format)) throw new Error('ARGS')
  format = values.format
  if (values.help) { process.stdout.write('用法：node tools/media-audit/cli.mjs --media-root <合成本機目錄> [--public-root <舊public根>] [--references <引用JSON>] [--format text|json]\n只讀metadata及指定JSON，不連網、不修改媒體；未見引用不等於可刪。\n'); process.exit(0) }
  report = await auditMedia({ mediaRoot: values['media-root'], publicRoot: values['public-root'], references: values.references })
} catch { report = { schemaVersion: 1, status: 'input_or_scan_error', exitCode: 2, scanComplete: false, capacity: null, references: null, files: [], errors: [{ code: 'INPUT_ARGS' }] } }
process.stdout.write(format === 'json' ? JSON.stringify(report, null, 2) + '\n' : formatText(report))
process.exitCode = report.exitCode
