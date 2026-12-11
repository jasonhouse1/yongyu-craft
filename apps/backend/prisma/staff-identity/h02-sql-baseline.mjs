// WO-H02-K06-IDENTITY-01 · E-F07: verify that the accepted SQL baselines have not changed (no database).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(join(here, "h02-sql-baseline.json"), "utf8"));
let bad = 0;
for (const [file, rec] of Object.entries(manifest.frozen)) {
  const text = readFileSync(join(here, file), "utf8").replace(/\r\n/g, "\n");
  const got = createHash("sha256").update(text, "utf8").digest("hex");
  const ok = got === rec.sha256;
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"} ${file} ${ok ? "matches" : "differs from"} the baseline accepted at ${rec.accepted_at}${ok ? "" : ` (got ${got})`}`);
}
console.log(`H02 SQL 基線：凍結 ${Object.keys(manifest.frozen).length} 檔、變動 ${bad}`);
process.exit(bad ? 1 : 0);
