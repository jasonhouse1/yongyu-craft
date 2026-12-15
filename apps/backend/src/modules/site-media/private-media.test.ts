import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AssetSourceError } from "./asset-source";
import { boundedGate, MediaBusyError } from "./gate";
import { fsPrivateMediaStore, privateAssetSource, sharpSanitizer } from "./private-media";
import { inspectWebp } from "./webp";
import { WEBP_FIXTURES } from "./webp.fixtures";

const buf = (k: keyof typeof WEBP_FIXTURES) => new Uint8Array(Buffer.from(WEBP_FIXTURES[k], "base64"));
// 以 sharp 產生的 2 幀動畫 WebP 與 PNG（負例）
const ANIMATED = new Uint8Array(Buffer.from("UklGRogAAABXRUJQVlA4WAoAAAASAAAAAwAAAwAAQU5JTQYAAAD/////AABBTk1GKgAAAAAAAAAAAAMAAAMAAGQAAAJWUDhMEQAAAC8DwAAQB1CFKlShCoGI6H8AAEFOTUYqAAAAAAAAAAAAAwAAAwAAZAAAAlZQOEwRAAAALwPAABAHUOQiF7nIgYjofwAA", "base64"));
const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVR4nGP4DwYMEAoAU7oL9ZisIGcAAAAASUVORK5CYII=", "base64"));
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "hero-private-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("私有內容定址素材庫（A+）", () => {
  it("鍵＝sha256；同 bytes 重複寫入冪等；讀回驗雜湊", async () => {
    const store = fsPrivateMediaStore(dir);
    const bytes = buf("losslessOpaque");
    const k1 = await store.put(bytes);
    expect(k1).toBe(`${sha(bytes)}.webp`);
    expect(await store.put(bytes)).toBe(k1);
    expect(Buffer.from((await store.get(k1))!)).toEqual(Buffer.from(bytes));
    expect((await readdir(dir)).filter((f) => f.startsWith(".tmp-"))).toEqual([]); // 暫存檔已清
  });

  it("不覆寫：同名檔已被改成不同內容時，寫入失敗且不改動現有檔", async () => {
    const store = fsPrivateMediaStore(dir);
    const bytes = buf("lossyOpaque");
    const key = `${sha(bytes)}.webp`;
    await writeFile(path.join(dir, key), Buffer.from("tampered"));
    await expect(store.put(bytes)).rejects.toThrow(/different bytes/);
    await expect(store.get(key)).rejects.toThrow(/integrity/);
  });

  it("落地後被竄改 → 讀取拒絕；鍵格式不合 → 拒絕（防路徑穿越）", async () => {
    const store = fsPrivateMediaStore(dir);
    const key = await store.put(buf("lossyAlpha"));
    await writeFile(path.join(dir, key), Buffer.from("x"));
    await expect(store.get(key)).rejects.toThrow(/integrity/);
    await expect(store.get("../etc/passwd")).rejects.toBeInstanceOf(AssetSourceError);
    expect(await store.get(`${"0".repeat(64)}.webp`)).toBeNull();
  });

  it("私有來源：未設定 → SOURCE_NOT_CONFIGURED；完整性失敗 → FETCH_FAILED；正常回事實", async () => {
    await expect(privateAssetSource(null).load(`${"a".repeat(64)}.webp`)).rejects.toMatchObject({ code: "HERO_ASSET_SOURCE_NOT_CONFIGURED" });
    const store = fsPrivateMediaStore(dir);
    const bytes = buf("losslessAlphaIcc");
    const key = await store.put(bytes);
    const facts = await privateAssetSource(store).load(key);
    expect(facts).toMatchObject({ width: 40, height: 25, hasAlpha: true, fileHash: sha(bytes) });
    await expect(privateAssetSource(store).load("x.webp")).rejects.toMatchObject({ code: "HERO_ASSET_KEY_INVALID" });
  });
});

describe("完整解碼與安全轉存（sharp）", () => {
  const sanitize = sharpSanitizer({ maxPixels: 10_000 });

  it("轉存後仍是靜態 WebP，尺寸與透明度保留，ICC 等 metadata 移除", async () => {
    const out = await sanitize(buf("losslessAlphaIcc"));
    const f = inspectWebp(out);
    expect(f).toMatchObject({ width: 40, height: 25, hasAlpha: true });
    expect(Buffer.from(out).includes(Buffer.from("ICCP"))).toBe(false);
    expect(Buffer.from(out).includes(Buffer.from("EXIF"))).toBe(false);
    expect(Buffer.from(out).includes(Buffer.from("XMP "))).toBe(false);
  });

  it("拒絕動畫、非 WebP、超過像素上限、空檔、截斷檔", async () => {
    await expect(sanitize(ANIMATED)).rejects.toMatchObject({ code: "HERO_ASSET_NOT_WEBP" });
    await expect(sanitize(PNG)).rejects.toMatchObject({ code: "HERO_ASSET_NOT_WEBP" });
    await expect(sharpSanitizer({ maxPixels: 100 })(buf("losslessOpaque"))).rejects.toMatchObject({ code: "HERO_ASSET_NOT_WEBP" });
    await expect(sanitize(new Uint8Array(0))).rejects.toMatchObject({ code: "HERO_ASSET_NOT_WEBP" });
    const full = buf("lossyOpaque");
    await expect(sanitize(full.slice(0, full.length - 10))).rejects.toMatchObject({ code: "HERO_ASSET_NOT_WEBP" });
  });
});

describe("有界併發閘門（R2-05）", () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("同時執行數永不超過上限（含名額交接時的新請求）", async () => {
    const gate = boundedGate(2, 10, 1000);
    let active = 0;
    let peak = 0;
    const job = () => gate(async () => { active++; peak = Math.max(peak, active); await sleep(5); active--; });
    await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 3 === 0 ? sleep(3).then(job) : job())));
    expect(peak).toBe(2);
  });

  it("佇列滿立即拒絕；等候逾時退出佇列；取消即退出", async () => {
    const gate = boundedGate(1, 1, 20);
    const hold = gate(() => sleep(60));
    const queued = gate(async () => "late");
    await expect(gate(async () => "x")).rejects.toBeInstanceOf(MediaBusyError); // 佇列已滿
    await expect(queued).rejects.toBeInstanceOf(MediaBusyError); // 等候逾時
    const ac = new AbortController();
    const waiting = gate(async () => "y", ac.signal);
    ac.abort();
    await expect(waiting).rejects.toBeInstanceOf(MediaBusyError);
    await hold;
    expect(await gate(async () => "ok")).toBe("ok"); // 名額有正確歸還
  });
});
