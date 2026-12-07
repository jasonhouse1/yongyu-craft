/**
 * 語言切換狀態機（#63 S2；K13 §8 行為契約）。純邏輯、無 React，可在 node:test 驗證。
 * - 最後一次點擊為準：新請求會中止前一個（AbortController），舊結果一律丟棄。
 * - 關閉入口＝取消待決切換（cancel），不套用。
 * - 失敗保留舊語言，記錄 failed 供重試；不默默套用部分結果。
 * - 兩段式（#64 R2 S2 提醒）：呼叫端的 prepare(code, signal) 只「準備」（載入、驗證，不得有對外副作用），
 *   回傳 commit 函式；只有在該請求仍是最後一次、未被中止時，才同步呼叫 commit 套用。
 *   舊請求即使 prepare 忽略 signal、晚到完成，其 commit 也不會被呼叫。
 * - 本模組不碰語言包。
 */

export type SwitchStatus = "idle" | "pending" | "failed";
export type SwitchOutcome = "applied" | "cancelled" | "failed" | "noop";

export interface SwitchState {
  readonly current: string;
  readonly pending: string | null;
  readonly failed: string | null;
  readonly status: SwitchStatus;
}

/** 準備切換；不得有對外副作用。回傳的 commit 只在仍是最後一次請求時才會被呼叫一次 */
export type SwitchPreparer = (code: string, signal: AbortSignal) => Promise<() => void>;

export class SwitchController {
  private state: SwitchState;
  private inflight: AbortController | null = null;
  private seq = 0;
  private readonly listeners = new Set<(s: SwitchState) => void>();

  private readonly prepare: SwitchPreparer;
  private readonly allowed: ReadonlySet<string>;

  constructor(current: string, prepare: SwitchPreparer, allowed: ReadonlySet<string>) {
    this.prepare = prepare;
    this.allowed = allowed;
    if (!allowed.has(current)) throw new Error(`目前語系不在可選清單：${current}`);
    this.state = Object.freeze({ current, pending: null, failed: null, status: "idle" });
  }

  get snapshot(): SwitchState { return this.state; }

  subscribe(fn: (s: SwitchState) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private set(next: Partial<SwitchState>) {
    this.state = Object.freeze({ ...this.state, ...next });
    for (const fn of this.listeners) fn(this.state);
  }

  async choose(code: string): Promise<SwitchOutcome> {
    if (!this.allowed.has(code)) throw new Error(`不可選語系（未公開或未知），拒絕：${code}`);
    if (code === this.state.current && this.state.status !== "pending") {
      if (this.state.failed) this.set({ failed: null, status: "idle" });
      return "noop";
    }
    this.inflight?.abort();
    const ctrl = new AbortController();
    this.inflight = ctrl;
    const id = ++this.seq;
    if (code === this.state.current) { // 正在切到別的語言時又點回目前語言＝取消待決
      this.inflight = null;
      this.set({ pending: null, failed: null, status: "idle" });
      return "cancelled";
    }
    this.set({ pending: code, failed: null, status: "pending" });
    const fail = (): SwitchOutcome => {
      this.inflight = null;
      this.set({ pending: null, failed: code, status: "failed" });
      return "failed";
    };
    let commit: unknown;
    try {
      commit = await this.prepare(code, ctrl.signal);
    } catch {
      if (id !== this.seq || ctrl.signal.aborted) return "cancelled";
      return fail();
    }
    if (id !== this.seq || ctrl.signal.aborted) return "cancelled"; // 舊請求：絕不呼叫 commit
    if (typeof commit !== "function") return fail();
    try {
      commit(); // 同步套用；此刻仍是最後一次請求
    } catch {
      return fail();
    }
    this.inflight = null;
    this.set({ current: code, pending: null, failed: null, status: "idle" });
    return "applied";
  }

  /** 關閉入口時呼叫：中止待決切換，維持目前語言 */
  cancel(): void {
    if (!this.inflight && this.state.status !== "pending") return;
    this.inflight?.abort();
    this.inflight = null;
    this.seq++;
    this.set({ pending: null, status: this.state.failed ? "failed" : "idle" });
  }

  /** 外部（例如路由或伺服器）已確定目前語系時同步；有待決切換時不覆寫，避免打斷「最後一次為準」 */
  sync(code: string): void {
    if (this.state.status === "pending" || code === this.state.current) return;
    if (!this.allowed.has(code)) throw new Error(`不可選語系，拒絕同步：${code}`);
    this.set({ current: code, failed: null, status: "idle" });
  }

  retry(): Promise<SwitchOutcome> {
    const f = this.state.failed;
    if (!f) return Promise.resolve("noop");
    return this.choose(f);
  }

  dispose(): void {
    this.inflight?.abort();
    this.inflight = null;
    this.seq++;
    this.listeners.clear();
  }
}
