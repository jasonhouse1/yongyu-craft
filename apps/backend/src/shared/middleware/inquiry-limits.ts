import { createHash } from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import { ipKeyGenerator } from "express-rate-limit";

const quarterHour = 900_000;

type Rule = { max: number; windowMs: number };
type Operation = "ADMIN_READ" | "ADMIN_WRITE" | "REVIEW_RATE";
type Failure = "admin" | "login" | "verify" | "reset" | "member";
type Policy = {
  operations: Record<Operation, Rule>;
  reviewParallel: number;
  submitParallel: number;
  submitTotal: Rule;
  authTotal: Rule;
  loginAccount: Rule;
};
type Counter = { used: number; pending: number; end: number };

function reject(res: Response, code: string, seconds: number) {
  console.error(code);
  res.set("Cache-Control", "no-store").set("Retry-After", String(seconds))
    .status(429).json({ code: "TOO_MANY_REQUESTS", message: "請求過於頻繁" });
  return null;
}

export function createInquiryLimits(policy?: Policy, clock = Date.now, enabled = true) {
  const rules = policy && [
    policy.operations?.ADMIN_READ, policy.operations?.ADMIN_WRITE, policy.operations?.REVIEW_RATE,
    policy.submitTotal, policy.authTotal, policy.loginAccount,
  ];
  const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
  if (policy && (!rules?.every(rule => rule && positive(rule.max) && positive(rule.windowMs))
    || !positive(policy.reviewParallel) || !positive(policy.submitParallel))) {
    throw Error("LIMIT_POLICY_INVALID");
  }
  // 各類有獨立且有限的計數空間。耗盡其中一類不會提前驅逐其他類的未到期紀錄。
  const buckets = {
    general: new Map<string, Counter>(), media: new Map<string, Counter>(),
    submit: new Map<string, Counter>(), operations: new Map<string, Counter>(),
    auth: new Map<string, Counter>(),
  };
  const active = { review: 0, submit: 0 };
  const source = (req: Request) => ipKeyGenerator(req.ip ?? req.socket.remoteAddress ?? "");
  const auth = { max: 10, windowMs: quarterHour };
  const submit = { max: 5, windowMs: 3_600_000 };

  function reserve(bucket: keyof typeof buckets, res: Response, code: string, checks: [string, Rule][]) {
    if (!enabled) return (_failed: boolean) => {};
    const counters = buckets[bucket];
    const now = clock();
    for (const [key, counter] of counters) {
      if (counter.end <= now && counter.pending === 0) counters.delete(key);
    }
    const selected: Counter[] = [];
    const additions: [string, Counter][] = [];
    for (const [key, rule] of checks) {
      let counter = counters.get(key);
      if (counter && (counter.end > now ? counter.used + counter.pending : counter.pending) >= rule.max) {
        return reject(res, code, Math.max(1, Math.ceil((counter.end - now) / 1000)));
      }
      if (!counter) {
        if (counters.size + additions.length >= 4096) return reject(res, code, 1);
        counter = { used: 0, pending: 0, end: now + rule.windowMs };
        additions.push([key, counter]);
      } else if (counter.end <= now) {
        counter.used = 0;
        counter.end = now + rule.windowMs;
      }
      selected.push(counter);
    }
    for (const [key, counter] of additions) counters.set(key, counter);
    for (const counter of selected) counter.pending++;
    return (count: boolean) => {
      for (const counter of selected) {
        counter.pending--;
        if (count) counter.used++;
      }
    };
  }

  function enter(bucket: keyof typeof buckets, res: Response, code: string, checks: [string, Rule][], slot?: keyof typeof active) {
    const max = slot === "review" ? policy?.reviewParallel : policy?.submitParallel;
    if (enabled && slot && max && active[slot] >= max) {
      return reject(res, slot === "review" ? "REVIEW_BUSY" : code, 1);
    }
    const settle = reserve(bucket, res, code, checks);
    if (!settle) return null;
    settle(true);
    if (slot) active[slot]++;
    return () => { if (slot) active[slot]--; };
  }

  const admit = (key: string, rule: Rule, code: string): RequestHandler => (req, res, next) => {
    if (enter("general", res, code, [[key + source(req), rule]])) next();
  };

  return {
    general: admit("api:", { max: 100, windowMs: quarterHour }, "API_SOURCE"),
    media(req: Request, res: Response, next: () => void) {
      if (enter("media", res, "MEDIA_SOURCE", [
        ["media:all", { max: 4096, windowMs: quarterHour }],
        ["media:" + source(req), { max: 100, windowMs: quarterHour }],
      ])) next();
    },
    memberAdmission: admit("member-entry:", auth, "AUTH_FAILURE"),
    submit(req: Request, res: Response) {
      const checks: [string, Rule][] = [["submit:" + source(req), submit]];
      if (policy) checks.push(["submit:all", policy.submitTotal]);
      return enter("submit", res, "PUBLIC_SUBMIT", checks, "submit");
    },
    operation(res: Response, code: Operation) {
      const checks: [string, Rule][] = policy ? [[code, policy.operations[code]]] : [];
      return enter("operations", res, code, checks, code === "REVIEW_RATE" ? "review" : undefined);
    },
    failure(req: Request, res: Response, kind: Failure, account?: string) {
      const checks: [string, Rule][] = [[kind + ":source:" + source(req), auth]];
      if (policy) {
        checks.push([kind + ":all", policy.authTotal]);
        if (kind === "login" && account) {
          checks.push(["login:account:" + createHash("sha256").update(account).digest("hex"), policy.loginAccount]);
        }
      }
      return reserve("auth", res, "AUTH_FAILURE", checks);
    },
  };
}

export function inquiryLimits(req: Request): ReturnType<typeof createInquiryLimits> | undefined {
  return req.app.locals.inquiryLimits;
}

export const adminOperation: RequestHandler = (req, res, next) => {
  const code = req.method === "GET" || req.method === "HEAD" ? "ADMIN_READ" : "ADMIN_WRITE";
  if (inquiryLimits(req)?.operation(res, code) === null) return;
  next();
};
