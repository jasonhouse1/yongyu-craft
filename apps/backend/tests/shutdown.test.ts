import { afterEach, expect, it, vi } from "vitest";
import { createPollLoop } from "../src/shared/outbox/poll-loop";
import { createHttpWork, createShutdown, readPair } from "../src/shared/shutdown";

afterEach(() => vi.useRealTimers());

it("慢輪只執行一次，停止後等待該輪且不重排", async () => {
  vi.useFakeTimers();
  let release!: () => void;
  const work = new Promise<void>(resolve => { release = resolve; });
  const run = vi.fn(() => work);
  const loop = createPollLoop(run, 10);
  loop.start();
  loop.start();
  await vi.advanceTimersByTimeAsync(100);
  expect(run).toHaveBeenCalledTimes(1);
  loop.stopScheduling();
  loop.start();
  release();
  await loop.drain();
  await vi.advanceTimersByTimeAsync(100);
  expect(run).toHaveBeenCalledTimes(1);
});

for (const stuck of [false, true]) {
  it(`重複訊號共用原期限，工作卡住=${stuck}`, async () => {
    vi.useFakeTimers();
    const disconnect = vi.fn(async () => {});
    const exit = vi.fn();
    const forceClose = vi.fn();
    let release!: () => void;
    const work = new Promise<void>(resolve => { release = resolve; });
    const shutdown = createShutdown({
      graceMs: 100, closeBudgetMs: 20, markUnready: vi.fn(), stopScheduling: vi.fn(),
      closeHttp: async () => {}, drain: () => work, disconnect, forceClose, exit, clock: Date.now,
    });
    const closing = shutdown();
    await vi.advanceTimersByTimeAsync(40);
    expect(shutdown()).toBe(closing);
    expect(disconnect).not.toHaveBeenCalled();
    if (!stuck) release();
    await vi.advanceTimersByTimeAsync(60);
    await closing;
    expect(disconnect).toHaveBeenCalledTimes(stuck ? 0 : 1);
    expect(forceClose).toHaveBeenCalledTimes(stuck ? 1 : 0);
    expect(exit.mock.calls).toEqual([[stuck ? 1 : 0]]);
  });
}

it("排空包含停止後才由處理中的請求派生的工作", async () => {
  const work = createHttpWork();
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  const parent = work.run(async () => {
    await Promise.resolve();
    void work.run(() => held);
  });
  let drained = false;
  const draining = work.drain().then(() => { drained = true; });
  await parent;
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(drained).toBe(false);
  finish();
  await draining;
  expect(drained).toBe(true);
});

it("平行讀取其中一條失敗，仍等待另一條完成", async () => {
  let finish!: () => void;
  let done = false;
  const held = new Promise<void>(resolve => { finish = resolve; });
  const result = readPair([Promise.reject(Error("測試錯誤")), held]).catch(() => { done = true; });
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(done).toBe(false);
  finish();
  await result;
  expect(done).toBe(true);
});
