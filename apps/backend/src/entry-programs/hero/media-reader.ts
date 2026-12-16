// WO-H02-HERO-INTEGRATION-01 A/B: read-only private media access for the publish entry program.
//
// The entry program only needs to re-read already-ingested assets, so it gets a reader instead of the site-media
// PrivateMediaStore (which also writes and pulls in the sharp sanitizer). Least privilege + bounded resources:
//   - key must be <sha256>.webp (no path separators, no traversal);
//   - the path must be a regular file, not a symlink (lstat), opened read-only;
//   - size checked on the open handle before reading (≤ ENTRY_MAX_ASSET_BYTES, the site-media ingest cap);
//   - the read is aborted after ENTRY_READ_TIMEOUT_MS;
//   - content must hash back to the key (integrity), otherwise it throws.
// I-Z-R2（7779647565）：open 加 O_NOFOLLOW，關閉 lstat→open 之間「換成符號連結」的檢查—使用間隙；平台沒有 O_NOFOLLOW
// （例如 Windows）時拒絕讀取（media_platform_unsupported），不以雜湊代替檔案隔離；另加 O_NONBLOCK（被換成 FIFO 不阻塞）。
// 每條路徑（含逾時、過大、竄改）都關檔。
import { createHash } from "node:crypto";
import { constants, lstat, open } from "node:fs/promises";
import path from "node:path";

export const ENTRY_MAX_ASSET_BYTES = 20 * 1024 * 1024; // = site-media MAX_ASSET_BYTES (ingest cap)
export const ENTRY_READ_TIMEOUT_MS = 10_000;
const KEY = /^[0-9a-f]{64}\.webp$/;

export interface EntryMediaReader {
  /** Bytes of an ingested asset, integrity-checked; null if it does not exist. Throws on any other problem. */
  get(key: string): Promise<Uint8Array | null>;
}

/** 檔案系統操作（測試可注入；正式一律用 node:fs/promises） */
export type EntryMediaFs = {
  lstat: (p: string) => Promise<{ isFile(): boolean }>;
  open: (p: string, flags: number) => Promise<{
    stat(): Promise<{ isFile(): boolean; size: number }>;
    readFile(o: { signal: AbortSignal }): Promise<Uint8Array>;
    close(): Promise<void>;
  }>;
  /** O_NOFOLLOW；undefined＝平台不支援 → 拒絕 */
  noFollow: number | undefined;
};
const realFs: EntryMediaFs = { lstat, open: (p, f) => open(p, f), noFollow: constants.O_NOFOLLOW };

export function fsEntryMediaReader(dir: string, o: { maxBytes?: number; timeoutMs?: number; fs?: EntryMediaFs } = {}): EntryMediaReader {
  const root = path.resolve(dir);
  const maxBytes = o.maxBytes ?? ENTRY_MAX_ASSET_BYTES;
  const timeoutMs = o.timeoutMs ?? ENTRY_READ_TIMEOUT_MS;
  const fs = o.fs ?? realFs;
  return {
    async get(key) {
      if (typeof key !== "string" || !KEY.test(key)) throw new Error("media_key_invalid");
      if (typeof fs.noFollow !== "number" || fs.noFollow === 0) throw new Error("media_platform_unsupported");
      const file = path.join(root, key);
      try {
        const st = await fs.lstat(file);
        if (!st.isFile()) throw new Error("media_not_regular_file"); // symlinks, directories, devices
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
      let fh: Awaited<ReturnType<EntryMediaFs["open"]>>;
      try {
        fh = await fs.open(file, constants.O_RDONLY | fs.noFollow | (constants.O_NONBLOCK ?? 0)); // NONBLOCK：間隙中換成 FIFO 也不會卡住
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "ELOOP" || code === "EMLINK") throw new Error("media_not_regular_file"); // 間隙中被換成符號連結
        if (code === "ENOENT") return null;
        throw e;
      }
      try {
        const st = await fh.stat();
        if (!st.isFile()) throw new Error("media_not_regular_file");
        if (st.size > maxBytes) throw new Error("media_too_large");
        const bytes = await fh.readFile({ signal: AbortSignal.timeout(timeoutMs) });
        if (bytes.length !== st.size || bytes.length > maxBytes) throw new Error("media_changed_while_reading");
        if (`${createHash("sha256").update(bytes).digest("hex")}.webp` !== key) throw new Error("media_integrity_failed");
        return bytes;
      } finally {
        await fh.close();
      }
    },
  };
}
