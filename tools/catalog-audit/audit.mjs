export const MAX_RECORDS = 5000
export const MAX_INPUT_BYTES = 8 * 1024 * 1024
export const MAX_IMAGES_PER_WORK = 100
export const MAX_TOTAL_IMAGES = 5000

export class InputError extends Error {
  constructor(code, message) { super(message); this.code = code }
}
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => typeof value === 'string' && value.trim().length > 0
const missing = value => value === undefined || value === null
const finitePrice = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const identifier = value => typeof value === 'string' && /^[\p{L}\p{N}_.:-]{1,128}$/u.test(value) ? value : null

function itemsFrom(input) {
  let items
  if (Array.isArray(input)) items = input
  else if (object(input) && Array.isArray(input.items)) {
    if (Object.keys(input).some(key => !['items', 'total', 'page', 'limit'].includes(key)) ||
        !Number.isSafeInteger(input.total) || input.total < 0 || input.page !== 1 ||
        !Number.isSafeInteger(input.limit) || input.limit < 1 || input.items.length > input.limit) {
      throw new InputError('INPUT_ENVELOPE', '分頁資料格式不符；請提供完整陣列或完整單頁 envelope')
    }
    if (input.total !== input.items.length) throw new InputError('INPUT_PARTIAL', '資料不完整；請先匯出全部作品為陣列，工具不會取得後續頁')
    items = input.items
  } else throw new InputError('INPUT_SHAPE', '輸入必須是作品陣列或完整單頁 envelope')
  if (items.length > MAX_RECORDS) throw new InputError('INPUT_COUNT', '作品超過 5000 筆上限')
  if (items.some(item => !object(item))) throw new InputError('INPUT_RECORD', '每筆作品都必須是 JSON object，不可略過無效項目')
  let images = 0
  for (const item of items) if (Array.isArray(item.images)) {
    images += item.images.length
    if (item.images.length > MAX_IMAGES_PER_WORK || images > MAX_TOTAL_IMAGES) throw new InputError('INPUT_IMAGE_COUNT', '圖片項目超過每作 100／總計 5000 上限，請分批檢查')
  }
  return items
}

export function validImageUrl(value) {
  if (!text(value) || /[\s\\\u0000-\u001f\u007f]/u.test(value)) return false
  try {
    const decodedPath = decodeURIComponent(value.split(/[?#]/u)[0])
    if (/[\\\u0000-\u001f\u007f]/u.test(decodedPath) || decodedPath.split('/').includes('..')) return false
    if (value.startsWith('/')) return !value.startsWith('//')
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && Boolean(url.hostname) && !url.username && !url.password
  } catch { return false }
}

export function analyzeCatalog(input) {
  const items = itemsFrom(input)
  const findings = []
  const add = (index, rule, severity, field, message, suggestion) => findings.push({
    row: index + 1, id: identifier(items[index].id), slug: identifier(items[index].slug),
    rule, severity, field, message, suggestion,
  })
  const groups = { id: new Map(), slug: new Map() }
  items.forEach((work, index) => {
    for (const field of ['id', 'slug', 'titleZh', 'descriptionZh', 'categoryId', 'currency']) {
      if (!text(work[field])) add(index, 'REQUIRED_TEXT', 'error', field, '必要文字缺少或型別不符', '填入契約要求的非空字串')
    }
    for (const field of ['id', 'slug']) if (text(work[field])) {
      const key = work[field].trim()
      if (!groups[field].has(key)) groups[field].set(key, [])
      groups[field].get(key).push(index)
    }
    for (const field of ['titleZh', 'descriptionZh']) if (text(work[field]) && !/\p{Script=Han}/u.test(work[field])) {
      add(index, 'ZH_COPY_REVIEW', 'warning', field, '中文欄位未見中文字', '由內容負責人確認是否需要繁中文案；不自動翻譯')
    }
    if (missing(work.status)) add(index, 'STATUS_UNKNOWN', 'warning', 'status', '快照未提供發布狀態', '確認來源狀態；工具不推定已發布')
    else if (!['draft', 'published', 'archived'].includes(work.status)) add(index, 'STATUS_VALUE', 'error', 'status', '發布狀態不符契約', '使用 draft、published 或 archived')

    if (!missing(work.coverImage) && typeof work.coverImage !== 'string') add(index, 'FIELD_TYPE', 'error', 'coverImage', '封面欄位型別不符契約', '使用 URL 字串或不提供')
    else if (!text(work.coverImage)) add(index, 'COVER_MISSING', work.status === 'published' ? 'error' : 'warning', 'coverImage', '尚無有效封面', '補上公開商品圖片 URL；非發布狀態僅提醒')
    else if (!validImageUrl(work.coverImage)) add(index, 'IMAGE_URL', 'error', 'coverImage', '圖片 URL 格式不安全或不符支援格式', '使用根目錄相對路徑或無帳密的 HTTP(S) URL')
    else if (work.coverImage.startsWith('http:')) add(index, 'IMAGE_HTTP', 'warning', 'coverImage', '圖片仍使用 HTTP', '發布前確認 HTTPS；工具不連網驗證')

    for (const field of ['materials', 'techniques']) {
      if (missing(work[field]) || Array.isArray(work[field]) && work[field].length === 0) add(index, 'DETAILS_RECOMMENDED', 'warning', field, '材質或技法資訊尚未提供', '補充已確認的資訊；空陣列不是 API 契約錯誤')
      else if (!Array.isArray(work[field]) || work[field].some(value => typeof value !== 'string')) add(index, 'FIELD_TYPE', 'error', field, '欄位型別不符契約', '使用字串陣列')
      else if (work[field].some(value => !text(value))) add(index, 'DETAILS_EMPTY', 'warning', field, '資訊含空白項目', '由操作者移除或補齊空白項目')
    }
    if (missing(work.images) || Array.isArray(work.images) && work.images.length === 0) add(index, 'GALLERY_RECOMMENDED', 'warning', 'images', '沒有多視角圖片', '可補充已授權實拍；圖廊為建議而非發布必要條件')
    else if (!Array.isArray(work.images)) add(index, 'FIELD_TYPE', 'error', 'images', 'images 必須是 JSON 陣列', '使用快照的圖片陣列，不提供內嵌 JSON 字串')
    else work.images.forEach((image, imageIndex) => {
      const field = `images[${imageIndex}]`
      if (!object(image)) { add(index, 'IMAGE_SHAPE', 'error', field, '圖片項目格式錯誤', '每項使用圖片 object'); return }
      if (!validImageUrl(image.url)) add(index, 'IMAGE_URL', 'error', `${field}.url`, '圖片 URL 格式不安全或缺少', '提供公開商品圖片的根目錄相對或 HTTP(S) URL')
      else if (image.url.startsWith('http:')) add(index, 'IMAGE_HTTP', 'warning', `${field}.url`, '圖片仍使用 HTTP', '發布前確認 HTTPS；工具不連網驗證')
      if (missing(image.altZh) || image.altZh === '') add(index, 'IMAGE_ALT', 'warning', `${field}.altZh`, '缺少圖片替代文字', '補充能描述此視角的繁中 alt，避免照抄檔名')
      else if (typeof image.altZh !== 'string') add(index, 'FIELD_TYPE', 'error', `${field}.altZh`, 'altZh 型別不符契約', '使用字串或不提供')
      else if (!text(image.altZh)) add(index, 'IMAGE_ALT', 'warning', `${field}.altZh`, '圖片替代文字只有空白', '補充此視角的描述')
    })
    for (const field of ['seoTitleZh', 'seoDescriptionZh']) {
      if (missing(work[field]) || work[field] === '') add(index, 'SEO_RECOMMENDED', 'warning', field, '未提供獨立 SEO 文案', '可補充經確認的摘要；選填欄位不阻擋')
      else if (typeof work[field] !== 'string') add(index, 'FIELD_TYPE', 'error', field, 'SEO 欄位型別不符契約', '使用字串或不提供')
      else if (!text(work[field])) add(index, 'SEO_RECOMMENDED', 'warning', field, 'SEO 文案只有空白', '補充有內容的摘要')
    }
    if (!['fixed', 'range', 'inquiry'].includes(work.priceType)) add(index, 'PRICE_TYPE', 'error', 'priceType', '價格模式缺少或不符契約', '使用 fixed、range 或 inquiry')
    for (const field of ['price', 'priceMin', 'priceMax']) if (!missing(work[field]) && !finitePrice(work[field])) {
      add(index, 'PRICE_VALUE', 'error', field, '價格必須是有限非負數字', '輸入快照 number；不使用 Decimal 字串、負值或無限值')
    }
    if (work.priceType === 'fixed' && missing(work.price)) add(index, 'PRICE_REQUIRED', 'error', 'price', '定價模式缺少價格', '提供非負數字；0 是有效邊界')
    if (work.priceType === 'range') {
      for (const field of ['priceMin', 'priceMax']) if (missing(work[field])) add(index, 'PRICE_REQUIRED', 'error', field, '區間模式缺少邊界', '提供兩個有限非負數字')
      if (finitePrice(work.priceMin) && finitePrice(work.priceMax) && work.priceMin > work.priceMax) add(index, 'PRICE_ORDER', 'error', 'priceMin', '最低價高於最高價', '確認價格區間；允許上下界相等')
    }
    const unused = work.priceType === 'inquiry' ? ['price', 'priceMin', 'priceMax'] : work.priceType === 'fixed' ? ['priceMin', 'priceMax'] : work.priceType === 'range' ? ['price'] : []
    if (unused.some(field => !missing(work[field]) && finitePrice(work[field]))) add(index, 'PRICE_UNUSED', 'warning', 'priceType', '含目前價格模式未使用的值', '確認是否為舊值；工具不自動清空或改價')
  })
  for (const field of ['id', 'slug']) for (const indexes of groups[field].values()) if (indexes.length > 1) {
    for (const index of indexes) add(index, field === 'id' ? 'DUPLICATE_ID' : 'DUPLICATE_SLUG', 'error', field, '識別資料重複', '確認每筆作品唯一；前後空白不視為不同識別')
  }
  findings.sort((a, b) => a.row - b.row || compare(a.rule, b.rule) || compare(a.field, b.field))
  const errors = findings.filter(finding => finding.severity === 'error').length
  const warnings = findings.length - errors
  return { schemaVersion: 1, status: !items.length ? 'empty' : errors ? 'failed' : warnings ? 'warnings' : 'passed',
    summary: { items: items.length, errors, warnings, findings: findings.length }, findings }
}

export function inputFailure(error) {
  const safe = error instanceof InputError ? error : new InputError('INPUT_FAILED', '無法完成健檢；未輸出原始錯誤或輸入內容')
  return { schemaVersion: 1, status: 'input_error', summary: { items: null, errors: null, warnings: null, findings: 0 },
    inputError: { code: safe.code, message: safe.message }, findings: [] }
}
export function exitCode(report) { return report.status === 'input_error' ? 2 : report.summary.errors > 0 ? 1 : 0 }
export function formatText(report) {
  if (report.status === 'input_error') return `商品內容健檢：input_error\n${report.inputError.code}：${report.inputError.message}\n`
  const lines = [`商品內容健檢：${report.status}`, `作品 ${report.summary.items}｜錯誤 ${report.summary.errors}｜建議 ${report.summary.warnings}`]
  if (!report.summary.items) lines.push('輸入為空清單；未檢查任何作品，不代表正式商品資料健康。')
  for (const finding of report.findings) lines.push(`[${finding.severity}] #${finding.row} ${finding.id ?? '(未提供可顯示 ID)'} ${finding.rule} ${finding.field}：${finding.message}；${finding.suggestion}`)
  return lines.join('\n') + '\n'
}
