import rateLimit from "express-rate-limit";

export function generalApiLimiter(isDev: boolean) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    skip: () => isDev,
    message: { code: "TOO_MANY_REQUESTS", message: "請求過於頻繁" },
  });
}

export function inquiryLimiter(isDev: boolean) {
  return rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 5,
    skip: () => isDev,
    message: { code: "TOO_MANY_REQUESTS", message: "詢價提交過於頻繁" },
  });
}

export function adminLimiter(isDev: boolean) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    skip: () => isDev,
    // 成功讀取或更新詢價不消耗登入嘗試額度。全 API 的 100 次上限仍生效。
    skipSuccessfulRequests: true,
    requestWasSuccessful: (req, res) => /^\/api\/admin\/inquiries(?:[/?]|$)/.test(req.originalUrl)
      && res.statusCode >= 200 && res.statusCode < 300,
    message: { code: "TOO_MANY_REQUESTS", message: "嘗試次數過多" },
  });
}
