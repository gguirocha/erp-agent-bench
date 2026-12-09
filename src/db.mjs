// Builds the synthetic ERP inside PGlite (PostgreSQL compiled to WASM, in-process).

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { generate, insertStatements } from "./generate.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const SCHEMA_SQL = readFileSync(join(HERE, "schema.sql"), "utf8");
export const GOLD_SQL = readFileSync(join(HERE, "gold.sql"), "utf8");

// Role the agent's SQL runs as: can read the ERP tables and the gold views, and
// nothing else. Functions that stall, read the server or change settings are
// revoked from PUBLIC, so they fail even when the call is disguised.
export const AGENT_ROLE = "bench_ro";
const lockdownSql = (gold) => `
CREATE ROLE ${AGENT_ROLE} NOSUPERUSER NOLOGIN;
GRANT USAGE ON SCHEMA ${gold ? "public, gold" : "public"} TO ${AGENT_ROLE};
GRANT SELECT ON ALL TABLES IN SCHEMA ${gold ? "public, gold" : "public"} TO ${AGENT_ROLE};
REVOKE EXECUTE ON FUNCTION set_config(text, text, boolean) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION pg_sleep(double precision), pg_sleep_for(interval), pg_sleep_until(timestamptz) FROM PUBLIC;
DO $lock$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
           WHERE p.proname ~ '^(pg_advisory|pg_try_advisory|pg_notify|pg_logical|pg_replication|pg_create|pg_drop|pg_reload|pg_rotate|pg_switch|pg_promote|pg_terminate|pg_cancel|pg_stat_file|pg_read|pg_ls|lo_|dblink|txid_|pg_current_xact|pg_export_snapshot)'
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END
$lock$;
`;

/**
 * gold: false builds the database without the gold schema at all. Scenarios that
 * are not given the gold layer run there: revoking access is not enough, because
 * the system catalog (pg_views) shows every view definition to every role.
 */
export async function createDb({ seed = 42, gold = true } = {}) {
  const db = new PGlite();
  await db.exec(SCHEMA_SQL);
  const tables = generate(seed);
  for (const stmt of insertStatements(tables)) await db.exec(stmt);
  if (gold) await db.exec(GOLD_SQL);
  await db.exec(lockdownSql(gold));
  await db.exec("ANALYZE;");
  return db;
}

/**
 * Removes comments, string literals and quoted identifiers, keeping only keywords
 * and plain names, so statement checks are not fooled by a ';' or a keyword
 * inside a string or a comment.
 */
export function sqlSkeleton(sql) {
  const s = String(sql ?? "");
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (s.startsWith("--", i)) {
      const end = s.indexOf("\n", i);
      i = end < 0 ? s.length : end;
      out += " ";
    } else if (s.startsWith("/*", i)) {
      // Postgres block comments nest.
      let depth = 1;
      i += 2;
      while (i < s.length && depth > 0) {
        if (s.startsWith("/*", i)) {
          depth++;
          i += 2;
        } else if (s.startsWith("*/", i)) {
          depth--;
          i += 2;
        } else i++;
      }
      out += " ";
    } else if (c === "'" || c === '"') {
      // E'...' strings treat a backslash as an escape: E''' is one quote.
      const escapes = c === "'" && /[eE]/.test(s[i - 1] ?? "") && !/[A-Za-z0-9_$]/.test(s[i - 2] ?? "");
      i++;
      while (i < s.length) {
        if (escapes && s[i] === "\\") i += 2;
        else if (s[i] === c && s[i + 1] === c) i += 2;
        else if (s[i] === c) {
          i++;
          break;
        } else i++;
      }
      out += c === "'" ? " '' " : " q ";
    } else if (c === "$" && !/[A-Za-z0-9_$]/.test(s[i - 1] ?? "")) {
      // A dollar quote only starts outside an identifier (a$b$ is a name).
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(s.slice(i));
      if (m) {
        const end = s.indexOf(m[0], i + m[0].length);
        i = end < 0 ? s.length : end + m[0].length;
        out += " '' ";
      } else {
        out += c;
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

// Defence in depth on top of the revoked privileges: function names that never
// belong in a business query. Checked with quotes removed, so "pg_sleep"(1) counts.
const DENY = /\b(pg_sleep\w*|pg_read_\w+|pg_ls_dir|lo_\w+|dblink\w*|pg_terminate_backend|pg_cancel_backend|set_config)\s*\(/i;
const STARTS_AS_QUERY = /^[\s(]*(select|with|values|table)\b/i;
export const MAX_PLAN_COST = 2e6;

/** Checks untrusted SQL without running it: { sql } when acceptable, else { error }. */
export function checkSql(sql) {
  const clean = String(sql ?? "").trim().replace(/;\s*$/, "").trim();
  if (!clean) return { error: "empty query" };
  const skel = sqlSkeleton(clean);
  if (skel.includes(";")) return { error: "only one statement is allowed" };
  if (!STARTS_AS_QUERY.test(skel)) return { error: "only a read query (SELECT, WITH, VALUES) is allowed" };
  const unquoted = sqlSkeleton(clean.replace(/"/g, ""));
  if (DENY.test(unquoted)) return { error: "function not allowed" };
  return { sql: clean };
}

/**
 * Runs untrusted SQL as the read-only agent role: one statement, read-only
 * transaction, planner-cost gate (EXPLAIN before running), row cap.
 * Returns { ok, rows (arrays), fields } or { ok: false, error }.
 * It cannot stop a query that is cheap to plan but slow to run (a recursive CTE,
 * for example): the worker executor adds the wall-clock timeout.
 */
export async function runReadOnly(db, sql, { maxCost = MAX_PLAN_COST, maxRows = 200 } = {}) {
  const checked = checkSql(sql);
  if (checked.error) return { ok: false, error: checked.error };
  const clean = checked.sql;
  try {
    return await db.transaction(async (tx) => {
      await tx.exec(`SET TRANSACTION READ ONLY; SET LOCAL ROLE ${AGENT_ROLE};`);
      const plan = await tx.query(`EXPLAIN (FORMAT JSON) ${clean}`);
      const cost = plan.rows[0]?.["QUERY PLAN"]?.[0]?.Plan?.["Total Cost"];
      if (!(cost <= maxCost)) {
        await tx.rollback();
        return { ok: false, error: `query too expensive (planner cost ${Math.round(cost)} > ${maxCost})` };
      }
      // A cursor fetches only the rows we keep, so a huge result is never built.
      await tx.exec(`DECLARE bench_cursor NO SCROLL CURSOR FOR ${clean}`);
      const res = await tx.query(`FETCH ${Number(maxRows)} FROM bench_cursor`, [], { rowMode: "array" });
      await tx.rollback();
      return { ok: true, rows: res.rows, fields: res.fields.map((f) => f.name) };
    });
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 400) };
  }
}
