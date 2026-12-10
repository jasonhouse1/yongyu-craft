/**
 * WO-HERO-SLOT-01 · G2-R2 R2-C：Hero 專用私有素材庫（A+）。
 *
 * 與既有通用媒體服務（前端 /media/，公開、快取一年）完全分開，不改其公開契約：
 * 1. 受保護上傳：只經後台 API 收 bytes，不經公開 /media/ 路徑。
 * 2. 完整解碼與安全轉存：sharp（libvips）完整解碼，限制像素、位元組、併發；
 *    拒絕動畫；重新編碼為靜態 WebP，移除 EXIF／XMP／ICC 等私人 metadata（色彩轉為 sRGB）。
 * 3. 私有 SHA-256 內容定址：檔名＝轉存後 bytes 的 sha256；只建立不覆寫，
 *    同名已存在時逐位元組比對，相同即沿用（冪等），不同即判定毀損。
 * 4. 讀取時重算雜湊，與檔名不符即拒絕（防止落地後被竄改）。
 * 5. 公開只經「已發布＋已核實＋完整性」守門的端點回傳（見 controller），預覽需個人身分。
 *
 * R2 範圍：只用測試專用暫存目錄（HERO_PRIVATE_MEDIA_DIR）。不新增正式 Volume、
 * 不自動清除孤立素材、不影響既有作品圖片。未設定目錄 → 上傳與讀取 503。
 */
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, open, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { AssetSourceError, factsFromBytes, MAX_ASSET_BYTES, type AssetBytes, type AssetSource } from "./asset-source";
import { boundedGate } from "./gate";

/** 私有素材鍵：sha256（小寫 hex）＋ .webp。 */
export const PRIVATE_KEY_PATTERN = /^[0-9a-f]{64}\.webp$/;
/** 解碼像素上限（約 4000 萬像素，例如 8000×5000）。 */
export const MAX_INPUT_PIXELS = 40_000_000;
/** 單邊上限（WebP 格式上限）。 */
export const MAX_SIDE = 16_383;

export interface PrivateMediaStore {
  /** 寫入（只建立不覆寫）；回傳內容定址鍵。 */
  put(bytes: Uint8Array): Promise<string>;
  /** 讀取並驗證雜湊；不存在回 null。 */
  get(key: string): Promise<Uint8Array | null>;
}

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

/** 檔案系統實作：<dir>/<sha256>.webp。暫存檔以 O_EXCL 建立，再以 link() 原子發布（目標存在即失敗，不覆寫）。 */
export function fsPrivateMediaStore(dir: string): PrivateMediaStore {
  const root = path.resolve(dir);
  const fileOf = (key: string) => {
    if (!PRIVATE_KEY_PATTERN.test(key)) throw new AssetSourceError("HERO_ASSET_KEY_INVALID", "私有素材鍵格式不正確");
    return path.join(root, key);
  };
  return {
    async put(bytes) {
      if (bytes.length === 0 || bytes.length > MAX_ASSET_BYTES) throw new AssetSourceError("HERO_ASSET_NOT_WEBP", "素材大小不合規");
      await mkdir(root, { recursive: true });
      const key = `${sha256(bytes)}.webp`;
      const final = fileOf(key);
      const tmp = path.join(root, `.tmp-${randomUUID()}`);
      const fh = await open(tmp, "wx", 0o600);
      try {
        await fh.writeFile(bytes);
        await fh.sync();
      } finally {
        await fh.close();
      }
      try {
        await link(tmp, final);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        const existing = await readFile(final);
        if (!sameBytes(existing, bytes)) throw new Error(`private media ${key} exists with different bytes`);
      } finally {
        await unlink(tmp).catch(() => undefined);
      }
      return key;
    },
    async get(key) {
      let bytes: Buffer;
      try {
        bytes = await readFile(fileOf(key));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
      if (`${sha256(bytes)}.webp` !== key) throw new Error(`private media ${key} integrity check failed`);
      return bytes;
    },
  };
}

/** 發布前重驗用的素材來源：從私有庫讀、驗雜湊、再做 WebP 結構檢查。 */
export function privateAssetSource(store: PrivateMediaStore | null): AssetSource {
  return {
    async load(key) {
      if (!PRIVATE_KEY_PATTERN.test(key)) throw new AssetSourceError("HERO_ASSET_KEY_INVALID", "素材檔名格式不正確");
      if (!store) throw new AssetSourceError("HERO_ASSET_SOURCE_NOT_CONFIGURED", "未設定私有素材庫");
      let bytes: Uint8Array | null;
      try {
        bytes = await store.get(key);
      } catch {
        throw new AssetSourceError("HERO_ASSET_FETCH_FAILED", "私有素材完整性檢查失敗");
      }
      if (!bytes) throw new AssetSourceError("HERO_ASSET_FETCH_FAILED", "私有素材不存在");
      const facts: AssetBytes = factsFromBytes(bytes);
      if (`${facts.fileHash}.webp` !== key) throw new AssetSourceError("HERO_ASSET_FETCH_FAILED", "私有素材雜湊不符");
      return facts;
    },
  };
}

export type Sanitizer = (bytes: Uint8Array) => Promise<Uint8Array>;

/**
 * sharp 完整解碼＋安全轉存。資源限制：像素、輸入位元組、單邊、併發 1／佇列 4／等候 15 秒。
 * 只收 WebP 輸入；動畫拒絕；輸出靜態 WebP、無 metadata。
 */
export function sharpSanitizer(opts: { maxActive?: number; maxQueue?: number; waitMs?: number; maxPixels?: number } = {}): Sanitizer {
  const maxPixels = opts.maxPixels ?? MAX_INPUT_PIXELS;
  const gate = boundedGate(opts.maxActive ?? 1, opts.maxQueue ?? 4, opts.waitMs ?? 15_000);
  return (bytes) =>
    gate(async () => {
      if (bytes.length === 0 || bytes.length > MAX_ASSET_BYTES) throw new AssetSourceError("HERO_ASSET_NOT_WEBP", "素材大小不合規");
      const { default: sharp } = await import("sharp");
      sharp.cache(false);
      sharp.concurrency(1);
      try {
        const input = sharp(bytes, { limitInputPixels: maxPixels, failOn: "error", animated: true, sequentialRead: true });
        const meta = await input.metadata();
        if (meta.format !== "webp") throw new AssetSourceError("HERO_ASSET_NOT_WEBP", "只接受 WebP");
        if ((meta.pages ?? 1) !== 1) throw new AssetSourceError("HERO_ASSET_NOT_WEBP", "不接受動畫 WebP");
        if (!meta.width || !meta.height || meta.width > MAX_SIDE || meta.height > MAX_SIDE) {
          throw new AssetSourceError("HERO_ASSET_NOT_WEBP", "尺寸超出上限");
        }
        // 完整解碼後重新編碼；sharp 預設不帶任何 metadata（EXIF／XMP／ICC 皆移除）
        const out = await sharp(bytes, { limitInputPixels: maxPixels, failOn: "error", sequentialRead: true })
          .toColourspace("srgb")
          .webp({ quality: 92, alphaQuality: 100, effort: 4 })
          .toBuffer();
        factsFromBytes(out); // 輸出也必須通過結構檢查
        return new Uint8Array(out);
      } catch (e) {
        if (e instanceof AssetSourceError) throw e;
        throw new AssetSourceError("HERO_ASSET_NOT_WEBP", "素材無法完整解碼");
      }
    });
}
