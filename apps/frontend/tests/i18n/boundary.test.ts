// K13 信任邊界測試（#64 R2-01／R2-03）：不靠註解，用 TypeScript AST 與子行程實測。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep, dirname, resolve as resolvePath } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
/** 應用程式碼（lib/i18n 以外）可以匯入的 K13 模組 */
const ALLOWED = new Set(["lib/i18n/server/loader", "lib/i18n/message", "lib/i18n/format", "lib/i18n/registry"]);
/** client component 可以匯入的 K13 模組（loader 是 server-only，不在內） */
const CLIENT_ALLOWED = new Set(["lib/i18n/message", "lib/i18n/format", "lib/i18n/registry"]);

const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  if (statSync(p).isDirectory()) return n === "node_modules" || n.startsWith(".") ? [] : walk(p);
  return /\.(tsx?|mjs)$/.test(n) && !n.endsWith(".d.ts") ? [p] : [];
});

function i18nImports(file: string): { target: string; line: number }[] {
  const src = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: { target: string; line: number }[] = [];
  const consider = (spec: string, node: ts.Node) => {
    let abs: string | null = null;
    if (spec.startsWith("@/")) abs = join(ROOT, spec.slice(2));
    else if (spec.startsWith(".")) abs = resolvePath(dirname(file), spec);
    if (!abs) return;
    const rel = relative(ROOT, abs).split(sep).join("/").replace(/\.(tsx?|mjs)$/, "").replace(/\/index$/, "");
    if (rel.startsWith("lib/i18n")) out.push({ target: rel, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 });
  };
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      const typeOnly = ts.isImportDeclaration(n) ? !!n.importClause?.isTypeOnly : n.isTypeOnly;
      if (!typeOnly) consider(n.moduleSpecifier.text, n);
    } else if (ts.isCallExpression(n) && n.arguments.length && ts.isStringLiteral(n.arguments[0])
      && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require"))) {
      consider(n.arguments[0].text, n);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const isClient = (file: string) => /^\s*(["'])use client\1/.test(readFileSync(file, "utf8").replace(/^(\s*\/\/.*\n|\s*\/\*[\s\S]*?\*\/)*/, ""));

test("R2-01 import 邊界：lib/i18n 以外只能匯入 loader／message／format／registry（authority、manifest、access、translator、packs、pages 皆禁止）", () => {
  const files = ["app", "components", "lib", "middleware.ts"].flatMap((d) => {
    const p = join(ROOT, d);
    try { return statSync(p).isDirectory() ? walk(p) : [p]; } catch { return []; }
  }).filter((f) => !relative(ROOT, f).split(sep).join("/").startsWith("lib/i18n/"));
  assert.ok(files.length > 20, "掃描範圍過小，邊界測試失效");
  const violations: string[] = [];
  for (const f of files) {
    const client = isClient(f);
    for (const { target, line } of i18nImports(f)) {
      const rel = relative(ROOT, f).split(sep).join("/");
      if (!ALLOWED.has(target)) violations.push(`${rel}:${line} 匯入 ${target}`);
      else if (client && !CLIENT_ALLOWED.has(target)) violations.push(`${rel}:${line} client component 匯入 ${target}`);
    }
  }
  assert.deepEqual(violations, []);
});

test("R2-01 import 邊界偵測器本身有效（自我檢查）：能抓到禁止的匯入", () => {
  const probe = join(ROOT, "lib/i18n/server/loader.ts");
  const found = i18nImports(probe).map((i) => i.target);
  assert.ok(found.includes("lib/i18n/authority") && found.includes("lib/i18n/packs"), JSON.stringify(found));
});

test("R2-03 server-only：loader 第一個 import 就是 server-only", () => {
  const src = readFileSync(join(ROOT, "lib/i18n/server/loader.ts"), "utf8");
  const sf = ts.createSourceFile("loader.ts", src, ts.ScriptTarget.Latest, true);
  const firstImport = sf.statements.find(ts.isImportDeclaration);
  assert.ok(firstImport && ts.isStringLiteral(firstImport.moduleSpecifier) && firstImport.moduleSpecifier.text === "server-only");
  assert.equal(firstImport.importClause, undefined);
});

test("R2-03 server-only：不帶 react-server 條件（等同 client bundle）匯入 loader 必須失敗", (t) => {
  let tsx: string | null = null, serverOnly: string | null = null;
  try { tsx = import.meta.resolve("tsx"); } catch { /* 無 */ }
  try { serverOnly = import.meta.resolve("server-only"); } catch { /* 無 */ }
  if (!tsx || !serverOnly) {
    if (process.env.CI) assert.fail("CI 必須有 tsx 與 server-only 才能驗 server-only 界線");
    t.diagnostic("NOT_RUN（本機共用 node_modules 無 tsx/server-only）；CI 執行");
    return;
  }
  const r = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", "await import('./lib/i18n/server/loader.ts')"], { cwd: ROOT, encoding: "utf8" });
  assert.notEqual(r.status, 0, "未帶 react-server 條件卻能載入 loader");
  assert.match(r.stderr, /server|Client Component/i);
  const ok = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--input-type=module", "-e", "const m = await import('./lib/i18n/server/loader.ts'); const o = await m.getPublicLocaleOptions(); if (o.length !== 1) process.exit(3)"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
});
