#!/usr/bin/env node
// K13 S0｜全站可見文字盤點（唯讀；#64 R05 改用 TypeScript AST，不再用 regex）。
// 用法（apps/frontend）：node scripts/i18n-inventory.mjs [--json] [--list]
// 依賴：專案既有 devDependency `typescript`（不新增依賴）。
//
// 分類（每筆＝原始碼中一個節點，附 file:line）：
//   jsxText   JSX 文字節點（含 CJK 或至少一個英文單字）
//   attr      可見／報讀屬性的字串常值：aria-label、aria-description、aria-placeholder、title、alt、placeholder、label
//   meta      metadata／generateMetadata 中 title、description 的字串
//   literal   其他含 CJK 的字串常值（多半是 props/陣列/錯誤訊息，需逐筆判斷是否顯示）
// 排除：K13 自身模組（lib/i18n、components/i18n、app/dev）、import/export 路徑、console.* 參數、
//       type-only import、型別位置的字串、className/style/href 等非文字屬性。
// 這是「候選清單」不是覆蓋率分母：需逐頁人工確認；新功能也會增加候選。
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { execSync } from "node:child_process";
import ts from "typescript";

const ROOT = process.cwd();
const DIRS = ["app", "components", "lib"];
const EXCLUDE = [/^lib\/i18n\//, /^components\/i18n\//, /^app\/dev\//];
const CJK = /[㐀-鿿豈-﫿　-〿＀-￯]/;
const WORD = /[A-Za-z]{2,}/;
const VISIBLE_ATTR = new Set(["aria-label", "aria-description", "aria-placeholder", "aria-roledescription", "aria-valuetext", "title", "alt", "placeholder", "label"]);
const SENSITIVE = /(送出|提交|失敗|錯誤|隱私|個資|條款|登入|登出|密碼|金鑰|金額|價格|NT\$|付款|刪除|驗證|授權|error|fail|password|privacy|login|price)/i;

const git = (c) => { try { return execSync(`git ${c}`, { encoding: "utf8" }).trim(); } catch { return "unknown"; } };
const head = git("rev-parse --short HEAD");
const mb = git("merge-base origin/main HEAD");
const base = mb === "unknown" ? "unknown" : mb.slice(0, 7);

const walk = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n); const s = statSync(p);
  if (s.isDirectory()) return n === "node_modules" || n.startsWith(".") ? [] : walk(p);
  return /\.(tsx|ts)$/.test(n) && !/\.d\.ts$/.test(n) ? [p] : [];
});

const scopeOf = (r) => r.startsWith("app/admin") || r.startsWith("components/admin") ? "admin"
  : r.startsWith("app/member") ? "member"
  : r.startsWith("app/api") || r.startsWith("lib/server") || r.endsWith("route.ts") ? "server"
  : r.startsWith("app/") ? "public" : "shared";

function scan(file) {
  const src = readFileSync(join(ROOT, file), "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const items = [];
  let dict = false;
  const line = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const add = (kind, n, text) => { const t = text.replace(/\s+/g, " ").trim(); if (t) items.push({ kind, line: line(n), text: t.slice(0, 60), sensitive: SENSITIVE.test(t) }); };

  const inType = (n) => { for (let p = n.parent; p; p = p.parent) { if (ts.isTypeNode(p) && !ts.isTypeQueryNode(p)) return true; if (ts.isStatement(p)) return false; } return false; };
  const inConsole = (n) => { for (let p = n.parent; p && !ts.isStatement(p); p = p.parent) if (ts.isCallExpression(p) && /^console\./.test(p.expression.getText(sf))) return true; return false; };
  const attrName = (n) => { for (let p = n.parent; p && !ts.isJsxElement(p); p = p.parent) if (ts.isJsxAttribute(p)) return p.name.getText(sf); return null; };
  const metaProp = (n) => {
    let prop = null;
    for (let p = n.parent; p; p = p.parent) {
      if (!prop && ts.isPropertyAssignment(p)) prop = p.name.getText(sf);
      if (ts.isVariableDeclaration(p) && p.name.getText(sf) === "metadata") return prop;
      if (ts.isFunctionDeclaration(p) && p.name?.getText(sf) === "generateMetadata") return prop;
    }
    return null;
  };

  const visit = (n) => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) {
      const spec = n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : "";
      const typeOnly = ts.isImportDeclaration(n) && n.importClause?.isTypeOnly;
      if (/messages\/[\w-]+\.json$/.test(spec) && !typeOnly) dict = true;
      return;
    }
    if (ts.isJsxText(n)) {
      const t = n.getText(sf);
      if (CJK.test(t) || WORD.test(t)) add("jsxText", n, t);
      return;
    }
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !inType(n) && !inConsole(n)) {
      const t = n.text;
      const a = attrName(n);
      if (a !== null) { if (VISIBLE_ATTR.has(a) && (CJK.test(t) || WORD.test(t))) add("attr", n, t); return; }
      const mp = metaProp(n);
      if (mp === "title" || mp === "description") { add("meta", n, t); return; }
      if (CJK.test(t)) add("literal", n, t);
      return;
    }
    if (ts.isTemplateExpression(n) && !inConsole(n)) {
      const t = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join("…");
      if (CJK.test(t)) add(attrName(n) ? "attr" : "literal", n, t);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { dict, items };
}

const rows = [];
for (const dir of DIRS) {
  let files = []; try { files = walk(join(ROOT, dir)); } catch { continue; }
  for (const abs of files) {
    const file = relative(ROOT, abs).split(sep).join("/");
    if (EXCLUDE.some((re) => re.test(file))) continue;
    const { dict, items } = scan(file);
    if (!dict && !items.length) continue;
    rows.push({ file, scope: scopeOf(file), dict, items });
  }
}
rows.sort((a, b) => a.scope.localeCompare(b.scope) || a.file.localeCompare(b.file));

const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? flat(v, `${p}${k}.`) : [`${p}${k}`]));
const zk = new Set(flat(JSON.parse(readFileSync(join(ROOT, "messages/zh.json"), "utf8"))));
const ek = new Set(flat(JSON.parse(readFileSync(join(ROOT, "messages/en.json"), "utf8"))));
const keyDiff = { zh: zk.size, en: ek.size, onlyZh: [...zk].filter((k) => !ek.has(k)), onlyEn: [...ek].filter((k) => !zk.has(k)) };

const count = (pred) => rows.reduce((a, r) => a + r.items.filter(pred).length, 0);
const kinds = ["jsxText", "attr", "meta", "literal"];
const totals = Object.fromEntries(kinds.map((k) => [k, count((i) => i.kind === k)]));
totals.sensitive = count((i) => i.sensitive);
const byScope = {};
for (const r of rows) byScope[r.scope] = (byScope[r.scope] ?? 0) + r.items.length;

if (process.argv.includes("--json")) { console.log(JSON.stringify({ base, head, totals, byScope, keyDiff, rows }, null, 2)); process.exit(0); }

const out = [];
out.push("# K13 S0 全站文字候選盤點（TypeScript AST；自動產生，需人工複核）", "");
out.push(`- 程式碼版本：base \`${base}\`／head \`${head}\`（已排除 K13 自身模組 lib/i18n、components/i18n、app/dev，故結果等同 base 的既有站點）`);
out.push(`- 檔案：有候選或匯入字典 ${rows.length} 個；以值匯入字典（非 type-only）${rows.filter((r) => r.dict).length} 個`);
out.push(`- 候選：JSX 文字 ${totals.jsxText}、可見屬性 ${totals.attr}、metadata ${totals.meta}、其他含中文字串 ${totals.literal}；其中敏感語意 ${totals.sensitive}`);
out.push(`- 依 scope：${Object.entries(byScope).map(([k, v]) => `${k} ${v}`).join("、")}`);
out.push(`- 字典 key：zh ${keyDiff.zh}、en ${keyDiff.en}；en 缺 ${keyDiff.onlyZh.length}、多出 ${keyDiff.onlyEn.length}`);
out.push("- **候選數不是覆蓋率分母**：literal 類多數需逐筆判斷是否實際顯示；新增功能也可能增加候選。", "");
out.push("| 檔案 | scope | 字典 | JSX 文字 | 屬性 | meta | 其他 | 敏感 |", "|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  const c = (k) => r.items.filter((i) => i.kind === k).length;
  out.push(`| \`${r.file}\` | ${r.scope} | ${r.dict ? "✓" : ""} | ${c("jsxText")} | ${c("attr")} | ${c("meta")} | ${c("literal")} | ${r.items.filter((i) => i.sensitive).length} |`);
}
if (process.argv.includes("--list")) {
  out.push("", "## 逐筆清單", "");
  for (const r of rows) {
    if (!r.items.length) continue;
    out.push(`### \`${r.file}\``, "");
    for (const i of r.items) out.push(`- L${i.line} ${i.kind}${i.sensitive ? " ⚠" : ""}：${i.text.replace(/\|/g, "\\|")}`);
    out.push("");
  }
}
console.log(out.join("\n"));
