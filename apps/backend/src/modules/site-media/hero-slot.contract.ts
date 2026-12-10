/**
 * WO-HERO-SLOT-01 · 階段 A：首屏主視覺版位（hero.ring）契約。
 *
 * 版位只認兩件事：戒指可見寬 W 與戒圈圓心。素材以 metadata 描述「戒指在素材上的位置」，
 * 前台依此換算，讓不同畫布／構圖的素材落在同一個版位，版面不動。
 *
 * 座標基準：伺服器轉存並校正方向後的圖片（寬 width、高 height）。
 * 所有點都是 0–1 的相對座標：x 相對寬、y 相對高。
 *
 * 版位框（frame）以 W 為單位：寬 1、高 FRAME_HEIGHT；戒圈圓心固定在 (0.5, RING_CENTER_Y)。
 * 素材點 (u, v) 換算到版位：
 *   X = 0.5 + (u - cx) / span
 *   Y = RING_CENTER_Y + (v - cy) * aspect / span
 */
import { createHash } from "node:crypto";
import { z } from "zod";

export const HERO_SLOT_KEY = "hero.ring" as const;
export const HERO_CONTRACT_VERSION = "hero-slot/1" as const;
export const SUPPORTED_CONTRACT_VERSIONS = [HERO_CONTRACT_VERSION] as const;

/** 版位框高（W 單位）：戒指可見高 1.08W ＋ 上方星芒／反光保留區 0.10W。 */
export const FRAME_HEIGHT = 1.18;
/** 戒圈圓心在版位框中的 y（W 單位）：保留區 0.10 ＋ 圓心距可見框頂 0.58。 */
export const RING_CENTER_Y = 0.68;
/** 安全區容差（W 單位）：手動點選的誤差。超出即拒絕，不自動裁切。 */
export const SAFE_AREA_TOLERANCE = 0.03;
/**
 * aspect 與 span 都是「由伺服器事實／外框推導」的值，只容許序列化捨入誤差，
 * 不是寬鬆比對：aspect 須等於伺服器量得的高÷寬，span 須等於外框可見寬。
 */
export const DERIVED_VALUE_TOLERANCE = 1e-6;
/**
 * 戒指在素材上的最小可見寬（像素）。首屏戒指最寬 480 CSS px，2x 螢幕需約 960 實際像素；
 * 低於 320px 的戒指放大後必糊，也杜絕以極小 span 規避外框一致性檢查。
 */
export const MIN_VISIBLE_PX = 320;

export const HeroSlotErrorCode = {
  INVALID_NUMBER: "HERO_SLOT_INVALID_NUMBER",
  SPAN_OUT_OF_RANGE: "HERO_SLOT_SPAN_OUT_OF_RANGE",
  POINT_OUT_OF_RANGE: "HERO_SLOT_POINT_OUT_OF_RANGE",
  ASPECT_MISMATCH: "HERO_SLOT_ASPECT_MISMATCH",
  ASSET_FACTS_INVALID: "HERO_SLOT_ASSET_FACTS_INVALID",
  SPAN_BBOX_MISMATCH: "HERO_SLOT_SPAN_BBOX_MISMATCH",
  RING_TOO_SMALL: "HERO_SLOT_RING_TOO_SMALL",
  POINT_OUTSIDE_BBOX: "HERO_SLOT_POINT_OUTSIDE_BBOX",
  BBOX_INVALID: "HERO_SLOT_BBOX_INVALID",
  BBOX_OUT_OF_SAFE_AREA: "HERO_SLOT_BBOX_OUT_OF_SAFE_AREA",
  STONE_OUT_OF_SAFE_AREA: "HERO_SLOT_STONE_OUT_OF_SAFE_AREA",
  UNKNOWN_CONTRACT_VERSION: "HERO_SLOT_UNKNOWN_CONTRACT_VERSION",
  ALT_REQUIRED: "HERO_SLOT_ALT_REQUIRED",
  SWEEP_REQUIRES_ALPHA: "HERO_SLOT_SWEEP_REQUIRES_ALPHA",
  VALIDATION_ERROR: "HERO_SLOT_VALIDATION_ERROR",
} as const;
export type HeroSlotErrorCode = (typeof HeroSlotErrorCode)[keyof typeof HeroSlotErrorCode];

export interface HeroSlotIssue {
  code: HeroSlotErrorCode;
  path: string;
  message: string;
}

const unit = z.number().finite();

/** 戒指完整可見外框（素材相對座標）。 */
export const BBoxSchema = z
  .object({ left: unit, top: unit, right: unit, bottom: unit })
  .strict();

export const HeroMetadataSchema = z
  .object({
    cx: unit,
    cy: unit,
    span: unit,
    aspect: unit,
    /** 主石亮點；無主石素材時為 null，並關閉反光效果。 */
    stone: z.object({ x: unit, y: unit }).strict().nullable(),
    bbox: BBoxSchema,
    effects: z
      .object({
        /** 光掃：只對實際含透明度的素材開放。 */
        sweep: z.boolean(),
        /** 主石刻面一次短促反光。 */
        glint: z.boolean(),
      })
      .strict(),
  })
  .strict();
export type HeroMetadata = z.infer<typeof HeroMetadataSchema>;

/** 編輯者送入的草稿內容（尺寸、透明度、雜湊由伺服器從素材取得，不收瀏覽器自報）。 */
export const HeroDraftInputSchema = z
  .object({
    contractVersion: z.string(),
    assetId: z.string().min(1).max(64),
    alt: z.string(),
    metadata: HeroMetadataSchema,
  })
  .strict();
export type HeroDraftInput = z.infer<typeof HeroDraftInputSchema>;

/** 伺服器端已知的素材事實。 */
export interface ServerAssetFacts {
  width: number;
  height: number;
  hasAlpha: boolean;
}

export const toFrame = (m: Pick<HeroMetadata, "cx" | "cy" | "span" | "aspect">, u: number, v: number) => ({
  x: 0.5 + (u - m.cx) / m.span,
  y: RING_CENTER_Y + ((v - m.cy) * m.aspect) / m.span,
});

const inUnit = (n: number) => n >= 0 && n <= 1;

/**
 * 驗證草稿內容。回傳空陣列表示通過。
 * 不做任何修正（不裁切、不夾值）：超界就拒絕，交回對位工具重新對位或換圖。
 */
export function validateHeroDraft(input: unknown, asset: ServerAssetFacts): HeroSlotIssue[] {
  const parsed = HeroDraftInputSchema.safeParse(input);
  if (!parsed.success) {
    return parsed.error.issues.map((i) => ({
      code:
        i.code === "invalid_type" && (i.received === "nan" || i.expected === "number")
          ? HeroSlotErrorCode.INVALID_NUMBER
          : i.code === "not_finite"
            ? HeroSlotErrorCode.INVALID_NUMBER
            : HeroSlotErrorCode.VALIDATION_ERROR,
      path: i.path.join("."),
      message: i.message,
    }));
  }
  const d = parsed.data;
  const m = d.metadata;
  const issues: HeroSlotIssue[] = [];
  const add = (code: HeroSlotErrorCode, path: string, message: string) => issues.push({ code, path, message });

  if (!(SUPPORTED_CONTRACT_VERSIONS as readonly string[]).includes(d.contractVersion)) {
    add(HeroSlotErrorCode.UNKNOWN_CONTRACT_VERSION, "contractVersion", `未知的契約版本：${d.contractVersion}`);
  }
  if (d.alt.trim().length === 0 || d.alt.length > 200) {
    add(HeroSlotErrorCode.ALT_REQUIRED, "alt", "替代文字必填，且不超過 200 字");
  }
  if (!(m.span > 0 && m.span <= 1)) {
    add(HeroSlotErrorCode.SPAN_OUT_OF_RANGE, "metadata.span", "span 必須大於 0 且不超過 1");
  }
  if (Number.isSafeInteger(asset.width) && asset.width > 0 && m.span * asset.width < MIN_VISIBLE_PX) {
    add(HeroSlotErrorCode.RING_TOO_SMALL, "metadata.span", `戒指可見寬須至少 ${MIN_VISIBLE_PX}px（目前約 ${Math.round(m.span * asset.width)}px）`);
  }
  for (const [k, v] of [["cx", m.cx], ["cy", m.cy]] as const) {
    if (!inUnit(v)) add(HeroSlotErrorCode.POINT_OUT_OF_RANGE, `metadata.${k}`, `${k} 必須在 0–1`);
  }
  if (m.stone && !(inUnit(m.stone.x) && inUnit(m.stone.y))) {
    add(HeroSlotErrorCode.POINT_OUT_OF_RANGE, "metadata.stone", "主石點必須在 0–1");
  }

  const factsOk =
    Number.isSafeInteger(asset.width) && asset.width > 0 &&
    Number.isSafeInteger(asset.height) && asset.height > 0 &&
    typeof asset.hasAlpha === "boolean";
  if (!factsOk) {
    add(HeroSlotErrorCode.ASSET_FACTS_INVALID, "asset", "伺服器素材事實無效（寬高須為正整數）");
    return issues;
  } else {
    const real = asset.height / asset.width;
    if (!(m.aspect > 0) || Math.abs(m.aspect - real) / real > DERIVED_VALUE_TOLERANCE) {
      add(HeroSlotErrorCode.ASPECT_MISMATCH, "metadata.aspect", `aspect 須等於轉存後圖片的高÷寬（${real.toFixed(4)}）`);
    }
  }

  const b = m.bbox;
  const bboxOk = [b.left, b.top, b.right, b.bottom].every(inUnit) && b.left < b.right && b.top < b.bottom;
  if (!bboxOk) {
    add(HeroSlotErrorCode.BBOX_INVALID, "metadata.bbox", "外框須在 0–1，且左 < 右、上 < 下");
  } else {
    const w = b.right - b.left;
    // 相對一致性：小 span 不能靠絕對容差混過
    if (!(m.span > 0) || Math.abs(m.span - w) > DERIVED_VALUE_TOLERANCE * Math.max(m.span, w)) {
      add(HeroSlotErrorCode.SPAN_BBOX_MISMATCH, "metadata.span", "span 必須等於外框可見寬（右 − 左）");
    }
    const inside = (x: number, y: number) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
    if (!inside(m.cx, m.cy)) {
      add(HeroSlotErrorCode.POINT_OUTSIDE_BBOX, "metadata.cx", "戒圈中心必須位於戒指外框內");
    }
    if (m.stone && !inside(m.stone.x, m.stone.y)) {
      add(HeroSlotErrorCode.POINT_OUTSIDE_BBOX, "metadata.stone", "主石點必須位於戒指外框內");
    }
  }
  if (m.effects.sweep && !asset.hasAlpha) {
    add(HeroSlotErrorCode.SWEEP_REQUIRES_ALPHA, "metadata.effects.sweep", "光掃只適用含透明背景的素材");
  }
  if (m.effects.glint && !m.stone) {
    add(HeroSlotErrorCode.STONE_OUT_OF_SAFE_AREA, "metadata.effects.glint", "開啟主石反光必須指定主石點");
  }

  // 以下換算需要有效的 span / aspect
  if (issues.some((i) => i.code === HeroSlotErrorCode.SPAN_OUT_OF_RANGE || i.code === HeroSlotErrorCode.ASPECT_MISMATCH || i.code === HeroSlotErrorCode.SPAN_BBOX_MISMATCH || i.code === HeroSlotErrorCode.RING_TOO_SMALL)) {
    return issues;
  }
  if (bboxOk) {
    const tl = toFrame(m, b.left, b.top);
    const br = toFrame(m, b.right, b.bottom);
    const t = SAFE_AREA_TOLERANCE;
    if (tl.x < -t || br.x > 1 + t || tl.y < -t || br.y > FRAME_HEIGHT + t) {
      add(
        HeroSlotErrorCode.BBOX_OUT_OF_SAFE_AREA,
        "metadata.bbox",
        `戒指外框超出版位安全區（換算後 x ${tl.x.toFixed(3)}–${br.x.toFixed(3)}、y ${tl.y.toFixed(3)}–${br.y.toFixed(3)}），請重新對位或換圖`,
      );
    }
  }
  if (m.stone) {
    const s = toFrame(m, m.stone.x, m.stone.y);
    if (s.x < 0 || s.x > 1 || s.y < 0 || s.y > RING_CENTER_Y) {
      add(HeroSlotErrorCode.STONE_OUT_OF_SAFE_AREA, "metadata.stone", "主石點須位於戒圈上半部的版位內");
    }
  }
  return issues;
}

/** 穩定序列化（鍵排序），供內容雜湊與核定簽章使用。 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/**
 * 版本內容雜湊：涵蓋版位、素材（含素材檔雜湊）、契約版本、替代文字與 metadata。
 * 任何一項改變都會讓既有核定失效。
 */
export function heroContentHash(v: {
  slotKey: string;
  kind: "image";
  assetId: string;
  assetHash: string;
  contractVersion: string;
  alt: string;
  metadata: HeroMetadata;
}): string {
  return createHash("sha256").update(canonicalJson(v)).digest("hex");
}

/** 前台輸出的 CSS 變數（與原型 SLOT-CONTRACT 一致）。 */
export function heroCssVars(m: HeroMetadata): Record<string, string> {
  const vars: Record<string, string> = {
    "--cx": String(m.cx),
    "--cy": String(m.cy),
    "--span": String(m.span),
    "--aspect": String(m.aspect),
  };
  if (m.stone) {
    vars["--sx"] = String(m.stone.x);
    vars["--sy"] = String(m.stone.y);
  }
  return vars;
}
