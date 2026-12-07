// 測試專用：讓 Node 24 原生 TypeScript（type stripping）解析無副檔名的相對匯入。
// 用法：node --import ./tests/i18n/register.mjs --test tests/i18n/*.test.ts
// 零依賴；只影響測試行程，不影響 Next 建置。
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (err) {
    const relative = specifier.startsWith("./") || specifier.startsWith("../");
    if (!relative || !["ERR_MODULE_NOT_FOUND", "ERR_UNSUPPORTED_DIR_IMPORT"].includes(err?.code)) throw err;
    for (const suffix of [".ts", ".tsx", "/index.ts"]) {
      try { return await next(specifier + suffix, context); } catch { /* try next */ }
    }
    throw err;
  }
}
