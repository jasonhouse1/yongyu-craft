import type { Request, Response } from "express";

export function createHttpWork() {
  const active = new Set<Promise<unknown>>();
  return {
    async run(handler: () => Promise<unknown>) {
      const task = Promise.resolve().then(handler);
      active.add(task);
      try { return await task; } finally { active.delete(task); }
    },
    drain: () => Promise.allSettled(active),
  };
}

export function trackHttp<P>(handler: (req: Request<P>, res: Response) => Promise<unknown>) {
  return (req: Request<P>, res: Response) => {
    const work: ReturnType<typeof createHttpWork> | undefined = req.app.locals.httpWork;
    return work ? work.run(() => handler(req, res)) : handler(req, res);
  };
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
