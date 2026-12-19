import { z } from "zod";
import { leaseMs } from "../modules/inquiry/inquiry.events";

const upper = 2_147_483_647;
const positive = z.number().int().positive().max(upper);
const rate = z.object({ max: positive, windowMs: positive }).strict();
const limits = z.object({
  version: z.literal(1),
  operations: z.object({ ADMIN_READ: rate, ADMIN_WRITE: rate, REVIEW_RATE: rate }).strict(),
  submitTotal: rate, authTotal: rate, loginAccount: rate,
  reviewParallel: positive, submitParallel: positive,
}).strict();

function parseLimits(raw: string | undefined) {
  try {
    return limits.parse(JSON.parse(raw ?? ""));
  } catch {
    throw Error("LIMIT_POLICY_INVALID");
  }
}

function deadlines(env: NodeJS.ProcessEnv, required: boolean) {
  const values = [
    env.SHUTDOWN_GRACE_MS, env.SHUTDOWN_CLOSE_BUDGET_MS,
    env.INQUIRY_DELIVERY_MS, env.INQUIRY_ACK_AND_MARGIN_MS,
    env.PLATFORM_TERMINATION_MS, env.SHUTDOWN_SAFETY_MARGIN_MS,
  ];
  if (!required && values.every(value => value === undefined)) return;
  const [graceMs, closeBudgetMs, deliveryMs, ackAndMarginMs, platformMs, marginMs] = values.map(value => {
    if (!value || !/^[1-9]\d{0,9}$/.test(value) || Number(value) > upper) throw Error("SHUTDOWN_POLICY_INVALID");
    return Number(value);
  });
  if (graceMs > platformMs - marginMs || deliveryMs + ackAndMarginMs + closeBudgetMs >= graceMs
    || deliveryMs + ackAndMarginMs >= leaseMs) throw Error("SHUTDOWN_POLICY_INVALID");
  return { graceMs, closeBudgetMs, deliveryMs, ackAndMarginMs };
}

// 正式啟動命令不得因缺少或拼錯 NODE_ENV 而關閉守門。唯有明確的本機開發入口可省略政策。
export function startupPolicy(env: NodeJS.ProcessEnv, development: boolean) {
  const isDev = development && (env.NODE_ENV === undefined || env.NODE_ENV === "development");
  if (!isDev && env.NODE_ENV !== "production") throw Error("LIMIT_POLICY_INVALID");
  const policy = isDev && env.INQUIRY_LIMIT_POLICY === undefined ? undefined : parseLimits(env.INQUIRY_LIMIT_POLICY);
  return { isDev, policy, budget: deadlines(env, !isDev) };
}
