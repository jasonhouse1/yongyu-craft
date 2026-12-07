// 測試專用 loader hook（零依賴；只影響測試行程，不影響 Next 建置）：
// 1) 讓 Node 24 原生 TypeScript（type stripping）解析無副檔名的相對匯入。
// 2) 讓 .json 不需 import attributes 也能匯入（等同 bundler 行為）。
// 3) "server-only"：本機共用 node_modules 若未安裝，解析為空模組（與 react-server 條件下套件本身的行為相同）。
// 亦可改用專案既有的 tsx：node --conditions=react-server --import tsx --test tests/i18n/*.test.ts
import { readFile } from "node:fs/promises";

const EMPTY = "data:text/javascript,export%20{}";

export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (err) {
    if (specifier === "server-only") return { url: EMPTY, shortCircuit: true };
    const relative = specifier.startsWith("./") || specifier.startsWith("../");
    if (!relative || !["ERR_MODULE_NOT_FOUND", "ERR_UNSUPPORTED_DIR_IMPORT"].includes(err?.code)) throw err;
    for (const suffix of [".ts", ".tsx", "/index.ts"]) {
      try { return await next(specifier + suffix, context); } catch { /* try next */ }
    }
    throw err;
  }
}

export async function load(url, context, next) {
  if (url.startsWith("file:") && url.endsWith(".json") && !context.importAttributes?.type) {
    const text = await readFile(new URL(url), "utf8");
    return { format: "module", source: `export default ${text};`, shortCircuit: true };
  }
  return next(url, context);
}
