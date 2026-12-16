// WO-H02-K06-IDENTITY-01: shared setup for the real PostgreSQL acceptance harnesses (CI throwaway DB only).
// Safety valve: only host=localhost/127.0.0.1 with a database named exactly yy_h02ci is accepted. Synthetic data only.
// Every role logs in with its own credentials (yy_identity_svc, yy_app). The admin connection only installs,
// and simulates the offline owner via SET ROLE.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../package.json"));
const DB = "yy_h02ci";
const PW = { yy_identity_svc: "h02ci-svc-throwaway", yy_app: "h02ci-app-throwaway", yy_h02ci_verifier: "h02ci-verifier-throwaway" }; // exists only in the throwaway container
/** 凍結鏈（不含 I-Z-R2 候選覆寫層），供新舊對照 */
export const INSTALL_FROZEN = ["h02-b.sql", "h02-c.sql", "h02-d.sql", "h02-e.sql", "h02-f.sql", "h02-g.sql", "h02-i.sql", "h02-k.sql"];
/** I-Z-R2：h02-l.sql（WebAuthn 挑戰單一時間來源，候選）接在 h02-k 之後 */
export const INSTALL = [...INSTALL_FROZEN, "h02-l.sql"];

let nSimIntent = 0;
/**
 * Owner-side simulated step-up grant: ONLY for the D/E isolation tests of the consumption path (GPT 3f00a42: this is
 * never evidence that the H02-F issuing flow works; h02-f-acceptance.ts uses the real passkey ceremony over HTTP).
 * Inserts a confirmed intent + grant bound to the session, action, target and params. ageMin > 5 → already expired.
 */
export async function simulatedGrant(owner, sessionHash, action, target, params = {}, ageMin = 0) {
  const id = `int_sim${String(++nSimIntent).padStart(13, "0")}`;
  const it = (await owner.query(
    `INSERT INTO identity.op_intent(id, session_hash, actor, env, action, target, params, digest, created_at, expires_at, confirmed_at)
     SELECT $1, s.id_hash, s.staff_id, identity.deployment_env(), $3, $4, jsonb_strip_nulls($5::jsonb),
            identity.op_digest_v1($1, identity.deployment_env(), s.id_hash, s.staff_id, $3, $4, $5::jsonb, NULL, 1), t.at, t.at + interval '5 minutes', t.at
       FROM identity.staff_session s, (SELECT (clock_timestamp() AT TIME ZONE 'UTC') - make_interval(mins => $6::int) AS at) t
      WHERE s.id_hash = $2 RETURNING digest, created_at, expires_at`, [id, sessionHash, action, target, JSON.stringify(params), ageMin])).rows[0];
  const g = await owner.query(
    `INSERT INTO identity.step_up_grant(session_hash, op_digest, created_at, expires_at, intent_id, credential_id, challenge_hash)
     SELECT $1, $2, $3, $4, $5, s.credential_id, encode(sha256(convert_to($5, 'UTF8')), 'hex') FROM identity.staff_session s WHERE s.id_hash = $1
     RETURNING id`, [sessionHash, it.digest, it.created_at, it.expires_at, id]);
  return String(g.rows[0].id);
}

export function harness(label) {
  const adminUrl = process.env.H02_DATABASE_URL;
  if (!adminUrl) {
    console.error("H02_DATABASE_URL is required (runs only against the CI throwaway PostgreSQL)");
    process.exit(2);
  }
  const base = new URL(adminUrl);
  if (!["localhost", "127.0.0.1"].includes(base.hostname) || decodeURIComponent(base.pathname) !== "/" + DB) {
    console.error(`H02_DATABASE_URL may only point at the local throwaway test database (host=localhost, database name = ${DB})`);
    process.exit(2);
  }
  const urlAs = (user) => {
    const x = new URL(adminUrl);
    x.username = user;
    x.password = PW[user];
    return x.toString();
  };
  const results = [];
  const clients = [];
  const h = {
    pg: null,
    results,
    check: (cond, n, why) => results.push([cond ? "PASS" : "FAIL", n + (!cond && why ? `: ${why}` : "")]),
    errOf: async (p) => p.then(() => null, (e) => e),
    codeOf: (e) => (e ? `${e.code ?? ""} ${e.message}` : "OK"),
    denied: (e) => e?.code === "42501",
    async connect(url) {
      const c = new h.pg.Client({ connectionString: url });
      await c.connect();
      clients.push(c);
      return c;
    },
    pool(user, max = 4) {
      const p = new h.pg.Pool({ connectionString: urlAs(user), max });
      clients.push(p);
      return p;
    },
    urlAs,
    adminUrl,
    print() {
      for (const [s, n] of results) console.log(`${s} ${n}`);
      const fail = results.filter(([s]) => s === "FAIL").length;
      console.log(`\n${label} 驗收：${results.length - fail}/${results.length} 通過`);
      return fail;
    },
    async end() {
      for (const c of clients.reverse()) await c.end().catch(() => undefined);
    },
    /** Create the roles, rebuild the identity schema, and install INSTALL as yy_identity_owner. Returns the admin and owner connections */
    async setup(list = INSTALL) {
      const { default: pg } = await import(require.resolve("pg"));
      h.pg = pg;
      const admin = await h.connect(adminUrl);
      console.log(`Real PostgreSQL ${(await admin.query("SHOW server_version")).rows[0].server_version}`);
      await admin.query(`SET TimeZone = 'UTC'`);
      for (const [r, attrs] of [["yy_identity_owner", "NOLOGIN"], ["yy_identity_svc", "LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"], ["yy_app", "LOGIN NOINHERIT"],
                               ["yy_identity_keyread", "NOLOGIN"], ["yy_h02ci_verifier", "LOGIN INHERIT"]]) {
        if (!(await admin.query(`SELECT 1 FROM pg_roles WHERE rolname=$1`, [r])).rowCount) await admin.query(`CREATE ROLE ${r} ${attrs}`);
      }
      // H02-G: a stand-in entry program (key reader only) — membership in yy_identity_keyread and nothing else
      await admin.query(`GRANT yy_identity_keyread TO yy_h02ci_verifier`);
      for (const r of ["yy_identity_svc", "yy_app", "yy_h02ci_verifier"]) {
        await admin.query(`ALTER ROLE ${r} PASSWORD '${PW[r]}'`);
        await admin.query(`ALTER ROLE ${r} SET TimeZone = 'UTC'`);
      }
      await admin.query(`ALTER ROLE yy_identity_svc SET default_transaction_isolation = 'read committed'`);
      // D-F02: the identity functions refuse to run without a bounded statement_timeout (deployment config does the same)
      await admin.query(`ALTER ROLE yy_identity_svc SET statement_timeout = '5s'`);
      await admin.query(`DROP SCHEMA IF EXISTS identity CASCADE`);
      await admin.query(`CREATE SCHEMA identity AUTHORIZATION yy_identity_owner`);
      await admin.query(`REVOKE ALL ON SCHEMA identity FROM PUBLIC`);
      await admin.query(`GRANT USAGE ON SCHEMA public TO yy_app`);
      try {
        await admin.query("SET ROLE yy_identity_owner");
        // H02-F: the deployment environment is part of every operation digest (no cross-environment grants)
        await admin.query(`SELECT set_config('identity.deployment_env', 'ci', false)`);
        for (const f of list) await admin.query(readFileSync(join(here, f), "utf8"));
        h.check(true, `${label}00 ${list.join(" + ")} 以 yy_identity_owner 安裝，安裝時自我檢查通過`);
      } catch (e) {
        h.check(false, `${label}00 安裝`, e.message);
        h.print();
        process.exit(1);
      } finally {
        await admin.query("RESET ROLE");
      }
      const owner = await h.connect(adminUrl); // simulates the offline owner (SET ROLE)
      await owner.query(`SET TimeZone = 'UTC'`);
      await owner.query(`SET ROLE yy_identity_owner`);
      return { admin, owner };
    },
  };
  return h;
}
