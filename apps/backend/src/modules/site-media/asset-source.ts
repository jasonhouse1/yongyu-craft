/**
 * WO-HERO-SLOT-01 · B：從前端媒體服務的公開路徑抓取素材 bytes（G1 r1 裁決 1）。
 * G2-R2 起 Hero 素材改走私有素材庫（private-media.ts），此來源預設不接線，
 * 只保留供日後「從既有媒體遷入」的受控工具使用。
 * - 固定受控 origin（環境變數 MEDIA_ORIGIN，必須 https；開發可用 http://localhost）。
 * - 只收與前端 filenamePattern 相同的 UUIDv4 檔名。
 * - 禁止重新導向、限制逾時與位元組數。
 * - 對「同一份 bytes」做 WebP 驗證與雜湊。
 */
import { createHash } from "node:crypto";
import { boundedGate, MediaBusyError } from "./gate";
import { inspectWebp, type WebpFacts } from "./webp";

export const STORAGE_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/;
export const MAX_ASSET_BYTES = 20 * 1024 * 1024;
export const FETCH_TIMEOUT_MS = 10_000;
/** 同時抓檔上限（G2 F12）：避免多筆 20 MiB 素材同時進記憶體。 */
export const MAX_CONCURRENT_FETCHES = 2;
/** 等候佇列上限與最長等候（G2-R2 R2-05）。 */
export const MAX_QUEUED_FETCHES = 8;
export const FETCH_QUEUE_WAIT_MS = 15_000;

export class AssetSourceError extends Error {
  constructor(public readonly code: "HERO_ASSET_KEY_INVALID" | "HERO_ASSET_SOURCE_NOT_CONFIGURED" | "HERO_ASSET_FETCH_FAILED" | "HERO_ASSET_NOT_WEBP", message: string) {
    super(message);
  }
}

export interface AssetBytes extends WebpFacts {
  fileHash: string;
  byteSize: number;
  mimeType: "image/webp";
}

export interface AssetSource {
  load(storageKey: string): Promise<AssetBytes>;
}

export function parseMediaOrigin(raw: string | undefined): URL | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return null;
    if (u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) return null;
    return u;
  } catch {
    return null;
  }
}

/** 由 bytes 計算事實（供抓取結果與測試共用）。 */
export function factsFromBytes(bytes: Uint8Array): AssetBytes {
  let facts: WebpFacts;
  try {
    facts = inspectWebp(bytes);
  } catch (e) {
    throw new AssetSourceError("HERO_ASSET_NOT_WEBP", (e as Error).message);
  }
  return { ...facts, fileHash: createHash("sha256").update(bytes).digest("hex"), byteSize: bytes.length, mimeType: "image/webp" };
}

export function httpAssetSource(
  originRaw: string | undefined, fetchImpl: typeof fetch = fetch, maxConcurrent = MAX_CONCURRENT_FETCHES,
  maxQueued = MAX_QUEUED_FETCHES, queueWaitMs = FETCH_QUEUE_WAIT_MS,
): AssetSource {
  const origin = parseMediaOrigin(originRaw);
  const limit = boundedGate(maxConcurrent, maxQueued, queueWaitMs);
  return {
    load: async (storageKey) => {
      try {
        return await limit(() => loadOne(storageKey));
      } catch (e) {
        if (e instanceof MediaBusyError) throw new AssetSourceError("HERO_ASSET_FETCH_FAILED", "素材抓取忙碌中，請稍後再試");
        throw e;
      }
    },
  };
  async function loadOne(storageKey: string): Promise<AssetBytes> {
    {
      if (!STORAGE_KEY_PATTERN.test(storageKey)) throw new AssetSourceError("HERO_ASSET_KEY_INVALID", "素材檔名格式不正確");
      if (!origin) throw new AssetSourceError("HERO_ASSET_SOURCE_NOT_CONFIGURED", "未設定受控素材來源 MEDIA_ORIGIN");
      const url = new URL(`/media/${storageKey}`, origin);
      let res: Response;
      try {
        res = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: "image/webp" } });
      } catch {
        throw new AssetSourceError("HERO_ASSET_FETCH_FAILED", "無法取得素材檔");
      }
      // G2-R2 R2-05：拒絕前一律釋放回應主體（不留連線與緩衝）
      const discard = () => res.body?.cancel().catch(() => undefined);
      if (res.status !== 200 || !res.body) {
        await discard();
        throw new AssetSourceError("HERO_ASSET_FETCH_FAILED", `素材檔回應 ${res.status}`);
      }
      const declared = Number(res.headers.get("content-length") ?? "0");
      if (declared > MAX_ASSET_BYTES) {
        await discard();
        throw new AssetSourceError("HERO_ASSET_FETCH_FAILED", "素材檔過大");
      }
      const reader = res.body.getReader();
      const parts: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.length;
          if (total > MAX_ASSET_BYTES) {
            await reader.cancel().catch(() => undefined);
            throw new AssetSourceError("HERO_ASSET_FETCH_FAILED", "素材檔過大");
          }
          parts.push(value);
        }
      } catch (e) {
        // G2 F10：收到標頭後逾時或串流中斷，一律轉為領域錯誤
        await reader.cancel().catch(() => undefined);
        if (e instanceof AssetSourceError) throw e;
        throw new AssetSourceError("HERO_ASSET_FETCH_FAILED", "素材檔傳輸中斷");
      }
      const bytes = new Uint8Array(total);
      let o = 0;
      for (const p of parts) {
        bytes.set(p, o);
        o += p.length;
      }
      return factsFromBytes(bytes);
    }
  }
}
