import pg from "pg";
import { database, host, pgPort, role } from "./config.mjs";

export function client(options) {
  return new pg.Client({ ...options, host, port: pgPort, ssl: false, connectionTimeoutMillis: 3000 });
}

export function demoClient(password) {
  return client({ database, user: role, password });
}

export async function lockDemo(db) {
  const { rows: [target] } = await db.query(`
    SELECT current_database() AS db, current_user AS role, host(inet_server_addr()) AS host,
           inet_server_port() AS port, pg_try_advisory_lock(1218, 6) AS locked
  `);
  if (target.db !== database || target.role !== role || target.host !== host || target.port !== pgPort || !target.locked) {
    throw Error("DEMO_TARGET_OR_LOCK_REJECTED");
  }
}
