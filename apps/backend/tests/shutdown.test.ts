import { afterEach, expect, it, vi } from "vitest";
import { createPollLoop } from "../src/shared/outbox/poll-loop";
import { createShutdown } from "../src/shared/shutdown";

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
