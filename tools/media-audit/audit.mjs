import { localPath, verifyChain, within, safeRelative, fail, AuditError } from './path-policy.mjs'
import { readReferences, mapReference } from './references.mjs'
import { scanRoots } from './scan.mjs'

export async function auditMedia(input, options = {}) {
  try {
    // Validate ALL lexical inputs before ANY filesystem calls.
    const roots = [{ name: 'media', path: localPath(input.mediaRoot) }]
    if (input.publicRoot) roots.push({ name: 'public', path: localPath(input.publicRoot) })
    const referenceFile = input.references ? localPath(input.references) : null
    if (roots.length === 2 && (within(roots[0].path, roots[1].path) || within(roots[1].path, roots[0].path))) fail('OVERLAPPING_ROOTS')
    for (const root of roots) await verifyChain(root.path, 'directory')
    const refs = referenceFile ? await readReferences(referenceFile) : { coverage: 'unknown', works: null, occurrences: 0, urls: [] }
    const mapped = refs.urls.map(mapReference)
    const scanned = await scanRoots(roots, options.limits)
    const files = new Map(scanned.files.map(file => [file.root + '/' + file.relative, file]))
    const referenced = new Set(); const missing = new Set(); let external = 0; let unmapped = 0
    for (const ref of mapped) {
      if (ref.kind === 'external_unverified') { external++; continue }
      if (ref.kind !== 'local' || !roots.some(root => root.name === ref.root)) { unmapped++; continue }
      const key = ref.root + '/' + ref.relative
      if (files.has(key)) referenced.add(key)
      else missing.add(key)
    }
    const records = [...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, file]) => ({
      root: file.root, relative: safeRelative(file.relative), logicalBytes: file.bytes, kind: file.kind, hidden: file.hidden, reference: referenced.has(key) ? 'referenced' : 'not_seen_in_supplied_references',
    }))
    const observedBytes = records.reduce((sum, file) => sum + file.logicalBytes, 0)
    if (!Number.isSafeInteger(observedBytes)) fail('BYTE_LIMIT')
    const kinds = Object.fromEntries(['new_public_image', 'legacy_image', 'temporary', 'other'].map(kind => {
      const items = records.filter(file => file.kind === kind)
      return [kind, { files: items.length, logicalBytes: items.reduce((sum, f) => sum + f.logicalBytes, 0) }]
    }))
    const empty = records.length === 0
    const warning = empty || missing.size > 0 || records.some(r => r.kind === 'temporary' || r.reference !== 'referenced') || external > 0 || unmapped > 0 || refs.coverage !== 'complete_works'
    return {
      schemaVersion: 1, status: !scanned.complete ? 'incomplete' : empty ? 'empty' : warning ? 'warnings' : 'scanned', exitCode: !scanned.complete ? 2 : warning ? 1 : 0,
      scanComplete: scanned.complete, capacity: { totalFiles: scanned.complete ? records.length : null, totalLogicalBytes: scanned.complete ? observedBytes : null, observedFiles: records.length, observedLogicalBytes: observedBytes, entries: scanned.entries, directories: scanned.directories, kinds },
      references: { coverage: refs.coverage, coverageClaimVerified: false, works: refs.works, occurrences: refs.occurrences, distinct: refs.urls.length, referencedFiles: referenced.size, missingFiles: scanned.complete ? [...missing].sort().map(safeRelative) : [], unresolvedDueToScan: scanned.complete ? [] : [...missing].sort().map(safeRelative), externalUnverified: external, unmapped: unmapped, excludedSources: ['campaigns', 'pages', 'private_media', 'other_exports'], includesDraftsOnlyIfSupplied: true },
      files: records, errors: scanned.errors.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en')), errorLimitReached: scanned.errorLimitReached,
      interpretation: '未見引用只限提供的快照，不等於孤兒或可刪除；logical bytes 按目錄項計算，hardlink 重複計入，不代表實體磁碟用量。',
    }
  } catch (e) {
    return { schemaVersion: 1, status: 'input_or_scan_error', exitCode: 2, scanComplete: false, capacity: null, references: null, files: [], errors: [{ code: e instanceof AuditError ? e.code : e.code === 'EACCES' || e.code === 'EPERM' ? 'PERMISSION_DENIED' : 'INPUT_UNREADABLE' }] }
  }
}
export function formatText(report) {
  const lines = [`媒體盤點：${report.status}`, `exit=${report.exitCode} scanComplete=${report.scanComplete}`]
  if (report.capacity) lines.push(`觀察檔案 ${report.capacity.observedFiles}；logical bytes ${report.capacity.observedLogicalBytes}；完整總量 ${report.capacity.totalLogicalBytes ?? '未知'}`)
  if (report.references) lines.push(`引用範圍 ${report.references.coverage}（未獨立驗證）；缺檔 ${report.references.missingFiles.length}；掃描不完整待確認 ${report.references.unresolvedDueToScan.length}；外部未驗證 ${report.references.externalUnverified}；未映射 ${report.references.unmapped}`)
  for (const file of report.files) lines.push(`${file.root}/${file.relative}\t${file.logicalBytes}\t${file.kind}\t${file.reference}`)
  for (const error of report.errors) lines.push(`ERROR ${error.code}`)
  lines.push(report.interpretation ?? '輸入或掃描未完成，不能推定零檔案／零容量。')
  return lines.join('\n') + '\n'
}
