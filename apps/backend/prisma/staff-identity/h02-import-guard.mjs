// WO-H02-K06-IDENTITY-01: import-graph guard (static, no database).
// 1. Nothing in the production assembly (apps/backend/src outside the staff-identity module) imports the module:
//    the isolated MVP is not mounted in any route until the cutover is approved.
// 2. The module does not import customer member auth, admin-auth, existing routes, Prisma or the app's DB layer.
// 3. Production files of the module do not import the testing helpers.
// 4. @simplewebauthn is only used inside the module.
// 5. WO-H02-HERO-INTEGRATION-01 I-C3: the standalone hero entry programs (src/entry-programs/hero, separate processes with
//    their own NOINHERIT logins, not mounted in the app) may import exactly modules/staff-identity/service-token (token
//    verification) and nothing else of the module; no file outside src/entry-programs may import the entry programs, so
//    the production assembly still cannot reach the module. Entry programs never import routes, auth or Prisma.
// E-F06: imports are read from the TypeScript AST (not a regular expression): static, side-effect (`import "x"`),
// re-exports, `import x = require()`, dynamic `import()` and `require()`. A dynamic import/require whose argument is
// not a string literal cannot be checked and is itself a violation. A built-in self-test runs first.
import { createRequire } from "node:module";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const backend = join(dirname(fileURLToPath(import.meta.url)), "../..");
const ts = createRequire(join(backend, "package.json"))("typescript");
const src = join(backend, "src");
const mod = join(src, "modules", "staff-identity");
const entryDir = join(src, "entry-programs");
const ENTRY_ALLOWED = join(mod, "service-token");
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
const importsOf = (p) => specifiersOf(p, readFileSync(p, "utf8"));
const rel = (p) => relative(backend, p).split(sep).join("/");
const problems = [];
let checked = 0;
for (const f of files) {
  const inMod = f.startsWith(mod + sep);
  const inEntry = f.startsWith(entryDir + sep);
  const isTest = /\.test\.ts$/.test(f) || f.includes(`${sep}testing${sep}`);
  for (const spec of importsOf(f)) {
    checked++;
    if (spec === null) {
      problems.push(`${rel(f)} has a dynamic import/require with a non-literal argument (cannot be checked)`);
      continue;
    }
    const target = spec.startsWith(".") ? join(dirname(f), spec) : spec;
    const targetInMod = typeof target === "string" && target.startsWith(mod);
    const entryAllowed = inEntry && target === ENTRY_ALLOWED;
    if (!inMod && !entryAllowed && (targetInMod || /staff-identity/.test(spec))) problems.push(`${rel(f)} imports the isolated staff-identity module (${spec})`);
    if (!inEntry && typeof target === "string" && (target.startsWith(entryDir) || /entry-programs/.test(spec))) {
      problems.push(`${rel(f)} imports a standalone entry program (${spec})`);
    }
    if (inEntry && /@prisma\/client|admin-auth|member|routes?\/|express/i.test(spec)) problems.push(`${rel(f)} (entry program) imports a forbidden dependency (${spec})`);
    if (!inMod && spec.startsWith("@simplewebauthn/")) problems.push(`${rel(f)} imports ${spec} outside the module`);
    if (inMod) {
      if (spec.startsWith(".") && !target.startsWith(mod)) problems.push(`${rel(f)} reaches outside the module (${spec})`);
      if (/@prisma\/client|admin-auth|member|routes?\//i.test(spec)) problems.push(`${rel(f)} imports a forbidden dependency (${spec})`);
      if (!isTest && /testing\//.test(spec)) problems.push(`${rel(f)} (production code) imports a testing helper (${spec})`);
    }
  }
}
const modFiles = files.filter((f) => f.startsWith(mod + sep)).length;
if (modFiles === 0) problems.push("staff-identity module not found");
for (const p of problems) console.log(`FAIL ${p}`);
const entryFiles = files.filter((f) => f.startsWith(entryDir + sep)).length;
console.log(`H02 匯入圖守門（AST，自我測試 9/9）：${files.length} 檔、${checked} 個匯入、模組 ${modFiles} 檔、入口程式 ${entryFiles} 檔、違規 ${problems.length}`);
process.exit(problems.length ? 1 : 0);
