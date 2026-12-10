// C 段合成戒指素材（不用真商品照）。node synthetic-rings.mjs <輸出目錄>
// 每張附「真值」：外框、戒圈圓心、主石點（相對座標），供視覺驗收比對。
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const out = process.argv[2];
if (!out) { console.error("用法：node synthetic-rings.mjs <輸出目錄>"); process.exit(1); }
mkdirSync(out, { recursive: true });

// W×H 畫布；戒圈圓心 (cx,cy)、外半徑 R、內半徑 r、垂直壓縮 k（透視橢圓）、主石半徑 s
const RINGS = [
  { name: "ring-solitaire", W: 1600, H: 1600, cx: 800, cy: 900, R: 420, r: 340, k: 1.0, s: 90, alpha: true },
  { name: "ring-wide-band", W: 2000, H: 1400, cx: 1050, cy: 760, R: 480, r: 360, k: 0.92, s: 0, alpha: true },
  { name: "ring-offcenter", W: 1800, H: 1500, cx: 700, cy: 820, R: 380, r: 320, k: 1.0, s: 70, alpha: false },
];

const truth = {};
for (const g of RINGS) {
  const ry = g.R * g.k, iry = g.r * g.k;
  const stoneY = g.cy - ry - g.s * 0.55;
  const top = g.s ? stoneY - g.s : g.cy - ry;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${g.W}" height="${g.H}">
    <defs><linearGradient id="au" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4dca0"/><stop offset=".5" stop-color="#b8893c"/><stop offset="1" stop-color="#f1d38d"/></linearGradient>
    <radialGradient id="st"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#cfe6ff"/><stop offset="1" stop-color="#7fa3c8"/></radialGradient></defs>
    ${g.alpha ? "" : `<rect width="100%" height="100%" fill="#101010"/>`}
    <path fill="url(#au)" fill-rule="evenodd" d="M ${g.cx - g.R} ${g.cy} a ${g.R} ${ry} 0 1 0 ${2 * g.R} 0 a ${g.R} ${ry} 0 1 0 ${-2 * g.R} 0 Z M ${g.cx - g.r} ${g.cy} a ${g.r} ${iry} 0 1 0 ${2 * g.r} 0 a ${g.r} ${iry} 0 1 0 ${-2 * g.r} 0 Z"/>
    ${g.s ? `<circle cx="${g.cx}" cy="${stoneY}" r="${g.s}" fill="url(#st)"/>` : ""}
  </svg>`;
  const buf = await sharp(Buffer.from(svg)).webp({ quality: 92, alphaQuality: 100, lossless: false }).toBuffer();
  writeFileSync(path.join(out, `${g.name}.webp`), buf);
  truth[g.name] = {
    width: g.W, height: g.H,
    bbox: { left: (g.cx - g.R) / g.W, top: top / g.H, right: (g.cx + g.R) / g.W, bottom: (g.cy + ry) / g.H },
    center: { x: g.cx / g.W, y: g.cy / g.H },
    stone: g.s ? { x: g.cx / g.W, y: stoneY / g.H } : null,
    hasAlpha: g.alpha,
  };
}
writeFileSync(path.join(out, "truth.json"), JSON.stringify(truth, null, 2));
console.log(`已產生 ${RINGS.length} 張合成戒指 → ${out}`);
