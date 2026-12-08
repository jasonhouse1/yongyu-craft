// K13 S2 切換狀態機測試：node --import ./tests/i18n/register.mjs --test tests/i18n/switch-controller.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { SwitchController, type SwitchPreparer } from "../../components/i18n/switch-controller";

const ALLOWED = new Set(["zh-TW", "en", "ja-JP"]);

/** 可手動決定成敗的 preparer；commits 記錄實際被套用的語系。ignoreAbort 模擬不理會 signal 的呼叫端 */
function deferredRunner(ignoreAbort = false) {
  const calls: { code: string; resolve: () => void; reject: (e: Error) => void; signal: AbortSignal }[] = [];
  const commits: string[] = [];
  const run: SwitchPreparer = (code, signal) => new Promise<() => void>((resolve, reject) => {
    calls.push({ code, resolve: () => resolve(() => { commits.push(code); }), reject, signal });
    if (!ignoreAbort) signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });
  return { run, calls, commits };
}

test("成功切換：pending → applied，current 更新", async () => {
  const { run, calls } = deferredRunner();
  const c = new SwitchController("zh-TW", run, ALLOWED);
  const p = c.choose("en");
  assert.deepEqual([c.snapshot.status, c.snapshot.pending, c.snapshot.current], ["pending", "en", "zh-TW"]);
  calls[0].resolve();
  assert.equal(await p, "applied");
  assert.deepEqual([c.snapshot.status, c.snapshot.current], ["idle", "en"]);
});

test("連點：最後一次為準，前一個被中止且結果丟棄", async () => {
  const { run, calls } = deferredRunner();
  const c = new SwitchController("zh-TW", run, ALLOWED);
  const p1 = c.choose("en");
  const p2 = c.choose("ja-JP");
  assert.equal(calls[0].signal.aborted, true);
  calls[0].resolve(); // 舊請求即使晚到成功也不得套用
  assert.equal(await p1, "cancelled");
  calls[1].resolve();
  assert.equal(await p2, "applied");
  assert.equal(c.snapshot.current, "ja-JP");
});

test("關閉＝取消待決切換，保留原語言", async () => {
  const { run, calls } = deferredRunner();
  const c = new SwitchController("zh-TW", run, ALLOWED);
  const p = c.choose("en");
  c.cancel();
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(await p, "cancelled");
  assert.deepEqual([c.snapshot.status, c.snapshot.current, c.snapshot.pending], ["idle", "zh-TW", null]);
});

test("失敗保留舊語言，可重試；重試成功才套用", async () => {
  const { run, calls } = deferredRunner();
  const c = new SwitchController("zh-TW", run, ALLOWED);
  const p = c.choose("en");
  calls[0].reject(new Error("503"));
  assert.equal(await p, "failed");
  assert.deepEqual([c.snapshot.status, c.snapshot.current, c.snapshot.failed], ["failed", "zh-TW", "en"]);
  const r = c.retry();
  calls[1].resolve();
  assert.equal(await r, "applied");
  assert.equal(c.snapshot.current, "en");
});

test("待決中點回目前語言＝取消；點目前語言＝noop；不可選語系拒絕", async () => {
  const { run, calls } = deferredRunner();
  const c = new SwitchController("zh-TW", run, ALLOWED);
  const p = c.choose("en");
  assert.equal(await c.choose("zh-TW"), "cancelled");
  assert.equal(await p, "cancelled");
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(await c.choose("zh-TW"), "noop");
  await assert.rejects(c.choose("ar"), /不可選語系/);
  assert.throws(() => new SwitchController("ar", run, ALLOWED), /不在可選清單/);
});

test("dispose 後待決請求不再改狀態", async () => {
  const { run, calls } = deferredRunner();
  const c = new SwitchController("zh-TW", run, ALLOWED);
  let notified = 0;
  c.subscribe(() => notified++);
  const p = c.choose("en");
  const before = notified;
  c.dispose();
  calls[0].resolve();
  assert.equal(await p, "cancelled");
  assert.equal(notified, before);
  assert.equal(c.snapshot.current, "zh-TW");
});

test("sync：外部確定語系時同步；待決中不覆寫；runner 內先同步也不誤判為取消", async () => {
  const { run, calls } = deferredRunner();
  const c = new SwitchController("zh-TW", run, ALLOWED);
  c.sync("en");
  assert.equal(c.snapshot.current, "en");
  const p = c.choose("ja-JP");
  c.sync("zh-TW"); // 待決中忽略
  assert.equal(c.snapshot.pending, "ja-JP");
  calls[0].resolve();
  assert.equal(await p, "applied");
  assert.equal(c.snapshot.current, "ja-JP");
  assert.throws(() => c.sync("ar"), /不可選語系/);
});

test("兩段式：忽略 abort 的舊請求晚到完成，其 commit 絕不被呼叫（只套用最後一次）", async () => {
  const { run, calls, commits } = deferredRunner(true);
  const c = new SwitchController("zh-TW", run, ALLOWED);
  const p1 = c.choose("en");
  const p2 = c.choose("ja-JP");
  calls[1].resolve();
  assert.equal(await p2, "applied");
  calls[0].resolve(); // 舊請求晚到
  assert.equal(await p1, "cancelled");
  assert.deepEqual(commits, ["ja-JP"]);
  assert.equal(c.snapshot.current, "ja-JP");
});

test("兩段式：關閉後才完成的 prepare 不會套用；commit 拋錯＝失敗保留舊語言", async () => {
  const { run, calls, commits } = deferredRunner(true);
  const c = new SwitchController("zh-TW", run, ALLOWED);
  const p = c.choose("en");
  c.cancel();
  calls[0].resolve();
  assert.equal(await p, "cancelled");
  assert.deepEqual(commits, []);
  const bad = new SwitchController("zh-TW", async () => () => { throw new Error("apply failed"); }, ALLOWED);
  assert.equal(await bad.choose("en"), "failed");
  assert.equal(bad.snapshot.current, "zh-TW");
  const notFn = new SwitchController("zh-TW", (async () => undefined) as unknown as SwitchPreparer, ALLOWED);
  assert.equal(await notFn.choose("en"), "failed");
});
