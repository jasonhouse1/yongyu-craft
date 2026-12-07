#!/usr/bin/env node
// K13 S0｜全站可見文字盤點（唯讀；不改任何檔案，只輸出報告）。
// 用法（apps/frontend 下）：node scripts/i18n-inventory.mjs [--json]
// 判定法（啟發式，結果需人工複核）：
//  - dict：檔案匯入 messages/*.json
//  - literal：JSX 文字節點、字串常值中含 CJK 或「看起來是人讀句子」的拉丁文字
//  - attr：aria-label / title / alt / placeholder 的常值
//  - meta：export const metadata / generateMetadata 中的 title/description 常值
//  - sensitive：交易/法律/安全/錯誤語意（詢價送出、隱私、登入、金額、錯誤訊息）
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = process.cwd();
const DIRS = ["app", "components", "lib"];
const CJK = /[㐀-鿿豈-﫿　-〿＀-￯]/;
const SENSITIVE = /(送出|提交|失敗|錯誤|隱私|個資|條款|登入|登出|密碼|金鑰|金額|價格|NT\$|付款|刪除|驗證|授權|error|fail|password|privacy|login|price)/i;

const walk = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n); const s = statSync(p);
  if (s.isDirectory()) return n === "node_modules" || n.startsWith(".") ? [] : walk(p);
  return /\.(tsx|ts)$/.test(n) && !/\.d\.ts$/.test(n) ? [p] : [];
});

const scopeOf = (f) => {
  const r = f.split(sep).join("/");
  if (r.startsWith("app/admin")) return "admin";
  if (r.startsWith("app/member")) return "member";
  if (r.startsWith("app/api") || r.startsWith("lib/server")) return "server";
  if (r.startsWith("app/")) return "public";
  if (r.startsWith("components/admin")) return "admin";
  return "shared";
};
const routeOf = (f) => {
  const r = f.split(sep).join("/");
  if (!r.startsWith("app/")) return "(component/lib)";
  return "/" + r.replace(/^app\//, "").replace(/\/?(page|layout|not-found|error|loading)\.tsx?$/, "").replace(/\/_components.*$/, " (component)").replace(/\/route\.ts$/, " (api)");
};

const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const rows = [];
for (const dir of DIRS) {
  let files = []; try { files = walk(join(ROOT, dir)); } catch { continue; }
  for (const abs of files) {
    const f = relative(ROOT, abs);
    const src = strip(readFileSync(abs, "utf8"));
    const dict = /from\s+["'][^"']*messages\/[\w-]+\.json["']/.test(src);
    const lines = src.split("\n");
    const literal = [], attr = [], meta = [], sensitive = [];
    const isMeta = /export\s+(const\s+metadata|async\s+function\s+generateMetadata)/.test(src);
    lines.forEach((ln, i) => {
      const at = `${i + 1}`;
      for (const m of ln.matchAll(/(aria-label|title|alt|placeholder)\s*=\s*["'{`]+([^"'`}]*[A-Za-z㐀-鿿][^"'`}]*)["'`}]/g)) {
        if (/^[a-z][\w.]*$/.test(m[2]) && !CJK.test(m[2])) continue; // 變數名
        attr.push(`${at}:${m[1]}=${m[2].trim().slice(0, 30)}`);
      }
      // JSX 文字節點：>文字<
      for (const m of ln.matchAll(/>([^<>{}]*[㐀-鿿A-Za-z][^<>{}]*)</g)) {
        const t = m[1].trim(); if (!t || /^[\w.-]+$/.test(t) && !CJK.test(t)) continue;
        if (CJK.test(t) || /\s/.test(t)) literal.push(`${at}:${t.slice(0, 40)}`);
      }
      // 字串常值含 CJK
      for (const m of ln.matchAll(/(["'`])((?:(?!\1).)*[㐀-鿿](?:(?!\1).)*)\1/g)) {
        const t = m[2].trim(); if (!t) continue;
        if (isMeta && /(title|description)\s*:/.test(ln)) meta.push(`${at}:${t.slice(0, 40)}`);
        else literal.push(`${at}:${t.slice(0, 40)}`);
      }
    });
    const all = [...literal, ...attr, ...meta];
    all.forEach((s) => { if (SENSITIVE.test(s)) sensitive.push(s); });
    if (!dict && !all.length) continue;
    rows.push({ file: f.split(sep).join("/"), scope: scopeOf(f), route: routeOf(f), dict,
      literal: [...new Set(literal)], attr: [...new Set(attr)], meta: [...new Set(meta)], sensitive: [...new Set(sensitive)] });
  }
}

const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? flat(v, `${p}${k}.`) : [`${p}${k}`]));
const zh = JSON.parse(readFileSync(join(ROOT, "messages/zh.json"), "utf8"));
const en = JSON.parse(readFileSync(join(ROOT, "messages/en.json"), "utf8"));
const zk = new Set(flat(zh)), ek = new Set(flat(en));
const keyDiff = { zh: zk.size, en: ek.size, onlyZh: [...zk].filter((k) => !ek.has(k)), onlyEn: [...ek].filter((k) => !zk.has(k)) };

const totals = rows.reduce((a, r) => { a.files++; a.dictFiles += r.dict ? 1 : 0; a.literal += r.literal.length; a.attr += r.attr.length; a.meta += r.meta.length; a.sensitive += r.sensitive.length; a.byScope[r.scope] = (a.byScope[r.scope] || 0) + r.literal.length + r.attr.length + r.meta.length; return a; },
  { files: 0, dictFiles: 0, literal: 0, attr: 0, meta: 0, sensitive: 0, byScope: {} });

if (process.argv.includes("--json")) { console.log(JSON.stringify({ totals, keyDiff, rows }, null, 2)); process.exit(0); }

const out = [];
out.push(`# K13 S0 全站文字盤點（自動產生，啟發式，需人工複核）`, "");
out.push(`- 掃描範圍：${DIRS.join("、")}（.ts/.tsx）；有文字或字典的檔案 ${totals.files} 個，其中匯入字典 ${totals.dictFiles} 個`);
out.push(`- 硬編碼候選：文字 ${totals.literal}、屬性 ${totals.attr}、metadata ${totals.meta}；其中敏感語意 ${totals.sensitive}`);
out.push(`- 依 scope：${Object.entries(totals.byScope).map(([k, v]) => `${k} ${v}`).join("、")}`);
out.push(`- 字典 key：zh ${keyDiff.zh}、en ${keyDiff.en}；en 缺 ${keyDiff.onlyZh.length}：${keyDiff.onlyZh.join("、")}；en 多出 ${keyDiff.onlyEn.length}`, "");
out.push(`| 檔案 | scope | route | 字典 | 文字 | 屬性 | meta | 敏感 |`, `|---|---|---|---|---|---|---|---|`);
for (const r of rows.sort((a, b) => a.scope.localeCompare(b.scope) || a.file.localeCompare(b.file)))
  out.push(`| \`${r.file}\` | ${r.scope} | ${r.route} | ${r.dict ? "✓" : ""} | ${r.literal.length} | ${r.attr.length} | ${r.meta.length} | ${r.sensitive.length} |`);
out.push("", "## 敏感語意候選（交易／法律／安全／錯誤；缺譯時必須阻擋發布）", "");
for (const r of rows.filter((r) => r.sensitive.length)) out.push(`- \`${r.file}\`：${r.sensitive.slice(0, 8).join("；")}${r.sensitive.length > 8 ? ` …（共 ${r.sensitive.length}）` : ""}`);
console.log(out.join("\n"));
