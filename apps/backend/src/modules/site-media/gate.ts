/**
 * WO-HERO-SLOT-01 · G2-R2 R2-05：有界併發閘門（抓檔與解碼共用）。
 */
export class MediaBusyError extends Error {
  constructor() {
    super("HERO_MEDIA_BUSY");
  }
}

/**
 * 有界併發閘門（R2-05）：同時執行 maxActive 個；排隊最多 maxQueue 個，超過立即拒絕；
 * 等候超過 waitMs 自動退出佇列（不佔名額）；可傳 AbortSignal 取消等待。
 */
export function boundedGate(maxActive: number, maxQueue: number, waitMs: number) {
  let active = 0;
  const queue: { go: () => void }[] = [];
  /** 名額直接移交給下一位（不先釋放），避免新請求在交接空檔插隊而超過上限。 */
  const release = () => {
    const next = queue.shift();
    if (next) next.go();
    else active--;
  };
  return async <T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
    if (signal?.aborted) throw new MediaBusyError();
    if (active < maxActive) {
      active++;
    } else {
      if (queue.length >= maxQueue) throw new MediaBusyError();
      await new Promise<void>((resolve, reject) => {
        const leave = () => {
          const i = queue.indexOf(entry);
          if (i < 0) return; // 已拿到名額
          queue.splice(i, 1);
          cleanup();
          reject(new MediaBusyError());
        };
        const timer = setTimeout(leave, waitMs);
        const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", leave); };
        const entry = { go: () => { cleanup(); resolve(); } }; // 名額已由 release 移交（active 不變）
        signal?.addEventListener("abort", leave, { once: true });
        queue.push(entry);
      });
    }
    try {
      return await fn();
    } finally {
      release();
    }
  };
}
