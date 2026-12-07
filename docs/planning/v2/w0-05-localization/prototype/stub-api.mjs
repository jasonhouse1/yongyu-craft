// W0-05 語言入口原型專用：本機 stub API（不連正式後端/DB）。
// 用法：node docs/planning/v2/w0-05-localization/prototype/stub-api.mjs [port=3907]
// 作品資料為「原型用樣例」；圖片引用倉庫內既有 public 素材（lumiere-ring 為實拍/渲染素材，其餘為前端既有「概念暫用圖」，非實品）。
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const PORT = Number(process.argv[2] || 3907);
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

const json = (res, code, body) => {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "content-type, x-admin-key", "Access-Control-Allow-Methods": "GET, OPTIONS" });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;
  if (req.method === "OPTIONS") return json(res, 204, {});
  if (p === "/proto/language-entry.proto.js") { // 只供本機注入原型；同目錄檔案
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
    return res.end(readFileSync(new URL("./language-entry.proto.js", import.meta.url)));
  }
  if (req.method !== "GET") return json(res, 405, { error: "prototype stub is read-only" });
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
}).listen(PORT, () => console.log(`prototype stub API on :${PORT}`));
