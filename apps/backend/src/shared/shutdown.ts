import type { Request, Response } from "express";

export function createHttpWork() {
  const active = new Set<Promise<unknown>>();
  return {
    async run(handler: () => Promise<unknown>) {
      const task = Promise.resolve().then(handler);
      active.add(task);
      try { return await task; } finally { active.delete(task); }
    },
    async drain() {
      // 進行中的 HTTP handler 可能在第一輪快照之後才派生工作。
      while (active.size) await Promise.allSettled([...active]);
    },
  };
}

export function trackHttp<P>(handler: (req: Request<P>, res: Response) => Promise<unknown>) {
  return (req: Request<P>, res: Response) => {
    const work: ReturnType<typeof createHttpWork> | undefined = req.app.locals.httpWork;
    return work ? work.run(() => handler(req, res)) : handler(req, res);
  };
}

export function trackBackground(req: Request, task: () => Promise<unknown>) {
  const work: ReturnType<typeof createHttpWork> | undefined = req.app.locals.httpWork;
  const pending = work ? work.run(task) : Promise.resolve().then(task);
  void pending.catch(() => console.error("BACKGROUND_WORK_FAILED"));
}

// 其中一條查詢拋錯時也等另一條落定，避免 handler 提早釋放停機追蹤。
export async function readPair<A, B>(pair: [PromiseLike<A>, PromiseLike<B>]): Promise<[A, B]> {
  const [a, b] = await Promise.allSettled(pair);
  if (a.status === "rejected") throw a.reason;
  if (b.status === "rejected") throw b.reason;
  return [a.value, b.value];
}

export function createShutdown(options: {
  graceMs: number;
  closeBudgetMs: number;
  markUnready(): void;
  stopScheduling(): void;
  closeHttp(): Promise<unknown>;
  drain(): Promise<unknown>;
  disconnect(): Promise<void>;
  forceClose(): void;
  exit(code: number): void;
  clock?: () => number;
}) {
  const { graceMs, closeBudgetMs, clock = () => performance.now() } = options;
  if (!Number.isSafeInteger(graceMs) || !Number.isSafeInteger(closeBudgetMs)
    || closeBudgetMs <= 0 || graceMs <= closeBudgetMs || graceMs > 2_147_483_647) {
    throw Error("SHUTDOWN_POLICY_INVALID");
  }
  let closing: Promise<void> | undefined;

  async function until<T>(deadline: number, task: () => Promise<T>) {
    const remaining = deadline - clock();
    if (remaining <= 0) throw Error("SHUTDOWN_INCOMPLETE");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const expiry = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(Error("SHUTDOWN_INCOMPLETE")), remaining);
      });
      return await Promise.race([expiry, task()]);
    } finally {
      clearTimeout(timer);
    }
  }

  return function shutdown() {
    if (closing) return closing;
    const deadline = clock() + graceMs;
    options.markUnready();
    options.stopScheduling();
    let finished = false;
    const watchdog = setTimeout(() => {
      finished = true;
      console.error("SHUTDOWN_TIMEOUT");
      try { options.forceClose(); } finally { options.exit(1); }
    }, Math.max(0, deadline - clock()));
    const http = Promise.resolve(options.closeHttp());
    closing = (async () => {
      try {
        await until(deadline - closeBudgetMs, async () => {
          const results = await Promise.allSettled([http, options.drain()]);
          if (results.some(result => result.status === "rejected")) throw Error("SHUTDOWN_INCOMPLETE");
        });
        await until(deadline, options.disconnect);
        if (finished || clock() >= deadline) return;
        clearTimeout(watchdog);
        options.exit(0);
      } catch {
        console.error("SHUTDOWN_INCOMPLETE");
      }
    })();
    return closing;
  };
}
