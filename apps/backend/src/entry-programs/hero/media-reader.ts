// WO-H02-HERO-INTEGRATION-01 A/B: read-only private media access for the publish entry program.
//
// The entry program only needs to re-read already-ingested assets, so it gets a reader instead of the site-media
// PrivateMediaStore (which also writes and pulls in the sharp sanitizer). Least privilege + bounded resources:
//   - key must be <sha256>.webp (no path separators, no traversal);
//   - the path must be a regular file, not a symlink (lstat), opened read-only;
//   - size checked on the open handle before reading (≤ ENTRY_MAX_ASSET_BYTES, the site-media ingest cap);
//   - the read is aborted after ENTRY_READ_TIMEOUT_MS;
//   - content must hash back to the key (integrity), otherwise it throws.
import { createHash } from "node:crypto";
import { lstat, open } from "node:fs/promises";
import path from "node:path";

export const ENTRY_MAX_ASSET_BYTES = 20 * 1024 * 1024; // = site-media MAX_ASSET_BYTES (ingest cap)
export const ENTRY_READ_TIMEOUT_MS = 10_000;
const KEY = /^[0-9a-f]{64}\.webp$/;

export interface EntryMediaReader {
  /** Bytes of an ingested asset, integrity-checked; null if it does not exist. Throws on any other problem. */
  get(key: string): Promise<Uint8Array | null>;
}

export function fsEntryMediaReader(dir: string, o: { maxBytes?: number; timeoutMs?: number } = {}): EntryMediaReader {
  const root = path.resolve(dir);
  const maxBytes = o.maxBytes ?? ENTRY_MAX_ASSET_BYTES;
  const timeoutMs = o.timeoutMs ?? ENTRY_READ_TIMEOUT_MS;
  return {
    async get(key) {
      if (typeof key !== "string" || !KEY.test(key)) throw new Error("media_key_invalid");
      const file = path.join(root, key);
      try {
        const st = await lstat(file);
        if (!st.isFile()) throw new Error("media_not_regular_file"); // symlinks, directories, devices
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
      const fh = await open(file, "r");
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
