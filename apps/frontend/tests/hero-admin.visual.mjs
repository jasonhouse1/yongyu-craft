// WO-HERO-SLOT-01 · R5-B／R6：首屏主視覺後台（/admin/hero）可重跑的瀏覽器回歸＋視覺量測。
//
// 只用合成素材與本機隔離啟動器（不連正式 DB、不用真商品照、不用真金鑰）。步驟：
//   1) 產生合成戒型：  node apps/backend/src/modules/site-media/testing/synthetic-rings.mjs <OUT>
//   2) 啟動隔離後端：  cd apps/backend && env -u DATABASE_URL npx tsx src/modules/site-media/testing/dev-server.ts
//   3) 啟動前端：      cd apps/frontend && NEXT_PUBLIC_API_URL=http://127.0.0.1:3100 npx next dev -p 3001
//   4) 執行本檔：      cd apps/frontend && node tests/hero-admin.visual.mjs <OUT>
// 每次執行前須重啟隔離後端（記憶體狀態；同一素材二次上傳會 409）。
// 環境變數：HERO_WEB_URL（預設 http://127.0.0.1:3001）、HERO_API_URL（預設 http://127.0.0.1:3100）、
//           HERO_PW_CHANNEL（例如 chrome；未設定用 Playwright 內建 Chromium）。
// 輸出：<OUT>/results.json 與截圖；任何檢查失敗 exit 1。
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const OUT = process.argv[2];
if (!OUT) {
  console.error("用法：node tests/hero-admin.visual.mjs <合成素材與輸出目錄>");
  process.exit(2);
}
const WEB = process.env.HERO_WEB_URL ?? "http://127.0.0.1:3001";
const API = `${process.env.HERO_API_URL ?? "http://127.0.0.1:3100"}/api/admin/site-media`;
const DEV_KEY = "hero-dev-local-only"; // 隔離啟動器內建的本機測試金鑰，非正式憑證
const truth = JSON.parse(fs.readFileSync(path.join(OUT, "truth.json"), "utf8"));

const checks = [];
const check = (id, pass, detail = "") => {
  checks.push({ id, pass: !!pass, detail });
  console.error(`${pass ? "PASS" : "FAIL"} ${id}${detail ? ` — ${detail}` : ""}`);
};
const text = async (loc) => ((await loc.count()) ? (await loc.first().innerText()).replace(/\s+/g, " ").trim() : "");

const browser = await chromium.launch({ headless: true, ...(process.env.HERO_PW_CHANNEL ? { channel: process.env.HERO_PW_CHANNEL } : {}) });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await ctx.addCookies([{ name: "admin_key", value: DEV_KEY, url: WEB }]);
  const page = await ctx.newPage();
  const httpErrors = [];
  page.on("response", (r) => r.status() >= 400 && httpErrors.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`));
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
  const notice = () => text(page.locator(".yh-notice"));
  /** 執行動作並等「新的」提示（與動作前不同且符合 re），避免讀到上一則同類提示。 */
  async function act(fn, re) {
    const prev = await notice();
    await fn();
    await page.waitForFunction(
      ({ src, prev }) => {
        const t = (document.querySelector(".yh-notice")?.textContent ?? "").replace(/\s+/g, " ").trim();
        return t !== prev && new RegExp(src).test(t);
      },
      { src: re.source, prev },
    );
    return notice();
  }
  const saveBtn = page.getByRole("button", { name: "存草稿", exact: true });
  const submitBtn = page.getByRole("button", { name: "送審", exact: true });
  const altInput = page.locator(".yh-field input").first();
  const fields = page.locator(".yh-px input");
  const apiCall = (p, init = {}) => page.request.fetch(`${API}${p}`, { ...init, headers: { "x-admin-key": DEV_KEY, ...(init.headers ?? {}) } });
  /** 模擬另一位操作者：以伺服器上的草稿內容、不同替代文字另存一版。 */
  async function concurrentSave(altText) {
    const slot = await (await apiCall("/slots/hero.ring")).json();
    const pv = await (await apiCall(`/slots/hero.ring/preview?versionId=${slot.draft.id}`)).json();
    const r = await apiCall("/slots/hero.ring/draft", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      data: { lockVersion: slot.slot.lockVersion, draft: { contractVersion: pv.version.contractVersion, assetId: pv.asset.id, alt: altText, metadata: pv.version.metadata } },
    });
    if (!r.ok()) throw new Error(`並行另存失敗 ${r.status()}`);
  }

  await page.goto(`${WEB}/admin/hero`, { waitUntil: "networkidle" });
  await shot("00-empty");

  // ── 1. 視覺量測：三種合成戒型經 UI 上傳→滑鼠標點→精修→版位預覽 ─────────────────────────
  const measures = [];
  for (const [name, t] of Object.entries(truth)) {
    await act(() => page.setInputFiles('input[type="file"]', path.join(OUT, `${name}.webp`)), /已上傳 /);
    await page.waitForSelector(".yh-canvas img");
    const ov = page.locator(".yh-overlay");
    await ov.scrollIntoViewIfNeeded();
    const box = await ov.boundingBox();
    await page.mouse.move(box.x + t.bbox.left * box.width, box.y + t.bbox.top * box.height);
    await page.mouse.down();
    await page.mouse.move(box.x + t.bbox.right * box.width, box.y + t.bbox.bottom * box.height, { steps: 8 });
    await page.mouse.up();
    await page.mouse.click(box.x + t.center.x * box.width, box.y + t.center.y * box.height);
    if (t.stone) {
      await page.getByRole("radio", { name: "主石" }).click();
      const b2 = await ov.boundingBox();
      await page.mouse.click(b2.x + t.stone.x * b2.width, b2.y + t.stone.y * b2.height);
    }
    const vals = [t.bbox.left * t.width, t.bbox.top * t.height, t.bbox.right * t.width, t.bbox.bottom * t.height, t.center.x * t.width, t.center.y * t.height];
    if (t.stone) vals.push(t.stone.x * t.width, t.stone.y * t.height);
    for (let i = 0; i < vals.length; i++) await fields.nth(i).fill(String(Math.round(vals[i] * 2) / 2));
    await altInput.fill(`合成測試戒指 ${name}`);
    const m = await page.evaluate(({ cx, cy }) => {
      const ir = document.querySelector(".yh-frame img").getBoundingClientRect();
      const ar = document.querySelector(".yh-anchor").getBoundingClientRect();
      return { dx: ir.left + cx * ir.width - (ar.left + ar.width / 2), dy: ir.top + cy * ir.height - (ar.top + ar.height / 2), imgW: ir.width };
    }, { cx: t.center.x, cy: t.center.y });
    await act(() => saveBtn.click(), /草稿已存|未通過/);
    const n = await notice();
    await shot(`10-saved-${name}`);
    await page.locator(".yh-frame-wrap").screenshot({ path: path.join(OUT, `20-frame-${name}.png`) });
    const dist = Math.hypot(m.dx, m.dy);
    measures.push({ name, dx: +m.dx.toFixed(4), dy: +m.dy.toFixed(4), dist: +dist.toFixed(4), ringWidthInFramePx: +(m.imgW * (t.bbox.right - t.bbox.left)).toFixed(2), notice: n });
    check(`visual.${name}.center<=1px`, dist <= 1, `dist=${dist.toFixed(4)}px`);
    check(`visual.${name}.saved`, /草稿已存/.test(n), n);
  }

  // ── 2. C-F05：無主石同步關閉反光；空白欄位不當 0；欄位可直接建立主石 ─────────────────────
  const glint = page.getByRole("checkbox", { name: /主石反光/ });
  await glint.check();
  await page.getByRole("button", { name: "無主石" }).click();
  check("C-F05.glint-off-when-no-stone", !(await glint.isChecked()) && (await glint.isDisabled()));
  const cxField = fields.nth(4);
  const before = await cxField.inputValue();
  await cxField.fill("");
  await page.keyboard.press("Tab");
  const afterBlank = await cxField.inputValue();
  check("C-F05.blank-not-zero", afterBlank === before && before !== "0", `before=${before} after=${afterBlank}`);
  await cxField.fill(before);
  const st = truth["ring-offcenter"];
  await fields.nth(6).fill(String(Math.round(st.stone.x * st.width)));
  await fields.nth(7).fill(String(Math.round(st.stone.y * st.height)));
  check("C-F06.field-creates-stone", (await page.locator(".yh-mark--stone").count()) === 1);
  await act(() => saveBtn.click(), /草稿已存/);

  // ── 3. C-F01：送審內容＝畫面內容 ─────────────────────────────────────────────────────
  await page.fill('.yh-field input[maxlength="500"]', "SYN-TEST-001 合成素材");
  await act(() => page.getByRole("button", { name: "核實來源" }).click(), /來源已核實/);
  check("C-F01.submit-enabled-when-clean", await submitBtn.isEnabled());
  await altInput.fill("合成測試戒指（存檔後又改）");
  check("C-F01.submit-disabled-when-dirty", await submitBtn.isDisabled());
  check("C-F01.dirty-hint", (await page.locator(".yh-muted", { hasText: "未儲存的修改" }).count()) === 1);
  await shot("30-dirty-blocks-submit");
  await act(() => saveBtn.click(), /草稿已存/);
  check("C-F01.submit-enabled-after-save", await submitBtn.isEnabled());

  // ── 4. C-F02：409 不自動覆蓋，人選載入或另存 ─────────────────────────────────────────
  await concurrentSave("另一位操作者的版本");
  await altInput.fill("我在畫面上的修改");
  await saveBtn.click();
  await page.waitForSelector(".yh-conflict");
  check("C-F02.conflict-panel", /其他操作更新/.test(await text(page.locator(".yh-conflict"))));
  check("C-F02.save-blocked-during-conflict", (await saveBtn.isDisabled()) && (await submitBtn.isDisabled()));
  await shot("40-conflict");
  await page.getByRole("button", { name: /載入伺服器內容/ }).click();
  await page.waitForSelector(".yh-conflict", { state: "detached" });
  check("C-F02.reload-takes-server", (await altInput.inputValue()) === "另一位操作者的版本", await altInput.inputValue());
  check("C-F02.reloaded-clean", await submitBtn.isEnabled());
  await concurrentSave("又一次並行修改");
  await altInput.fill("我確認要保留的畫面內容");
  await saveBtn.click();
  await page.waitForSelector(".yh-conflict");
  await act(() => page.getByRole("button", { name: /以畫面內容另存新草稿/ }).click(), /草稿已存/);
  const after = await (await apiCall(`/slots/hero.ring/preview?versionId=${(await (await apiCall("/slots/hero.ring")).json()).draft.id}`)).json();
  check("C-F02.confirmed-overwrite", after.version.alt === "我確認要保留的畫面內容", after.version.alt);

  // ── 4b. R6：409 後重新讀取失敗，仍停在衝突狀態（不得另存、不得送審），可重試 ─────────────
  const slotGet = (r) => (r.request().method() === "GET" && new URL(r.request().url()).pathname.endsWith("/slots/hero.ring") ? r.abort() : r.continue());
  await concurrentSave("第三次並行修改");
  await altInput.fill("讀取失敗時的畫面修改");
  await page.route("**/slots/hero.ring", slotGet);
  await act(() => saveBtn.click(), /重新讀取失敗/);
  check("R6-C2.conflict-kept-on-read-failure", /讀不到伺服器現況/.test(await text(page.locator(".yh-conflict"))));
  check("R6-C2.save-submit-blocked", (await saveBtn.isDisabled()) && (await submitBtn.isDisabled()) && (await page.getByRole("button", { name: /以畫面內容另存新草稿/ }).isDisabled()));
  await shot("45-conflict-read-failed");
  await act(() => page.getByRole("button", { name: /載入伺服器內容/ }).click(), /版位讀取失敗/);
  check("R6-C2.reload-failure-keeps-conflict", (await page.locator(".yh-conflict").count()) === 1 && (await altInput.inputValue()) === "讀取失敗時的畫面修改");
  await page.unroute("**/slots/hero.ring", slotGet);
  await page.getByRole("button", { name: /載入伺服器內容/ }).click();
  await page.waitForSelector(".yh-conflict", { state: "detached" });
  check("R6-C2.retry-resolves", (await altInput.inputValue()) === "第三次並行修改", await altInput.inputValue());

  // ── 5. C-F03：網路失敗不卡住 ───────────────────────────────────────────────────────
  await page.route("**/slots/hero.ring/draft", (r) => r.abort());
  await altInput.fill("網路失敗測試");
  await act(() => saveBtn.click(), /無法連線/);
  check("C-F03.network-error-shown", /無法連線/.test(await notice()));
  check("C-F03.busy-released", await saveBtn.isEnabled());
  await shot("50-network-error");
  await page.unroute("**/slots/hero.ring/draft");
  await altInput.fill("合成測試戒指 ring-offcenter 最終");
  await act(() => saveBtn.click(), /草稿已存/);

  // ── 6. C-F04：預覽讀取失敗不留舊圖，可重試；重載後快照一致 ───────────────────────────
  await page.route("**/assets/*/content", (r) => r.abort());
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".yh-imgerr");
  check("C-F04.no-stale-image", (await page.locator(".yh-canvas img").count()) === 0 && (await page.locator(".yh-frame img").count()) === 0);
  check("R6-C3.submit-blocked-without-preview", (await submitBtn.isDisabled()) && /預覽圖片尚未載入成功/.test(await text(page.locator(".yh-side"))));
  await shot("60-preview-error");
  await page.unroute("**/assets/*/content");
  await page.getByRole("button", { name: "重新讀取預覽" }).click();
  await page.waitForSelector(".yh-canvas img");
  check("C-F04.retry-loads", (await page.locator(".yh-imgerr").count()) === 0);
  check("C-F01.restore-snapshot-clean", await submitBtn.isEnabled());

  // ── 6b. R6：初次讀取版位完成前不得上傳／編輯（避免被稍後抵達的伺服器內容覆蓋）──────────
  const slowSlot = async (r) => {
    if (r.request().method() === "GET" && new URL(r.request().url()).pathname.endsWith("/slots/hero.ring")) await new Promise((ok) => setTimeout(ok, 2000));
    return r.continue();
  };
  await page.route("**/slots/hero.ring", slowSlot);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=正在讀取版位現況");
  check("R6-C1.upload-blocked-while-loading", await page.locator('input[type="file"]').isDisabled());
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(900); // 版面淡入動畫結束再拍（路由延遲 2 秒，仍在讀取中）
  await shot("65-initial-loading");
  await page.waitForSelector(".yh-canvas img");
  check("R6-C1.editable-after-load", (await page.locator('input[type="file"]').isEnabled()) && (await page.locator("text=正在讀取版位現況").count()) === 0);
  await page.unroute("**/slots/hero.ring", slowSlot);
  check("R6-C1.restored-clean", await submitBtn.isEnabled());

  // ── 7. 送審 ───────────────────────────────────────────────────────────────────────
  await act(() => submitBtn.click(), /已送審/);
  check("flow.submitted", /已送審/.test(await notice()));
  await shot("70-submitted");

  // ── 8. C-F06：完全不用滑鼠建立外框與圓心 ─────────────────────────────────────────────
  const W = st.width, H = st.height;
  await page.getByRole("radio", { name: "戒指外框" }).focus();
  await page.keyboard.press("Enter");
  await page.locator(".yh-overlay").focus();
  const press = async (key, n) => { for (let i = 0; i < n; i++) await page.keyboard.press(key); };
  await press("Shift+ArrowLeft", 30);
  await press("Shift+ArrowUp", 30);
  await page.keyboard.press("Enter");
  await press("Shift+ArrowRight", 60);
  await press("Shift+ArrowDown", 50);
  await page.keyboard.press("Enter");
  await press("Shift+ArrowLeft", 30);
  await press("Shift+ArrowUp", 20);
  await press("ArrowRight", 3);
  await page.keyboard.press("Enter");
  const got = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => fields.nth(i).inputValue().then(Number)));
  const want = [W / 2 - 300, H / 2 - 300, W / 2 + 300, H / 2 + 200, W / 2 + 3, H / 2];
  check("C-F06.keyboard-marks", got.every((v, i) => Math.abs(v - want[i]) < 0.01), `got=${got.join(",")} want=${want.join(",")}`);
  check("C-F06.tool-advanced", (await text(page.locator('[role=radio][aria-checked=true]'))) === "戒圈圓心");
  await shot("80-keyboard");

  // ── 9. 伺服器裁決錯誤逐條呈現；重複上傳友善提示 ─────────────────────────────────────
  await page.getByRole("button", { name: "無主石" }).click();
  await fields.nth(0).fill("0"); // 外框左緣拉到 0、右緣不動 → 圓心偏右，外框左側超出版位安全區
  check("hint.safe-area-local", (await page.locator(".yh-hints li", { hasText: "安全區" }).count()) === 1);
  await act(() => saveBtn.click(), /未通過/);
  const err = await notice();
  check("server.safe-area-rejected", /（400）/.test(err) && /HERO_SLOT_BBOX_OUT_OF_SAFE_AREA/.test(err) && (await page.locator(".yh-notice li").count()) > 0, err.slice(0, 160));
  await shot("90-server-issues");
  await act(() => page.setInputFiles('input[type="file"]', path.join(OUT, "ring-solitaire.webp")), /之前已上傳/);
  check("upload.duplicate-friendly", true, await notice());

  const unexpected = httpErrors.filter((e) => !/\/api\/campaigns\/active|\/slots\/hero\.ring\/draft|\/uploads/.test(e));
  check("http.no-unexpected-errors", unexpected.length === 0, unexpected.join("; "));
  const result = {
    viewport: "1440x900@1x",
    browser: `${browser.browserType().name()} ${browser.version()}`,
    measures,
    checks,
    httpErrors,
    passed: checks.every((c) => c.pass),
  };
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ passed: result.passed, total: checks.length, failed: checks.filter((c) => !c.pass).map((c) => c.id), measures }, null, 2));
  if (!result.passed) process.exitCode = 1;
} catch (e) {
  console.error(String(e?.message ?? e).slice(0, 2000)); // 完整 Playwright call log，供除錯
  check("script.completed", false, String(e?.message ?? e).split(/\r?\n/)[0].slice(0, 200));
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ checks, passed: false }, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close();
}
