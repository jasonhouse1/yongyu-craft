#!/usr/bin/env node
/**
 * X03 production smoke（#63／#64，PO 2026-12-07 限定授權）。
 * 在 CI frontend-build 的既有 Build 之後執行：用同 job 已建置的 .next，loopback 啟動 `next start`，
 * 以真 HTTP 驗證 production 行為，並掃描所有可公開取用的工件是否帶出未核准內容。
 *
 * - 不重 build、不新增依賴、不連正式 API／DB、不需 secrets。
 * - readiness 逾時、單一請求逾時、任何檢查失敗 → 非零結束；結束前一定關掉 server。
 * - 空掃描（掃到 0 個檔／0 個標記）視為失敗，不可 PASS。
 * - 檔名刻意不是 *.test.ts，避免被 tests/i18n 的 Node 測試 glob 誤跑。
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const HOST = "127.0.0.1";
const PORT = Number(process.env.SMOKE_PORT ?? 3913);
const BASE = `http://${HOST}:${PORT}`;
const READY_TIMEOUT_MS = 90_000;
const REQUEST_TIMEOUT_MS = 20_000;

const results = []; // { id, status: "PASS"|"FAIL", detail }
const check = (id, ok, detail = "") => { results.push({ id, status: ok ? "PASS" : "FAIL", detail }); };

// ---------- 標記 ----------
/** fixture 獨有字串（只存在於 app/dev/k13-entry，正式頁面不會有） */
const FIXTURE_MARKERS = ["K13 S2 語言入口 fixture", "k13-fixture-links", "fixture: pack 503", "Nghệ nhân chế tác"];

/** 品牌共用詞：各語系相同的品牌名，不算未核准內容（避免誤報；CI 47848332642 曾在 inquiry chunk 誤報） */
const BRAND_SHARED = ["Yongyu Craft"];

/** 未核准 en 獨有字串：en.json 有、zh.json 沒有、且不出現在任何頁面原始碼（排除共用詞／品牌詞） */
function enOnlyMarkers() {
  const zh = JSON.parse(readFileSync(join(ROOT, "messages/zh.json"), "utf8"));
  const en = JSON.parse(readFileSync(join(ROOT, "messages/en.json"), "utf8"));
  const vals = (o) => Object.values(o).flatMap((v) => (v && typeof v === "object" ? vals(v) : [v]));
  const zhVals = new Set(vals(zh));
  const sources = ["app", "components", "lib"].flatMap((d) => walk(join(ROOT, d))).filter((f) => /\.(tsx?|mjs|js)$/.test(f))
    .map((f) => readFileSync(f, "utf8")).join("\n");
  return vals(en).filter((v) => typeof v === "string" && v.length >= 12 && v.includes(" ") && !zhVals.has(v) && !sources.includes(v) && !BRAND_SHARED.includes(v));
}

/** 其他語系的 endonym（zh-only 公開時不得出現在正式頁） */
function otherEndonyms() {
  const src = readFileSync(join(ROOT, "lib/i18n/registry.ts"), "utf8");
  // 登錄格式：L("zh-TW", "繁體中文", "ltr", …)
  const all = [...src.matchAll(/\bL\(\s*"([^"]+)",\s*"([^"]+)"/g)].map((m) => m[2]);
  return { all, others: all.filter((e) => e !== "繁體中文") };
}

// ---------- 工具 ----------
function walk(d) {
  if (!existsSync(d)) return [];
  return readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? (n === "node_modules" ? [] : walk(p)) : [p];
  });
}
/** 同時找原字與 \uXXXX 跳脫形式（壓縮後的 JS／RSC 可能跳脫非 ASCII） */
const esc = (s, upper) => s.replace(/[^\x00-\x7f]/g, (c) => { const h = c.charCodeAt(0).toString(16).padStart(4, "0"); return `\\u${upper ? h.toUpperCase() : h}`; });
const variants = (s) => [...new Set([s, esc(s, false), esc(s, true)])];
const contains = (text, marker) => variants(marker).some((v) => text.includes(v));
const found = (text, markers) => markers.filter((m) => contains(text, m));

async function get(path) {
  const res = await fetch(BASE + path, { redirect: "manual", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  return { status: res.status, body: await res.text(), type: res.headers.get("content-type") ?? "" };
}

// ---------- server ----------
let server = null;
function startServer() {
  const nextBin = join(ROOT, "node_modules/next/dist/bin/next");
  server = spawn(process.execPath, [nextBin, "start", "-p", String(PORT), "-H", HOST], {
    cwd: ROOT, env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" }, stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (b) => process.stdout.write(`[next] ${b}`));
  server.stderr.on("data", (b) => process.stderr.write(`[next] ${b}`));
  server.on("exit", (code, sig) => { if (server) console.log(`[smoke] next start 結束 code=${code} signal=${sig}`); });
}
async function stopServer() {
  if (!server || server.exitCode !== null) return;
  const s = server;
  const exited = new Promise((r) => s.once("exit", r));
  s.kill("SIGTERM");
  const t = setTimeout(() => s.kill("SIGKILL"), 5000);
  await exited;
  clearTimeout(t);
  server = null;
  console.log("[smoke] server 已關閉");
}
async function waitReady() {
  const t0 = Date.now();
  while (Date.now() - t0 < READY_TIMEOUT_MS) {
    if (server?.exitCode !== null && server?.exitCode !== undefined) throw new Error(`next start 提前結束（code ${server.exitCode}）`);
    try { const r = await fetch(`${BASE}/about`, { signal: AbortSignal.timeout(5000) }); if (r.status < 500) return Date.now() - t0; } catch { /* 尚未就緒 */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`readiness 逾時（${READY_TIMEOUT_MS}ms）`);
}

// ---------- 檢查 ----------
async function run() {
  if (!existsSync(join(ROOT, ".next/BUILD_ID"))) throw new Error("找不到 .next/BUILD_ID：須在同 job 的 Build 之後執行");
  // 掃描器自我檢查（正控制）：跳脫形式也要抓得到
  const [, lower, upper] = variants("Nghệ nhân chế tác");
  check("scanner-self-test", !!lower && !!upper && contains(`x="${lower}"`, "Nghệ nhân chế tác") && contains(`x="${upper}"`, "Nghệ nhân chế tác")
    && contains("abc K13 S2 語言入口 fixture xyz", FIXTURE_MARKERS[0]) && !contains("clean text", FIXTURE_MARKERS[0]), "原字與跳脫形式皆可偵測、乾淨文字不誤報");

  const EN = enOnlyMarkers();
  const { all: endonyms, others: OTHER_ENDONYMS } = otherEndonyms();
  check("markers-nonempty", EN.length >= 10 && OTHER_ENDONYMS.length === 10 && endonyms.includes("繁體中文"),
    `en 獨有字串 ${EN.length} 個、他語 endonym ${OTHER_ENDONYMS.length} 個`);
  // 正控制：en 標記確實存在於伺服器端（loader 匯入 en.json，server bundle 應含）——證明標記有效、只是不得出現在公開工件
  const serverText = walk(join(ROOT, ".next/server")).filter((f) => /\.(js|json|html|rsc)$/.test(f)).map((f) => readFileSync(f, "utf8")).join("\n");
  check("control-en-in-server-only", found(serverText, EN).length > 0, `server bundle 命中 en 標記 ${found(serverText, EN).length} 個（應 >0，證明標記可被找到）`);

  startServer();
  const readyMs = await waitReady();
  console.log(`[smoke] ready in ${readyMs}ms`);

  // A. fixture 路由
  for (const p of ["/dev/k13-entry", "/dev/k13-entry?mode=slow&locales=1&variant=operate", "/dev/k13-entry?locales=2&mode=fail"]) {
    const r = await get(p);
    const leak = found(r.body, FIXTURE_MARKERS);
    check(`fixture-404 ${p}`, r.status === 404 && leak.length === 0, `HTTP ${r.status}；body fixture 標記 ${leak.length}`);
  }

  // B. 正式頁
  const pages = {
    "/about": ["關於永裕工藝", "創立年份", 'lang="en"', "CRAFTSMANSHIP · SINCE TAIWAN", 'href="/works"', 'href="/contact"'],
    "/contact": ["聯絡我們", "拜訪我們的工坊", 'href="mailto:yongyucraft@gmail.com"', 'href="https://wa.me/886912345678"', "@yongyucraft", 'href="/inquiry"'],
  };
  const htmls = {};
  for (const [p, expect] of Object.entries(pages)) {
    const r = await get(p);
    htmls[p] = r.body;
    const missing = expect.filter((s) => !r.body.includes(s));
    check(`page-200 ${p}`, r.status === 200 && /text\/html/.test(r.type) && missing.length === 0, `HTTP ${r.status}；缺 ${JSON.stringify(missing)}`);
    const other = found(r.body, OTHER_ENDONYMS);
    check(`zh-only ${p}`, other.length === 0 && r.body.includes("繁體中文"), `他語 endonym ${JSON.stringify(other)}；正控制「繁體中文」在 RSC payload：${r.body.includes("繁體中文")}`);
    const en = found(r.body, EN), fx = found(r.body, FIXTURE_MARKERS);
    check(`html-rsc-clean ${p}`, en.length === 0 && fx.length === 0, `en 獨有 ${JSON.stringify(en)}；fixture ${JSON.stringify(fx)}`);
    // RSC（client 導覽用的 flight 資料）
    const rsc = await fetch(BASE + p, { headers: { RSC: "1" }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const rscBody = await rsc.text();
    check(`rsc-clean ${p}`, rsc.status === 200 && rscBody.length > 0 && found(rscBody, EN).length === 0 && found(rscBody, FIXTURE_MARKERS).length === 0 && found(rscBody, OTHER_ENDONYMS).length === 0,
      `HTTP ${rsc.status}、${rscBody.length} bytes`);
  }

  // C. 兩頁實際引用的 client chunks（經 HTTP 取得）
  const srcs = [...new Set(Object.values(htmls).flatMap((h) => [...h.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+\.(?:js|css))"/g)].map((m) => m[1])))];
  let chunkText = "";
  let chunkFail = 0;
  for (const s of srcs) { const r = await get(s); if (r.status !== 200) chunkFail++; chunkText += `\n${r.body}`; }
  const ctrl = contains(chunkText, "多語系路由尚未實作");
  check("referenced-chunks", srcs.length > 0 && chunkFail === 0 && ctrl && found(chunkText, EN).length === 0 && found(chunkText, FIXTURE_MARKERS).length === 0,
    `${srcs.length} 個檔（失敗 ${chunkFail}）；正控制 PageNav 字串在 chunk：${ctrl}；en ${found(chunkText, EN).length}；fixture ${found(chunkText, FIXTURE_MARKERS).length}`);

  // D. 所有可公開取用的靜態工件（.next/static 全部、public/ 全部）
  const pub = [...walk(join(ROOT, ".next/static")), ...walk(join(ROOT, "public"))].filter((f) => /\.(js|css|json|html|txt|map|svg)$/.test(f));
  const leaks = [];
  for (const f of pub) {
    const t = readFileSync(f, "utf8");
    const hit = [...found(t, EN), ...found(t, FIXTURE_MARKERS)];
    if (hit.length) leaks.push(`${relative(ROOT, f).split(sep).join("/")}: ${JSON.stringify(hit.slice(0, 3))}`);
  }
  check("public-artifacts", pub.length > 20 && leaks.length === 0, `掃 ${pub.length} 個檔；命中 ${leaks.length}${leaks.length ? "：" + leaks.slice(0, 5).join(" | ") : ""}`);

  // E. 語言包路徑不可公開取用
  for (const p of ["/messages/en.json", "/messages/zh.json", "/en.json", "/_next/static/messages/en.json"]) {
    const r = await get(p);
    check(`pack-path-not-public ${p}`, r.status === 404 && found(r.body, EN).length === 0, `HTTP ${r.status}`);
  }
}

let fatal = null;
try { await run(); } catch (e) { fatal = e; }
finally { await stopServer(); }

console.log("\n===== X03 production smoke =====");
for (const r of results) console.log(`${r.status}  ${r.id}  — ${r.detail}`);
if (fatal) console.log(`FAIL  fatal — ${fatal.message}`);
const failed = results.filter((r) => r.status === "FAIL").length + (fatal ? 1 : 0);
console.log(`\n總計 ${results.length} 項：PASS ${results.length - results.filter((r) => r.status === "FAIL").length}／FAIL ${failed}`);
if (failed || results.length === 0) process.exit(1);
