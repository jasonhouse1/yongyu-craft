// W0-05 語言入口原型專用：本機 stub API（不連正式後端/DB）。
// 用法：node docs/planning/v2/w0-05-localization/prototype/stub-api.mjs [port=3907]
// 作品資料為「原型用樣例」；圖片引用倉庫內既有 public 素材（lumiere-ring 為實拍/渲染素材，其餘為前端既有「概念暫用圖」，非實品）。
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const PORT = Number(process.argv[2] || 3907);
const HOST = "127.0.0.1"; // V06：只綁 loopback，不對區網開放
// V06：CORS 只允許本機預覽前端（預設 :3911）；其他來源不回 Allow-Origin
const ALLOWED = new Set((process.env.PROTO_ORIGINS || "http://localhost:3911,http://127.0.0.1:3911").split(","));
const PROTO_FILES = new Set(["language-entry.proto.js", "checks.proto.js"]);
const now = "2026-12-07T00:00:00.000Z";
const base = { descriptionZh: "", materials: ["18K 金"], techniques: ["手工鍛造", "鑲嵌"], priceType: "inquiry", currency: "TWD",
  isAvailable: true, isCustomizable: true, images: [], createdAt: now, updatedAt: now, status: "published" };
const works = [
  { ...base, id: "w-lumiere", slug: "lumiere", titleZh: "光韻戒指", titleEn: "Lumière Ring", categoryId: "ring", isFeatured: true,
    descriptionZh: "以一顆主石承接光線的戒指，戒臂手工鍛造收細，讓光停在指間。", coverImage: "/images/works/lumiere-ring/main.png",
    images: [
      { id: "i1", url: "/images/works/lumiere-ring/angle-front.png", altZh: "正面", sortOrder: 1 },
      { id: "i2", url: "/images/works/lumiere-ring/angle-side.png", altZh: "側面", sortOrder: 2 },
      { id: "i3", url: "/images/works/lumiere-ring/detail-1.png", altZh: "細節", sortOrder: 3 },
    ] },
  { ...base, id: "w-liuguang", slug: "liuguang", titleZh: "流光戒指", categoryId: "ring", isFeatured: true, coverImage: "", descriptionZh: "（原型樣例）" },
  { ...base, id: "w-xinggui", slug: "xinggui", titleZh: "星軌項鍊", categoryId: "necklace", isFeatured: true, coverImage: "", descriptionZh: "（原型樣例）" },
  { ...base, id: "w-shanlan", slug: "shanlan", titleZh: "山嵐手環", categoryId: "bangle", isFeatured: false, coverImage: "", descriptionZh: "（原型樣例）" },
  { ...base, id: "w-shuidi", slug: "shuidi", titleZh: "水滴耳環", categoryId: "earring", isFeatured: false, coverImage: "", descriptionZh: "（原型樣例）" },
];

const cors = (res) => (res.origin && ALLOWED.has(res.origin)
  ? { "Access-Control-Allow-Origin": res.origin, "Vary": "Origin", "Access-Control-Allow-Headers": "content-type, x-admin-key", "Access-Control-Allow-Methods": "GET, OPTIONS" }
  : { "Vary": "Origin" });
const json = (res, code, body) => {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(res) });
  res.end(JSON.stringify(body));
};
const PACK_LOCALES = new Set(["zh-TW","zh-CN","zh-HK","ja-JP","ko-KR","vi-VN","ms-MY","en","fr","de","ar"]);

createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;
  res.origin = req.headers.origin || null; // 每個回應各自記錄，避免延遲回應拿到別人的 Origin
  if (req.method === "OPTIONS") return json(res, 204, {});
  if (req.method !== "GET") return json(res, 405, { error: "prototype stub is read-only" }); // X01：GET 限制提前到所有路由之前
  const f = p.match(/^\/proto\/([\w.-]+\.js)$/);
  if (f && PROTO_FILES.has(f[1])) { // 只供本機注入原型；白名單內的同目錄檔案
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store", ...cors(res) });
    return res.end(readFileSync(new URL(`./${f[1]}`, import.meta.url)));
  }
  const pk = p.match(/^\/proto\/pack\/([\w-]+)$/);
  if (pk) { // V04：語言包 manifest mock；mode=ok|slow|fail
    const mode = url.searchParams.get("mode") || "ok";
    const send = () => {
      if (mode === "fail") return json(res, 503, { error: "pack unavailable (mock)" });
      if (!PACK_LOCALES.has(pk[1])) return json(res, 404, { error: "unpublished locale" });
      return json(res, 200, { locale: pk[1], scope: "public", version: 3, hash: `sha256-mock-${pk[1]}`, status: "published" });
    };
    return setTimeout(send, mode === "slow" ? 1800 : 120);
  }
  const list = (items) => ({ items, total: items.length, page: 1, limit: Number(url.searchParams.get("limit") || 20) });
  if (p === "/api/works") {
    const cat = url.searchParams.get("categoryId");
    return json(res, 200, list(works.filter(w => !cat || w.categoryId === cat)));
  }
  if (p === "/api/works/featured") return json(res, 200, { items: works.filter(w => w.isFeatured) });
  const m = p.match(/^\/api\/works\/([^/]+)$/);
  if (m) { const w = works.find(x => x.id === m[1]); return w ? json(res, 200, w) : json(res, 404, { error: "not found" }); }
  if (p.startsWith("/api/admin/")) {
    if (!req.headers["x-admin-key"]) return json(res, 401, { error: "missing key" });
    if (p === "/api/admin/works") return json(res, 200, list(works));
    if (p === "/api/admin/inquiries") return json(res, 200, list([]));
    if (p === "/api/admin/campaigns") return json(res, 200, []);
  }
  if (p.startsWith("/api/campaigns")) return json(res, 200, { items: [] });
  return json(res, 404, { error: "not in prototype stub" });
}).listen(PORT, HOST, () => console.log(`prototype stub API on http://${HOST}:${PORT} (CORS: ${[...ALLOWED].join(" ")})`));
