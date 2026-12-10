/**
 * WO-HERO-SLOT-01 · B：靜態 WebP 結構驗證與事實量測。
 *
 * 不只讀檔頭：走完整個 RIFF 區塊序列，確認長度一致、恰好一張靜態影像、無動畫，
 * 並從影像區塊本身（不只 VP8X 畫布）取得寬高與透明度。
 * 這是「結構驗證」不是完整解碼：拒絕截斷、資料不足、旗標與區塊不一致、重複區塊。
 * 限制：後端沒有影像解碼器，不做逐像素解碼；像素層的完整性由前端媒體服務在轉存時（sharp）保證，
 * 後端以檔案雜湊確認拿到的就是那份轉存結果。
 */

export class WebpError extends Error {
  constructor(public readonly reason: string) {
    super(`HERO_ASSET_NOT_WEBP: ${reason}`);
  }
}

export interface WebpFacts {
  width: number;
  height: number;
  hasAlpha: boolean;
  format: "lossless" | "lossy";
}

const MAX_DIMENSION = 16383;
const ALLOWED_METADATA = new Set(["ICCP", "EXIF", "XMP "]);
/** VP8L 標頭 5 bytes 之後至少要有實際編碼資料（sharp 產生的最小 1×1 圖約 12 bytes）。 */
const MIN_VP8L_PAYLOAD = 8;
/** VP8X 旗標位元 */
const FLAG = { ICC: 0x20, ALPHA: 0x10, EXIF: 0x08, XMP: 0x04, ANIM: 0x02 } as const;
const RESERVED_FLAGS = 0xc1;

const fourcc = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u24 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);

interface Chunk { id: string; start: number; size: number }

function walkChunks(b: Uint8Array): Chunk[] {
  if (b.length < 20) throw new WebpError("檔案過短");
  if (fourcc(b, 0) !== "RIFF" || fourcc(b, 8) !== "WEBP") throw new WebpError("不是 RIFF/WEBP");
  if (u32(b, 4) !== b.length - 8) throw new WebpError("RIFF 長度與檔案大小不符");
  const chunks: Chunk[] = [];
  let o = 12;
  while (o < b.length) {
    if (o + 8 > b.length) throw new WebpError("區塊標頭截斷");
    const id = fourcc(b, o);
    const size = u32(b, o + 4);
    const start = o + 8;
    const end = start + size + (size & 1);
    if (end > b.length) throw new WebpError(`區塊 ${id} 超出檔案`);
    chunks.push({ id, start, size });
    o = end;
    if (chunks.length > 64) throw new WebpError("區塊過多");
  }
  if (o !== b.length) throw new WebpError("檔案結尾有多餘資料");
  return chunks;
}

function readVp8l(b: Uint8Array, c: Chunk) {
  if (c.size < 5 || b[c.start] !== 0x2f) throw new WebpError("VP8L 簽章錯誤");
  if (c.size < MIN_VP8L_PAYLOAD) throw new WebpError("VP8L 影像資料不完整");
  const bits = u32(b, c.start + 1);
  const width = (bits & 0x3fff) + 1;
  const height = ((bits >>> 14) & 0x3fff) + 1;
  const alpha = ((bits >>> 28) & 1) === 1;
  if ((bits >>> 29) !== 0) throw new WebpError("VP8L 版本不支援");
  return { width, height, alpha };
}

function readVp8(b: Uint8Array, c: Chunk) {
  if (c.size < 10) throw new WebpError("VP8 區塊過短");
  const s = c.start;
  // frame tag：bit 5..23 為第一分割區大小，必須落在區塊內
  const firstPartition = (b[s] | (b[s + 1] << 8) | (b[s + 2] << 16)) >>> 5;
  if (firstPartition === 0 || 10 + firstPartition > c.size) throw new WebpError("VP8 影像資料不完整");
  if ((b[s] & 1) !== 0) throw new WebpError("VP8 第一幀不是關鍵幀");
  if (b[s + 3] !== 0x9d || b[s + 4] !== 0x01 || b[s + 5] !== 0x2a) throw new WebpError("VP8 起始碼錯誤");
  return { width: (b[s + 6] | (b[s + 7] << 8)) & 0x3fff, height: (b[s + 8] | (b[s + 9] << 8)) & 0x3fff };
}

export function inspectWebp(bytes: Uint8Array): WebpFacts {
  const b = bytes;
  const chunks = walkChunks(b);
  const first = chunks[0];

  let facts: WebpFacts;
  if (first.id === "VP8L" && chunks.length === 1) {
    const v = readVp8l(b, first);
    facts = { width: v.width, height: v.height, hasAlpha: v.alpha, format: "lossless" };
  } else if (first.id === "VP8 " && chunks.length === 1) {
    const v = readVp8(b, first);
    facts = { width: v.width, height: v.height, hasAlpha: false, format: "lossy" };
  } else if (first.id === "VP8X") {
    if (first.size < 10) throw new WebpError("VP8X 區塊過短");
    const flags = b[first.start];
    if (flags & FLAG.ANIM) throw new WebpError("不接受動畫 WebP");
    if (flags & RESERVED_FLAGS) throw new WebpError("VP8X 保留位元非零");
    const canvasW = u24(b, first.start + 4) + 1;
    const canvasH = u24(b, first.start + 7) + 1;
    const rest = chunks.slice(1);
    const images = rest.filter((c) => c.id === "VP8L" || c.id === "VP8 ");
    if (images.length !== 1) throw new WebpError("必須恰好一張影像");
    for (const c of rest) {
      if (c.id === "ANIM" || c.id === "ANMF") throw new WebpError("不接受動畫 WebP");
      if (c.id !== "VP8L" && c.id !== "VP8 " && c.id !== "ALPH" && !ALLOWED_METADATA.has(c.id)) {
        throw new WebpError(`未知區塊 ${c.id}`);
      }
    }
    const seen = new Set<string>();
    for (const c of rest) {
      if (seen.has(c.id)) throw new WebpError(`區塊 ${c.id} 重複`);
      seen.add(c.id);
    }
    // 旗標必須與實際區塊一致（不信單一來源）
    const want = (bit: number, id: string) => {
      if (((flags & bit) !== 0) !== seen.has(id)) throw new WebpError(`VP8X 旗標與 ${id.trim()} 區塊不一致`);
    };
    want(FLAG.ICC, "ICCP");
    want(FLAG.EXIF, "EXIF");
    want(FLAG.XMP, "XMP ");
    const img = images[0];
    const alphChunks = rest.filter((c) => c.id === "ALPH");
    if (alphChunks.length > 1) throw new WebpError("ALPH 區塊重複");
    if (img.id === "VP8L" && alphChunks.length) throw new WebpError("無損影像不應有 ALPH 區塊");
    if (alphChunks.length && rest.indexOf(alphChunks[0]) > rest.indexOf(img)) throw new WebpError("ALPH 須在影像之前");
    const v = img.id === "VP8L" ? readVp8l(b, img) : { ...readVp8(b, img), alpha: alphChunks.length === 1 };
    if (v.width !== canvasW || v.height !== canvasH) throw new WebpError("影像尺寸與畫布不符");
    const flagAlpha = (flags & FLAG.ALPHA) !== 0;
    if (flagAlpha !== v.alpha) throw new WebpError("VP8X 透明旗標與影像不一致");
    facts = { width: v.width, height: v.height, hasAlpha: v.alpha, format: img.id === "VP8L" ? "lossless" : "lossy" };
  } else {
    throw new WebpError("區塊結構不是單張靜態 WebP");
  }
  if (!(facts.width > 0 && facts.height > 0 && facts.width <= MAX_DIMENSION && facts.height <= MAX_DIMENSION)) {
    throw new WebpError("尺寸無效");
  }
  return facts;
}
