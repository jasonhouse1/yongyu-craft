import { describe, expect, it } from "vitest";
import { AssetSourceError, MAX_ASSET_BYTES, httpAssetSource, parseMediaOrigin } from "./asset-source";
import { WEBP_FIXTURES } from "./webp.fixtures";

const KEY = "11111111-1111-4111-8111-111111111111.webp";
const webp = Buffer.from(WEBP_FIXTURES.losslessAlphaIcc, "base64");

type Call = { url: string; init: RequestInit };
const stub = (respond: (url: string) => Response) => {
  const calls: Call[] = [];
  const f = (async (url: URL | string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return respond(String(url));
  }) as unknown as typeof fetch;
  return { f, calls };
};
const code = async (p: Promise<unknown>) => p.then(() => "OK", (e) => (e instanceof AssetSourceError ? e.code : String(e)));

describe("受控素材來源", () => {
  it("origin 只收 https（本機可 http），不收帳密、路徑、查詢", () => {
    expect(parseMediaOrigin("https://www.example.com")).not.toBeNull();
    expect(parseMediaOrigin("http://localhost:3001")).not.toBeNull();
    for (const bad of ["http://example.com", "https://u:p@example.com", "https://example.com/x", "https://example.com?a=1", "ftp://example.com", "nonsense", undefined]) {
      expect(parseMediaOrigin(bad)).toBeNull();
    }
  });

  it("成功：同一份 bytes 量測與雜湊", async () => {
    const { f, calls } = stub(() => new Response(webp, { status: 200 }));
    const r = await httpAssetSource("https://media.example", f).load(KEY);
    expect(r).toMatchObject({ width: 40, height: 25, hasAlpha: true, byteSize: webp.length });
    expect(r.fileHash).toMatch(/^[0-9a-f]{64}$/);
    expect(calls[0].url).toBe(`https://media.example/media/${KEY}`);
    expect(calls[0].init.redirect).toBe("error");
  });

  it.each(["../x.webp", "11111111-1111-1111-1111-111111111111.webp", `${KEY}?x`, "a.png"])("檔名 %s 不合規 → 不發請求", async (k) => {
    const { f, calls } = stub(() => new Response(webp));
    expect(await code(httpAssetSource("https://media.example", f).load(k))).toBe("HERO_ASSET_KEY_INVALID");
    expect(calls).toHaveLength(0);
  });

  it("未設定 origin → NOT_CONFIGURED", async () => {
    expect(await code(httpAssetSource(undefined).load(KEY))).toBe("HERO_ASSET_SOURCE_NOT_CONFIGURED");
  });

  it("重新導向（fetch 以 redirect:error 拋錯）→ FETCH_FAILED", async () => {
    const f = (async () => { throw new TypeError("redirect mode is set to error"); }) as unknown as typeof fetch;
    expect(await code(httpAssetSource("https://media.example", f).load(KEY))).toBe("HERO_ASSET_FETCH_FAILED");
  });

  it("非 200 → FETCH_FAILED", async () => {
    const { f } = stub(() => new Response("no", { status: 404 }));
    expect(await code(httpAssetSource("https://media.example", f).load(KEY))).toBe("HERO_ASSET_FETCH_FAILED");
  });

  it("宣告或實際超過上限 → FETCH_FAILED", async () => {
    const declared = stub(() => new Response(webp, { status: 200, headers: { "content-length": String(MAX_ASSET_BYTES + 1) } }));
    expect(await code(httpAssetSource("https://media.example", declared.f).load(KEY))).toBe("HERO_ASSET_FETCH_FAILED");
    const huge = new ReadableStream<Uint8Array>({
      pull(c) { c.enqueue(new Uint8Array(1024 * 1024)); },
    });
    const actual = stub(() => new Response(huge, { status: 200 }));
    expect(await code(httpAssetSource("https://media.example", actual.f).load(KEY))).toBe("HERO_ASSET_FETCH_FAILED");
  });

  it("內容不是 WebP → NOT_WEBP", async () => {
    const { f } = stub(() => new Response(Buffer.from("<html>"), { status: 200 }));
    expect(await code(httpAssetSource("https://media.example", f).load(KEY))).toBe("HERO_ASSET_NOT_WEBP");
  });

  it("G2 F10：收到標頭後串流中斷 → FETCH_FAILED（不外漏原始錯誤）", async () => {
    const broken = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(webp.subarray(0, 10)); },
      pull(c) { c.error(new Error("socket hang up")); },
    });
    const { f } = stub(() => new Response(broken, { status: 200 }));
    expect(await code(httpAssetSource("https://media.example", f).load(KEY))).toBe("HERO_ASSET_FETCH_FAILED");
  });

  it("G2 F12：同時抓檔不超過上限", async () => {
    let active = 0, peak = 0;
    const f = (async () => {
      active++; peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 20));
      active--;
      return new Response(webp, { status: 200 });
    }) as unknown as typeof fetch;
    const src = httpAssetSource("https://media.example", f, 2);
    await Promise.all(Array.from({ length: 6 }, () => src.load(KEY)));
    expect(peak).toBe(2);
  });

  it("G2-R2 R2-05：非 200 或宣告過大時釋放回應主體", async () => {
    for (const [status, len] of [[404, "10"], [200, String(MAX_ASSET_BYTES + 1)]] as const) {
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>({ pull: (c) => c.enqueue(new Uint8Array(1)), cancel: () => { cancelled = true; } });
      const { f } = stub(() => new Response(body, { status, headers: { "content-length": len } }));
      expect(await code(httpAssetSource("https://m.example.com", f).load(KEY))).toBe("HERO_ASSET_FETCH_FAILED");
      expect(cancelled).toBe(true);
    }
  });

  it("G2-R2 R2-05：等候佇列有上限，滿了立即拒絕（不無限排隊）", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { f } = stub(() => new Response(new ReadableStream({ start: async (c) => { await gate; c.enqueue(new Uint8Array(webp)); c.close(); } }), { status: 200 }));
    const src = httpAssetSource("https://m.example.com", f, 1, 1, 5_000);
    const first = src.load(KEY);
    const second = src.load(KEY);
    expect(await code(src.load(KEY))).toBe("HERO_ASSET_FETCH_FAILED");
    release();
    expect(await code(first)).toBe("OK");
    expect(await code(second)).toBe("OK");
  });
});
