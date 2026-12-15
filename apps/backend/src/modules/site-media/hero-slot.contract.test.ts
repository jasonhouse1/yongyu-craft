import { describe, expect, it } from "vitest";
import {
  HERO_CONTRACT_VERSION,
  HERO_SLOT_KEY,
  HeroSlotErrorCode,
  RING_CENTER_Y,
  canonicalJson,
  heroContentHash,
  heroCssVars,
  toFrame,
  validateHeroDraft,
  type HeroMetadata,
} from "./hero-slot.contract";

/** 原型實測過的三種素材（gklpsf-desktop-proto）：同一版位，畫布與構圖都不同。 */
const vectorDefault = {
  asset: { width: 400, height: 472, hasAlpha: true },
  metadata: {
    cx: 0.5, cy: 0.5763, span: 1, aspect: 1.18,
    stone: { x: 0.465, y: 0.0932 },
    bbox: { left: 0, top: 0.072, right: 1, bottom: 1 },
    effects: { sweep: false, glint: true },
  } satisfies HeroMetadata,
};
const squareCentered = {
  asset: { width: 1000, height: 1000, hasAlpha: true },
  metadata: {
    cx: 0.5, cy: 0.5, span: 0.4, aspect: 1,
    stone: { x: 0.5, y: 0.296 },
    bbox: { left: 0.3, top: 0.268, right: 0.7, bottom: 0.7 },
    effects: { sweep: true, glint: true },
  } satisfies HeroMetadata,
};
const wideOffset = {
  asset: { width: 1600, height: 1000, hasAlpha: true },
  metadata: {
    cx: 0.35, cy: 0.38, span: 0.2, aspect: 0.625,
    stone: { x: 0.35, y: 0.2168 },
    bbox: { left: 0.25, top: 0.1944, right: 0.45, bottom: 0.54 },
    effects: { sweep: true, glint: true },
  } satisfies HeroMetadata,
};

const draft = (metadata: HeroMetadata, over: Record<string, unknown> = {}) => ({
  contractVersion: HERO_CONTRACT_VERSION,
  assetId: "asset_1",
  alt: "18K 金單顆鑽石戒指",
  metadata,
  ...over,
});
const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe("座標換算", () => {
  it.each([vectorDefault, squareCentered, wideOffset])("戒圈中心一律落在版位圓心、可見寬一律等於 W", ({ metadata: m }) => {
    const c = toFrame(m, m.cx, m.cy);
    expect(c.x).toBeCloseTo(0.5, 9);
    expect(c.y).toBeCloseTo(RING_CENTER_Y, 9);
    expect(toFrame(m, m.cx - m.span / 2, m.cy).x).toBeCloseTo(0, 9);
    expect(toFrame(m, m.cx + m.span / 2, m.cy).x).toBeCloseTo(1, 9);
  });

  it("三種素材的主石點換算到同一位置（同輪廓不同畫布）", () => {
    const a = toFrame(squareCentered.metadata, 0.5, 0.296);
    const b = toFrame(wideOffset.metadata, 0.35, 0.2168);
    expect(Math.abs(a.x - b.x)).toBeLessThan(1e-3);
    expect(Math.abs(a.y - b.y)).toBeLessThan(1e-3);
  });
});

describe("草稿驗證", () => {
  it.each([vectorDefault, squareCentered, wideOffset])("有效素材通過", ({ asset, metadata }) => {
    expect(validateHeroDraft(draft(metadata), asset)).toEqual([]);
  });

  it("拒絕非有限數值", () => {
    const m = { ...squareCentered.metadata, cx: Number.NaN };
    expect(codes(validateHeroDraft(draft(m), squareCentered.asset))).toContain(HeroSlotErrorCode.INVALID_NUMBER);
    const m2 = { ...squareCentered.metadata, span: Number.POSITIVE_INFINITY };
    expect(codes(validateHeroDraft(draft(m2), squareCentered.asset))).toContain(HeroSlotErrorCode.INVALID_NUMBER);
  });

  it.each([0, -0.1, 1.01])("span=%s 超出 (0,1] 被拒絕", (span) => {
    const m = { ...squareCentered.metadata, span };
    expect(codes(validateHeroDraft(draft(m), squareCentered.asset))).toContain(HeroSlotErrorCode.SPAN_OUT_OF_RANGE);
  });

  it("aspect 必須等於伺服器量得的高÷寬，不收瀏覽器自報", () => {
    const m = { ...wideOffset.metadata, aspect: 1 };
    expect(codes(validateHeroDraft(draft(m), wideOffset.asset))).toContain(HeroSlotErrorCode.ASPECT_MISMATCH);
  });

  it("aspect 可以大於 1（直式素材）", () => {
    const asset = { width: 800, height: 1200, hasAlpha: true };
    const m: HeroMetadata = {
      cx: 0.5, cy: 0.5, span: 0.5, aspect: 1.5, stone: null,
      bbox: { left: 0.25, top: 0.31, right: 0.75, bottom: 0.666 },
      effects: { sweep: false, glint: false },
    };
    expect(validateHeroDraft(draft(m), asset)).toEqual([]);
  });

  it("未知契約版本被拒絕", () => {
    expect(codes(validateHeroDraft(draft(squareCentered.metadata, { contractVersion: "hero-slot/9" }), squareCentered.asset)))
      .toContain(HeroSlotErrorCode.UNKNOWN_CONTRACT_VERSION);
  });

  it("替代文字必填", () => {
    expect(codes(validateHeroDraft(draft(squareCentered.metadata, { alt: "  " }), squareCentered.asset)))
      .toContain(HeroSlotErrorCode.ALT_REQUIRED);
  });

  it("外框超出安全區時拒絕，不自動裁切", () => {
    // 可見寬與 span 一致，但外框高度遠超戒指比例：換算後超出版位上下
    const m = { ...squareCentered.metadata, bbox: { left: 0.3, top: 0.05, right: 0.7, bottom: 0.95 } };
    const issues = validateHeroDraft(draft(m), squareCentered.asset);
    expect(codes(issues)).toContain(HeroSlotErrorCode.BBOX_OUT_OF_SAFE_AREA);
  });

  it("外框座標顛倒被拒絕", () => {
    const m = { ...squareCentered.metadata, bbox: { left: 0.7, top: 0.268, right: 0.3, bottom: 0.7 } };
    expect(codes(validateHeroDraft(draft(m), squareCentered.asset))).toContain(HeroSlotErrorCode.BBOX_INVALID);
  });

  it("主石點落在戒圈下半部被拒絕", () => {
    const m = { ...squareCentered.metadata, stone: { x: 0.5, y: 0.69 } };
    expect(codes(validateHeroDraft(draft(m), squareCentered.asset))).toContain(HeroSlotErrorCode.STONE_OUT_OF_SAFE_AREA);
  });

  it("無主石時可關閉反光；開反光卻沒主石被拒絕", () => {
    const off = { ...squareCentered.metadata, stone: null, effects: { sweep: true, glint: false } };
    expect(validateHeroDraft(draft(off), squareCentered.asset)).toEqual([]);
    const on = { ...off, effects: { sweep: true, glint: true } };
    expect(codes(validateHeroDraft(draft(on), squareCentered.asset))).toContain(HeroSlotErrorCode.STONE_OUT_OF_SAFE_AREA);
  });

  it("不透明素材不可開光掃", () => {
    const asset = { ...squareCentered.asset, hasAlpha: false };
    expect(codes(validateHeroDraft(draft(squareCentered.metadata), asset))).toContain(HeroSlotErrorCode.SWEEP_REQUIRES_ALPHA);
  });

  it("拒絕多餘欄位（例如偽造的 approvedBy 或瀏覽器自報尺寸）", () => {
    expect(codes(validateHeroDraft(draft(squareCentered.metadata, { approvedBy: "director" }), squareCentered.asset)))
      .toContain(HeroSlotErrorCode.VALIDATION_ERROR);
    const m = { ...squareCentered.metadata, width: 1000 } as unknown as HeroMetadata;
    expect(codes(validateHeroDraft(draft(m), squareCentered.asset))).toContain(HeroSlotErrorCode.VALIDATION_ERROR);
  });
});

describe("G1 覆核重現的漏洞（必須拒絕）", () => {
  it("外框可見寬與 span 不一致（可見寬只有 0.5W）", () => {
    const m = { ...squareCentered.metadata, bbox: { left: 0.4, top: 0.268, right: 0.6, bottom: 0.7 } };
    expect(codes(validateHeroDraft(draft(m), squareCentered.asset))).toContain(HeroSlotErrorCode.SPAN_BBOX_MISMATCH);
  });
  it("G1 r2 重現：極小 span 以絕對容差混過（span=1e-6、外框寬 5e-7）", () => {
    const m = { ...squareCentered.metadata, span: 1e-6, cx: 0.5, bbox: { left: 0.5 - 2.5e-7, top: 0.268, right: 0.5 + 2.5e-7, bottom: 0.7 } };
    const c = codes(validateHeroDraft(draft(m), squareCentered.asset));
    expect(c).toContain(HeroSlotErrorCode.SPAN_BBOX_MISMATCH);
    expect(c).toContain(HeroSlotErrorCode.RING_TOO_SMALL);
  });
  it("外框寬與 span 相對誤差超過 1e-6 即拒絕", () => {
    const m = { ...squareCentered.metadata, span: 0.4 * (1 + 2e-6) };
    expect(codes(validateHeroDraft(draft(m), squareCentered.asset))).toContain(HeroSlotErrorCode.SPAN_BBOX_MISMATCH);
  });
  it("戒指可見寬不足 320px 拒絕", () => {
    const asset = { width: 600, height: 600, hasAlpha: true };
    const m: HeroMetadata = { ...squareCentered.metadata, span: 0.5, bbox: { left: 0.25, top: 0.25, right: 0.75, bottom: 0.79 }, stone: { x: 0.5, y: 0.3 } };
    expect(codes(validateHeroDraft(draft(m), asset))).toContain(HeroSlotErrorCode.RING_TOO_SMALL);
  });
  it("主石點在外框外", () => {
    const m = { ...squareCentered.metadata, stone: { x: 0.5, y: 0.25 } };
    expect(codes(validateHeroDraft(draft(m), squareCentered.asset))).toContain(HeroSlotErrorCode.POINT_OUTSIDE_BBOX);
  });
  it("戒圈中心在外框外", () => {
    const m = { ...squareCentered.metadata, cx: 0.25 };
    expect(codes(validateHeroDraft(draft(m), squareCentered.asset))).toContain(HeroSlotErrorCode.POINT_OUTSIDE_BBOX);
  });
  it.each([
    { width: 1000, height: Number.POSITIVE_INFINITY },
    { width: 1000, height: Number.NaN },
    { width: 1000.5, height: 1000 },
    { width: 0, height: 1000 },
    { width: -1000, height: -1000 },
  ])("素材事實無效：%o", (dims) => {
    expect(codes(validateHeroDraft(draft(squareCentered.metadata), { ...dims, hasAlpha: true })))
      .toEqual([HeroSlotErrorCode.ASSET_FACTS_INVALID]);
  });
  it("aspect 只容許捨入誤差，不接受 ±0.5% 的寬鬆比對", () => {
    const m = { ...wideOffset.metadata, aspect: 0.625 * 1.004 };
    expect(codes(validateHeroDraft(draft(m), wideOffset.asset))).toContain(HeroSlotErrorCode.ASPECT_MISMATCH);
    const ok = { ...wideOffset.metadata, aspect: 0.6250000001 };
    expect(validateHeroDraft(draft(ok), wideOffset.asset)).toEqual([]);
  });
});

describe("內容雜湊", () => {
  const base = {
    slotKey: HERO_SLOT_KEY, kind: "image" as const, assetId: "asset_1", assetHash: "a".repeat(64),
    contractVersion: HERO_CONTRACT_VERSION, alt: "戒指", metadata: squareCentered.metadata,
  };
  it("鍵順序不影響雜湊", () => {
    const reversed = Object.fromEntries(Object.entries(base.metadata).reverse()) as typeof base.metadata;
    const reordered = Object.fromEntries(Object.entries({ ...base, metadata: reversed }).reverse()) as typeof base;
    expect(heroContentHash(reordered)).toBe(heroContentHash(base));
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe('{"a":[2,{"c":2,"d":1}],"b":1}');
  });
  it("任何內容改變都會改變雜湊", () => {
    const h = heroContentHash(base);
    expect(heroContentHash({ ...base, alt: "戒指 " })).not.toBe(h);
    expect(heroContentHash({ ...base, assetHash: "b".repeat(64) })).not.toBe(h);
    expect(heroContentHash({ ...base, metadata: { ...base.metadata, cx: 0.5001 } })).not.toBe(h);
  });
});

describe("前台 CSS 變數", () => {
  it("無主石時不輸出 --sx/--sy", () => {
    expect(heroCssVars({ ...squareCentered.metadata, stone: null })).toEqual({ "--cx": "0.5", "--cy": "0.5", "--span": "0.4", "--aspect": "1" });
  });
});
