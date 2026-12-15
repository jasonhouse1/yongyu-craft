/**
 * 首屏版位 hero.ring 的前端換算（鏡像 apps/backend/src/modules/site-media/hero-slot.contract.ts）。
 * 伺服器是唯一裁決者：這裡只用來即時預覽與提示，送出後以伺服器回傳的 issues 為準。
 */
export const HERO_CONTRACT_VERSION = "hero-slot/1";
export const FRAME_HEIGHT = 1.18;
export const RING_CENTER_Y = 0.68;
export const SAFE_AREA_TOLERANCE = 0.03;
export const MIN_VISIBLE_PX = 320;

export interface BBox { left: number; top: number; right: number; bottom: number }
export interface Point { x: number; y: number }
export interface HeroMetadata {
  cx: number;
  cy: number;
  span: number;
  aspect: number;
  stone: Point | null;
  bbox: BBox;
  effects: { sweep: boolean; glint: boolean };
}

/**
 * 推導前的幾何防呆（C-F05）：座標須為有限數、落在素材內，外框寬高至少 1px。
 * 回傳 null 表示可推導；否則回傳人看得懂的原因（此時不得呼叫 deriveMetadata，避免除零）。
 */
export function geometryIssue(
  size: { width: number; height: number },
  px: { bbox: BBox; center: Point; stone: Point | null },
): string | null {
  const { width: W, height: H } = size;
  if (!(Number.isFinite(W) && Number.isFinite(H) && W > 0 && H > 0)) return "素材尺寸無效";
  const { bbox: b, center: c, stone: s } = px;
  const nums = [b.left, b.top, b.right, b.bottom, c.x, c.y, ...(s ? [s.x, s.y] : [])];
  if (!nums.every(Number.isFinite)) return "座標不是有效數字";
  const inX = (n: number) => n >= 0 && n <= W;
  const inY = (n: number) => n >= 0 && n <= H;
  if (![b.left, b.right, c.x, ...(s ? [s.x] : [])].every(inX) || ![b.top, b.bottom, c.y, ...(s ? [s.y] : [])].every(inY)) {
    return "座標超出素材範圍";
  }
  if (b.right - b.left < 1 || b.bottom - b.top < 1) return "外框寬、高至少 1px（左須小於右、上須小於下）";
  return null;
}

/** 由素材像素座標與伺服器量得的寬高推導 metadata（aspect、span 不讓人自填）。 */
export function deriveMetadata(
  size: { width: number; height: number },
  px: { bbox: BBox; center: Point; stone: Point | null },
  effects: { sweep: boolean; glint: boolean },
): HeroMetadata {
  const { width: W, height: H } = size;
  const bbox = { left: px.bbox.left / W, top: px.bbox.top / H, right: px.bbox.right / W, bottom: px.bbox.bottom / H };
  return {
    cx: px.center.x / W,
    cy: px.center.y / H,
    span: bbox.right - bbox.left,
    aspect: H / W,
    stone: px.stone ? { x: px.stone.x / W, y: px.stone.y / H } : null,
    bbox,
    effects,
  };
}

/** 素材相對點 (u, v) → 版位框座標（W 單位）。 */
export function toFrame(m: Pick<HeroMetadata, "cx" | "cy" | "span" | "aspect">, u: number, v: number): Point {
  return { x: 0.5 + (u - m.cx) / m.span, y: RING_CENTER_Y + ((v - m.cy) * m.aspect) / m.span };
}

/** 素材在版位框中的擺放（W 單位）：左上角與寬高。 */
export function imagePlacement(m: Pick<HeroMetadata, "cx" | "cy" | "span" | "aspect">) {
  return {
    left: 0.5 - m.cx / m.span,
    top: RING_CENTER_Y - (m.cy * m.aspect) / m.span,
    width: 1 / m.span,
    height: m.aspect / m.span,
  };
}

/** 即時提示（非裁決）：回傳人看得懂的問題清單。 */
export function localHints(m: HeroMetadata, size: { width: number; height: number }, hasAlpha: boolean): string[] {
  const hints: string[] = [];
  const b = m.bbox;
  if (!(b.left < b.right && b.top < b.bottom)) return ["請先拉出戒指外框"];
  const visiblePx = m.span * size.width;
  if (visiblePx < MIN_VISIBLE_PX) hints.push(`戒指可見寬 ${Math.round(visiblePx)}px，低於 ${MIN_VISIBLE_PX}px`);
  if (m.cx < b.left || m.cx > b.right || m.cy < b.top || m.cy > b.bottom) hints.push("戒圈圓心不在外框內");
  if (m.stone && (m.stone.x < b.left || m.stone.x > b.right || m.stone.y < b.top || m.stone.y > b.bottom)) hints.push("主石點不在外框內");
  const tl = toFrame(m, b.left, b.top);
  const br = toFrame(m, b.right, b.bottom);
  const t = SAFE_AREA_TOLERANCE;
  if (tl.x < -t || br.x > 1 + t || tl.y < -t || br.y > FRAME_HEIGHT + t) hints.push("外框超出版位安全區");
  if (m.stone) {
    const s = toFrame(m, m.stone.x, m.stone.y);
    if (s.x < 0 || s.x > 1 || s.y < 0 || s.y > RING_CENTER_Y) hints.push("主石點須在戒圈上半部");
  }
  if (m.effects.sweep && !hasAlpha) hints.push("光掃只適用透明背景素材");
  if (m.effects.glint && !m.stone) hints.push("開啟主石反光需指定主石點");
  return hints;
}
