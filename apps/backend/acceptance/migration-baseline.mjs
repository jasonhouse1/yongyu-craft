import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const init = "20260428093949_init";
export const fix = "20261219000000_ap_r23_forward_fix";
const sha256 = value => createHash("sha256").update(value).digest("hex");
const inspection = readFileSync(new URL("./inspect-migration-baseline.sql", import.meta.url), "utf8");
const history = readFileSync(new URL("./inspect-migration-history.sql", import.meta.url), "utf8");
const migration = name => readFileSync(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url));

// MG-01 只接受 M1 的 Windows 原文或同一版 Git blob，不接受混合換行或其他變動。
const approved = [
  "cb689ee8a15cfec3be97527519ecf600f9d2aa32299c6b5fdb68fdb6b8429c23",
  "9e225b36fdfa163e8b97b22fc0668a3242850721053d410ffc802910951f0c44",
];
export function verifyInit() {
  const hash = sha256(migration(init));
  assert.ok(approved.includes(hash), "HISTORY_MISMATCH");
  console.log("MG-01 init SHA-256", hash);
}

export function verifyHistory(rows, names) {
  assert.equal(rows.length, names.length, "HISTORY_MISMATCH");
  for (const [index, name] of names.entries()) {
    const row = rows[index];
    const lf = migration(name).toString("utf8").replaceAll("\r\n", "\n");
    assert.ok(row.migration_name === name && row.ok &&
      [sha256(lf), sha256(lf.replaceAll("\n", "\r\n"))].includes(row.checksum), "HISTORY_MISMATCH");
  }
}

export async function inspect(client, names, archived = false) {
  const results = await client.query(inspection);
  const [catalog, flags] = results.filter(result => result.command === "SELECT");
  assert.equal(flags.rows[0].has_archive, archived, "SCHEMA_DRIFT");
  assert.equal(flags.rows[0].has_history, names.length > 0, "HISTORY_MISMATCH");
  if (names.length) {
    const { rows } = (await client.query(history)).find(result => result.command === "SELECT");
    verifyHistory(rows, names);
  }
  return catalog.rows;
}

// MG-05 逐項比對定義及順序。雜湊只供交接時辨認本次結果，不取代比對。
export function compareCatalog(actual, expected) {
  assert.deepEqual(actual, expected, "SCHEMA_DRIFT");
  const counts = {};
  for (const item of actual) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  for (const key of ["table", "column", "type", "enum", "default", "constraint", "index"]) {
    assert.ok(counts[key], "SCHEMA_DRIFT");
  }
  const fingerprint = actual.find(item => item.kind === "fingerprint")?.definition;
  assert.match(fingerprint, /^[0-9a-f]{64}$/);
  console.log("MG-05", counts, fingerprint);
}
