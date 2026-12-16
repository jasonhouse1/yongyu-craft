// WO-H02-K06-IDENTITY-01: import-graph guard (static, no database).
// 1. Nothing in the production assembly (apps/backend/src outside the staff-identity module) imports the module:
//    the isolated MVP is not mounted in any route until the cutover is approved.
// 2. The module does not import customer member auth, admin-auth, existing routes, Prisma or the app's DB layer.
// 3. Production files of the module do not import the testing helpers.
// 4. @simplewebauthn is only used inside the module.
// 5. WO-H02-HERO-INTEGRATION-01 I-C3 + A (ruling 7773703488): the standalone hero entry programs (src/entry-programs,
//    separate processes with their own NOINHERIT logins, never mounted in the app) are checked on the RESOLVED and
//    TRANSITIVE import graph against an explicit allowlist:
//      - local files: the entry directory, modules/staff-identity/token-verify (pure verification, node:crypto only) and
//        site-media hero-approval + hero-slot.contract (pure); anything else reached directly or through any chain is a violation
//        (so no signing, issuing, step-up, passkey or WebAuthn code, no routes, no auth, no Prisma);
//      - packages: node:crypto, node:fs/promises, node:path, pg, zod (+ vitest, node:os for *.test.ts only);
//      - token-verify itself may import node:crypto only;
//      - no file outside src/entry-programs may import an entry program (the production assembly cannot reach them).
//    The policy is a pure function over a graph and is exercised against synthetic negative graphs before the real run.
// E-F06: imports are read from the TypeScript AST (not a regular expression): static, side-effect (`import "x"`),
// re-exports, `import x = require()`, dynamic `import()` and `require()`. A dynamic import/require whose argument is
// not a string literal cannot be checked and is itself a violation. A built-in self-test runs first.
// A: specifiers are resolved with TypeScript's own module resolution (apps/backend/tsconfig.json), so spelling variants
// (".ts" suffix, "/index", "./x/../y") cannot slip past a string comparison.
import { createRequire } from "node:module";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const backend = join(dirname(fileURLToPath(import.meta.url)), "../..");
const ts = createRequire(join(backend, "package.json"))("typescript");
const src = join(backend, "src");
const mod = join(src, "modules", "staff-identity");
const siteMedia = join(src, "modules", "site-media");
const entryDir = join(src, "entry-programs");
const TOKEN_VERIFY = join(mod, "token-verify.ts");
const ENTRY_LOCAL_ALLOW = new Set([
  TOKEN_VERIFY,
  // pure helpers only (node:crypto + zod); the private media store (writes, sharp) is NOT allowed: entry programs use
  // their own read-only reader (src/entry-programs/hero/media-reader.ts)
  ...["hero-approval.ts", "hero-slot.contract.ts"].map((f) => join(siteMedia, f)),
]);
const ENTRY_PKG_ALLOW = new Set(["node:crypto", "node:fs/promises", "node:path", "pg", "zod"]);
const ENTRY_TEST_PKG_ALLOW = new Set(["vitest", "node:os"]); // tests only (temp dirs)
const TOKEN_VERIFY_PKG_ALLOW = new Set(["node:crypto"]);
const isTestFile = (f) => /\.test\.ts$/.test(f) || f.includes(`${sep}testing${sep}`);

const files = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) { if (n !== "node_modules") walk(p); }
    else if (/\.(ts|tsx|js|mjs|cjs)$/.test(n)) files.push(p);
  }
};
walk(src);

/** Every module specifier in the file; non-literal dynamic imports come back as null */
function specifiersOf(name, text) {
  const sf = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  const lit = (n) => (n && ts.isStringLiteralLike(n) ? n.text : null);
  const visit = (n) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) out.push(lit(n.moduleSpecifier));
    else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) out.push(lit(n.moduleReference.expression));
    else if (ts.isImportTypeNode(n)) out.push(lit(n.argument?.literal));
    else if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require"))) {
      out.push(lit(n.arguments[0]));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}
const SELF_TEST = `import "./side-effect"; import type { T } from "./typed"; export * from "./re"; export { a } from "./re2";
import z = require("./eq"); const d = await import("./dyn"); const r = require("./req"); type Q = import("./qt").Q;
const bad = await import(name);`;
const st = specifiersOf("self-test.ts", SELF_TEST);
if (JSON.stringify(st) !== JSON.stringify(["./side-effect", "./typed", "./re", "./re2", "./eq", "./dyn", "./req", "./qt", null])) {
  console.log(`FAIL import guard self-test parsed ${JSON.stringify(st)}`);
  process.exit(1);
}

// ── Resolution (TypeScript module resolution with the backend's own compiler options) ──
const cfgPath = join(backend, "tsconfig.json");
const cfg = ts.parseJsonConfigFileContent(ts.readConfigFile(cfgPath, ts.sys.readFile).config, ts.sys, backend);
const pkgName = (spec) => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);
/** → {kind:"local", file} | {kind:"pkg", name} | {kind:"unresolved"} | {kind:"dynamic"} */
function resolveSpec(spec, from) {
  if (spec === null) return { kind: "dynamic" };
  if (spec.startsWith("node:")) return { kind: "pkg", name: spec };
  const r = ts.resolveModuleName(spec, from, cfg.options, ts.sys).resolvedModule;
  if (r && !r.isExternalLibraryImport) return { kind: "local", file: normalize(r.resolvedFileName) };
  if (spec.startsWith(".") || spec.startsWith("/")) return { kind: "unresolved" };
  return { kind: "pkg", name: spec.startsWith("@") ? pkgName(spec) : spec.includes("/") ? spec : pkgName(spec) };
}

/**
 * Rule 5 policy, pure: graph = Map<file, {spec, kind, file?, name?}[]>, entryFiles = files under the entry directory.
 * Walks the transitive closure from every entry file and returns the violations.
 */
function entryPolicy(graph, entryFiles, o) {
  const v = [];
  const allowedLocal = (f) => f.startsWith(o.entryDir + sep) || o.localAllow.has(f);
  for (const root of entryFiles) {
    const test = o.isTest(root);
    const seen = new Set([root]);
    const stack = [[root, [root]]];
    while (stack.length) {
      const [f, chain] = stack.pop();
      for (const e of graph.get(f) ?? []) {
        const via = chain.map(o.rel).join(" → ");
        if (e.kind === "dynamic") v.push(`${via} has a dynamic import/require with a non-literal argument`);
        else if (e.kind === "unresolved") v.push(`${via} imports an unresolvable path (${e.spec})`);
        else if (e.kind === "pkg") {
          const ok = o.pkgAllow.has(e.name) || (test && o.testPkgAllow.has(e.name));
          if (!ok) v.push(`${via} (entry closure) imports a package outside the allowlist (${e.spec})`);
        } else if (!allowedLocal(e.file)) {
          v.push(`${via} → ${o.rel(e.file)} (entry closure) reaches a file outside the allowlist`);
        } else if (!seen.has(e.file)) {
          seen.add(e.file);
          stack.push([e.file, [...chain, e.file]]);
        }
      }
    }
  }
  const tv = graph.get(o.tokenVerify);
  if (!tv) v.push(`${o.rel(o.tokenVerify)} not found`);
  for (const e of tv ?? []) {
    if (e.kind !== "pkg" || !o.tokenVerifyPkgAllow.has(e.name)) v.push(`${o.rel(o.tokenVerify)} must import node:crypto only (${e.spec})`);
  }
  for (const [f, edges] of graph) {
    if (f.startsWith(o.entryDir + sep)) continue;
    for (const e of edges) {
      if (e.kind === "local" && e.file.startsWith(o.entryDir + sep)) v.push(`${o.rel(f)} imports a standalone entry program (${e.spec})`);
    }
  }
  return v;
}

// ── Policy negatives (synthetic graphs; each must produce exactly the expected kind of violation) ──
{
  const R = "/r", E = `${R}/src/entry-programs`, M = `${R}/src/modules/staff-identity`, S = `${R}/src/modules/site-media`;
  const P = (p) => normalize(p);
  const o = {
    entryDir: P(E), tokenVerify: P(`${M}/token-verify.ts`), rel: (p) => relative(P(R), p).split(sep).join("/"), isTest: isTestFile,
    localAllow: new Set([P(`${M}/token-verify.ts`), P(`${S}/hero-approval.ts`)]),
    pkgAllow: ENTRY_PKG_ALLOW, testPkgAllow: ENTRY_TEST_PKG_ALLOW, tokenVerifyPkgAllow: TOKEN_VERIFY_PKG_ALLOW,
  };
  const L = (file) => ({ spec: "x", kind: "local", file: P(file) }), K = (name) => ({ spec: name, kind: "pkg", name });
  const base = () => new Map([
    [P(`${E}/hero/a.ts`), [L(`${M}/token-verify.ts`), L(`${E}/hero/b.ts`), K("pg")]],
    [P(`${E}/hero/b.ts`), [L(`${S}/hero-approval.ts`), K("zod")]],
    [P(`${E}/hero/a.test.ts`), [K("vitest"), L(`${E}/hero/a.ts`)]],
    [P(`${S}/hero-approval.ts`), [K("node:crypto"), K("zod")]],
    [P(`${M}/token-verify.ts`), [K("node:crypto")]],
    [P(`${R}/src/server.ts`), [K("express")]],
  ]);
  const roots = (g) => [...g.keys()].filter((f) => f.startsWith(o.entryDir + sep));
  const cases = [
    ["P0 clean graph passes", (g) => g, null],
    ["N1 entry → service-token", (g) => g.get(P(`${E}/hero/a.ts`)).push(L(`${M}/service-token.ts`)), /outside the allowlist/],
    ["N2 entry → entry helper → step-up (transitive)", (g) => { g.get(P(`${E}/hero/b.ts`)).push(L(`${E}/hero/c.ts`)); g.set(P(`${E}/hero/c.ts`), [L(`${M}/step-up.service.ts`)]); }, /hero\/a\.ts → .*b\.ts → .*c\.ts → .*step-up/, /step-up/],
    ["N3 allowed site-media file → passkey (transitive through allowlist)", (g) => g.get(P(`${S}/hero-approval.ts`)).push(L(`${M}/passkey.service.ts`)), /hero\/a\.ts → .*b\.ts → .*hero-approval\.ts → .*passkey/, /passkey/],
    ["N4 entry → express", (g) => g.get(P(`${E}/hero/b.ts`)).push(K("express")), /package outside the allowlist \(express\)/],
    ["N5 entry → @prisma/client", (g) => g.get(P(`${E}/hero/a.ts`)).push(K("@prisma/client")), /@prisma\/client/],
    ["N6 entry → @simplewebauthn/server", (g) => g.get(P(`${E}/hero/a.ts`)).push(K("@simplewebauthn/server")), /@simplewebauthn/],
    ["N7 production entry → vitest", (g) => g.get(P(`${E}/hero/a.ts`)).push(K("vitest")), /\(vitest\)/],
    ["N8 token-verify → pg", (g) => g.get(P(`${M}/token-verify.ts`)).push(K("pg")), /node:crypto only/],
    ["N9 entry → unresolvable path", (g) => g.get(P(`${E}/hero/a.ts`)).push({ spec: "./nope", kind: "unresolved" }), /unresolvable/],
    ["N10 entry → non-literal dynamic import", (g) => g.get(P(`${E}/hero/b.ts`)).push({ spec: null, kind: "dynamic" }), /dynamic import/],
    ["N11 app → entry program", (g) => g.get(P(`${R}/src/server.ts`)).push(L(`${E}/hero/a.ts`)), /imports a standalone entry program/],
    ["N12 token-verify missing", (g) => g.delete(P(`${M}/token-verify.ts`)), /not found/],
    ["N13 entry → crypto without node: prefix", (g) => g.get(P(`${E}/hero/a.ts`)).push(K("crypto")), /\(crypto\)/],
  ];
  let passed = 0;
  for (const [name, mutate, expect, every = expect] of cases) {
    const g = base();
    mutate(g);
    const v = entryPolicy(g, roots(g), o);
    // some violation carries the full expected chain, and every violation is about the injected defect only
    const ok = expect === null ? v.length === 0 : v.some((x) => expect.test(x)) && v.every((x) => every.test(x));
    if (!ok) { console.log(`FAIL policy negative ${name}: ${JSON.stringify(v)}`); process.exit(1); }
    passed++;
  }
  // resolution spelling variants must land on the same file (guards against string-comparison bypass)
  const from = join(entryDir, "hero", "entry-common.ts");
  const variants = ["../../modules/staff-identity/token-verify", "../../modules/staff-identity/token-verify.ts", "../../modules/staff-identity/../staff-identity/token-verify"];
  const resolved = variants.map((s) => resolveSpec(s, from));
  if (!resolved.every((r) => r.kind === "local" && r.file === TOKEN_VERIFY)) {
    console.log(`FAIL resolution variants ${JSON.stringify(resolved)}`);
    process.exit(1);
  }
  const svcVariant = resolveSpec("../../modules/staff-identity/../staff-identity/service-token.ts", from);
  if (svcVariant.kind !== "local" || ENTRY_LOCAL_ALLOW.has(svcVariant.file)) { console.log(`FAIL resolution: service-token variant ${JSON.stringify(svcVariant)}`); process.exit(1); }
  console.log(`規則5 政策自我測試：負例 ${passed - 1}/${cases.length - 1}、正例 1/1、解析變體 ${variants.length + 1}/${variants.length + 1}`);
}

// ── Real graph ──
const rel = (p) => relative(backend, p).split(sep).join("/");
const graph = new Map();
let checked = 0;
for (const f of files) {
  graph.set(f, specifiersOf(f, readFileSync(f, "utf8")).map((spec) => ({ spec, ...resolveSpec(spec, f) })));
}
const problems = [];
for (const [f, edges] of graph) {
  const inMod = f.startsWith(mod + sep);
  const inEntry = f.startsWith(entryDir + sep);
  for (const e of edges) {
    checked++;
    const spec = e.spec;
    if (e.kind === "dynamic") { if (!inEntry) problems.push(`${rel(f)} has a dynamic import/require with a non-literal argument (cannot be checked)`); continue; }
    const targetInMod = e.kind === "local" && e.file.startsWith(mod + sep);
    const entryTokenVerify = inEntry && e.kind === "local" && e.file === TOKEN_VERIFY;
    if (!inMod && !inEntry && (targetInMod || /staff-identity/.test(spec))) problems.push(`${rel(f)} imports the isolated staff-identity module (${spec})`);
    if (inEntry && !entryTokenVerify && (targetInMod || /staff-identity/.test(spec))) problems.push(`${rel(f)} (entry program) imports the staff-identity module beyond token-verify (${spec})`);
    if (!inMod && spec.startsWith("@simplewebauthn/")) problems.push(`${rel(f)} imports ${spec} outside the module`);
    if (inMod) {
      if (e.kind === "local" && !e.file.startsWith(mod + sep)) problems.push(`${rel(f)} reaches outside the module (${spec})`);
      if (e.kind === "unresolved") problems.push(`${rel(f)} imports an unresolvable path (${spec})`);
      if (/@prisma\/client|admin-auth|member|routes?\//i.test(spec)) problems.push(`${rel(f)} imports a forbidden dependency (${spec})`);
      if (!isTestFile(f) && /testing\//.test(spec)) problems.push(`${rel(f)} (production code) imports a testing helper (${spec})`);
    }
  }
}
const entryFiles = files.filter((f) => f.startsWith(entryDir + sep));
problems.push(...entryPolicy(graph, entryFiles, {
  entryDir, tokenVerify: TOKEN_VERIFY, rel, isTest: isTestFile, localAllow: ENTRY_LOCAL_ALLOW,
  pkgAllow: ENTRY_PKG_ALLOW, testPkgAllow: ENTRY_TEST_PKG_ALLOW, tokenVerifyPkgAllow: TOKEN_VERIFY_PKG_ALLOW,
}));
// closure size actually walked (evidence for the report)
const closure = new Set();
for (const r of entryFiles) {
  const stack = [r];
  while (stack.length) {
    const f = stack.pop();
    if (closure.has(f)) continue;
    closure.add(f);
    for (const e of graph.get(f) ?? []) if (e.kind === "local") stack.push(e.file);
  }
}
const modFiles = files.filter((f) => f.startsWith(mod + sep)).length;
if (modFiles === 0) problems.push("staff-identity module not found");
for (const p of problems) console.log(`FAIL ${p}`);
console.log(`H02 匯入圖守門（AST＋TS 解析，自我測試 9/9）：${files.length} 檔、${checked} 個匯入、模組 ${modFiles} 檔、入口程式 ${entryFiles.length} 檔（傳遞閉包 ${closure.size} 檔）、違規 ${problems.length}`);
process.exit(problems.length ? 1 : 0);
