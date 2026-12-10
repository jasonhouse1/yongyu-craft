/**
 * WO-HERO-SLOT-01 · C 段：前端對位工具的換算（apps/frontend/lib/hero-slot.ts）必須與後端契約一致，
 * 避免兩邊常數或公式漂移造成「預覽看起來對、伺服器卻拒絕」或反之。
 */
import { describe, expect, it } from "vitest";
import * as fe from "../../../../frontend/lib/hero-slot";
import {
  FRAME_HEIGHT,
  HERO_CONTRACT_VERSION,
  MIN_VISIBLE_PX,
  RING_CENTER_Y,
  SAFE_AREA_TOLERANCE,
  toFrame,
  validateHeroDraft,
} from "./hero-slot.contract";

describe("前端對位換算 ↔ 後端契約一致", () => {
  it("常數一致", () => {
    expect(fe.HERO_CONTRACT_VERSION).toBe(HERO_CONTRACT_VERSION);
    expect(fe.FRAME_HEIGHT).toBe(FRAME_HEIGHT);
    expect(fe.RING_CENTER_Y).toBe(RING_CENTER_Y);
    expect(fe.SAFE_AREA_TOLERANCE).toBe(SAFE_AREA_TOLERANCE);
    expect(fe.MIN_VISIBLE_PX).toBe(MIN_VISIBLE_PX);
  });

  it("toFrame 對任意點結果相同", () => {
    const m = { cx: 0.41, cy: 0.57, span: 0.43, aspect: 0.83 };
    for (const [u, v] of [[0, 0], [1, 1], [0.41, 0.57], [0.2, 0.9]]) {
      expect(fe.toFrame(m, u, v)).toEqual(toFrame(m, u, v));
    }
  });

  it("素材擺放：真圓心落在版位錨點 (0.5, RING_CENTER_Y)", () => {
    const m = { cx: 0.389, cy: 0.547, span: 0.422, aspect: 1500 / 1800 };
    const p = fe.imagePlacement(m);
    expect(p.left + m.cx * p.width).toBeCloseTo(0.5, 12);
    expect(p.top + m.cy * p.height).toBeCloseTo(RING_CENTER_Y, 12);
  });

  it("deriveMetadata 產出的內容通過後端驗證；前端提示為空", () => {
    const size = { width: 1600, height: 1600, hasAlpha: true };
    const m = fe.deriveMetadata(
      size,
      { bbox: { left: 380, top: 340.5, right: 1220, bottom: 1320 }, center: { x: 800, y: 900 }, stone: { x: 800, y: 430.5 } },
      { sweep: true, glint: true },
    );
    expect(validateHeroDraft({ contractVersion: HERO_CONTRACT_VERSION, assetId: "a1", alt: "測試", metadata: m }, size)).toEqual([]);
    expect(fe.localHints(m, size, true)).toEqual([]);
  });

  it("超出安全區：前後端都擋", () => {
    const size = { width: 1800, height: 1500, hasAlpha: false };
    const m = fe.deriveMetadata(size, { bbox: { left: 0, top: 331.5, right: 1080, bottom: 1200 }, center: { x: 700, y: 820 }, stone: null }, { sweep: false, glint: false });
    const codes = validateHeroDraft({ contractVersion: HERO_CONTRACT_VERSION, assetId: "a1", alt: "測試", metadata: m }, size).map((i) => i.code);
    expect(codes).toContain("HERO_SLOT_BBOX_OUT_OF_SAFE_AREA");
    expect(fe.localHints(m, size, false)).toContain("外框超出版位安全區");
  });
});
