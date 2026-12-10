import { describe, expect, it } from "vitest";
import { WEBP_FIXTURES } from "./webp.fixtures";
import { WebpError, inspectWebp } from "./webp";

const buf = (k: keyof typeof WEBP_FIXTURES) => new Uint8Array(Buffer.from(WEBP_FIXTURES[k], "base64"));
const setU32 = (b: Uint8Array, o: number, v: number) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; };

describe("靜態 WebP 驗證", () => {
  it("正式轉存設定（無損＋透明＋ICC）：讀出尺寸與透明度", () => {
    expect(inspectWebp(buf("losslessAlphaIcc"))).toEqual({ width: 40, height: 25, hasAlpha: true, format: "lossless" });
  });
  it("無損不透明", () => {
    expect(inspectWebp(buf("losslessOpaque"))).toEqual({ width: 30, height: 20, hasAlpha: false, format: "lossless" });
  });
  it("有損＋ALPH", () => {
    expect(inspectWebp(buf("lossyAlpha"))).toEqual({ width: 40, height: 25, hasAlpha: true, format: "lossy" });
  });
  it("有損不透明", () => {
    expect(inspectWebp(buf("lossyOpaque"))).toEqual({ width: 16, height: 16, hasAlpha: false, format: "lossy" });
  });

  it("截斷檔案被拒絕", () => {
    const b = buf("losslessAlphaIcc");
    expect(() => inspectWebp(b.slice(0, b.length - 4))).toThrow(WebpError);
  });
  it("RIFF 長度被竄改被拒絕", () => {
    const b = buf("losslessOpaque");
    setU32(b, 4, b.length);
    expect(() => inspectWebp(b)).toThrow(/RIFF 長度/);
  });
  it("尾端附加資料（例如藏檔）被拒絕", () => {
    const b = buf("losslessOpaque");
    const big = new Uint8Array(b.length + 8);
    big.set(b);
    big.set([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0], b.length);
    setU32(big, 4, big.length - 8);
    expect(() => inspectWebp(big)).toThrow(WebpError);
  });
  it("動畫旗標被拒絕", () => {
    const b = buf("losslessAlphaIcc");
    b[20] |= 0x02;
    expect(() => inspectWebp(b)).toThrow(/動畫/);
  });
  it("畫布尺寸與影像不符被拒絕", () => {
    const b = buf("losslessAlphaIcc");
    b[24] = (b[24] + 1) & 255; // 畫布寬 −1 的低位元組
    expect(() => inspectWebp(b)).toThrow(/畫布/);
  });
  it("VP8X 沒開透明旗標時，即使影像含 alpha 也視為不透明（不信單一來源）", () => {
    const b = buf("losslessAlphaIcc");
    b[20] &= ~0x10;
    expect(inspectWebp(b).hasAlpha).toBe(false);
  });
  it("非 WebP（PNG 檔頭）被拒絕", () => {
    expect(() => inspectWebp(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1]))).toThrow(WebpError);
  });
  it("未知區塊被拒絕", () => {
    const b = buf("losslessAlphaIcc");
    // 把 ICCP 改名為未知區塊
    const i = Buffer.from(b).indexOf("ICCP");
    b.set([0x5a, 0x5a, 0x5a, 0x5a], i);
    expect(() => inspectWebp(b)).toThrow(/未知區塊/);
  });
});
