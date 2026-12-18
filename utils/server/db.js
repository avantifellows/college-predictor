import { Pool } from "pg";

// Futures' one connection pool to af-db, as its own Postgres role
// (futures_app): the student saves (saves.js) and the staff dashboard's
// snapshot (dashboard.js).

const globalForDb = globalThis;
export function pool() {
  if (!globalForDb.futuresDb) {
    const p = new Pool({
      host: process.env.FUTURES_DB_HOST,
      port: Number(process.env.FUTURES_DB_PORT) || 5432,
      user: process.env.FUTURES_DB_USER,
      password: process.env.FUTURES_DB_PASSWORD,
      database: process.env.FUTURES_DB_NAME,
      ssl:
        process.env.FUTURES_DB_SSL === "false"
          ? false
          : { rejectUnauthorized: false },
      // One connection per server instance: Amplify runs one request per
      // instance, and every request here needs only one (loadAll runs its
      // queries in turn). The role's connection limit (50) caps all the
      // instances together.
      max: 1,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10_000,
      idle_in_transaction_session_timeout: 10_000,
    });
    // an idle connection the server dropped: the pool replaces it; without
    // a listener Node treats it as an uncaught exception
    p.on("error", (e) =>
      console.error(`futures db: idle connection lost: ${e.code || e.message}`)
    );
    globalForDb.futuresDb = p;
  }
  return globalForDb.futuresDb;
}
