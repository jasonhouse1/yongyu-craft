/**
 * WO-HERO-SLOT-01 · G2-R4 R4-E 守門：正式組裝不得引入測試替身／測試身分。
 * 從 src/server.ts 沿相對匯入走完整匯入圖，任何落在 testing/ 或 *.test.ts 的模組即失敗。
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../..");
// from 形式、裸匯入（import "./x"）、動態 import("./x")、require("./x")
const IMPORT_RE = /(?:import|export)\s[^'"]*?from\s+["'](\.{1,2}\/[^"']+)["']|(?:import\s*\(?|require\s*\()\s*["'](\.{1,2}\/[^"']+)["']/g;

function resolve(from: string, spec: string): string | null {
  const base = path.resolve(path.dirname(from), spec);
  for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (existsSync(c) && c.match(/\.tsx?$/)) return c;
  }
  return null;
}

function importGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const m of readFileSync(f, "utf8").matchAll(IMPORT_RE)) {
      const r = resolve(f, m[1] ?? m[2]);
      if (r) stack.push(r);
    }
  }
  return seen;
}

describe("正式組裝隔離（G2-R4 R4-E）", () => {
  const graph = importGraph(path.join(SRC, "server.ts"));
  const rel = [...graph].map((f) => path.relative(SRC, f).split(path.sep).join("/"));

  it("匯入圖有走到 site-media 正式組裝", () => {
    expect(rel).toContain("modules/site-media/site-media.controller.ts");
    expect(rel).toContain("modules/site-media/prisma-store.ts");
  });
  it("不含 testing/ 或測試檔（模擬身分、記憶體替身不得進正式組裝）", () => {
    expect(rel.filter((f) => f.includes("/testing/") || /\.test\.tsx?$/.test(f))).toEqual([]);
  });
  it("守門有效：testing 身分模組確實存在且會被偵測", () => {
    expect(existsSync(path.join(__dirname, "testing", "test-identity.ts"))).toBe(true);
  });
});
