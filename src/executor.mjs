// Executors run untrusted SQL. Both expose run(sql) -> { ok, rows, fields } | { ok: false, error }.
//
// - workerExecutor: the database lives in a worker thread; every query has a
//   wall-clock timeout, and a query that passes it (or makes the worker die,
//   for example out of memory) kills the worker, which is then rebuilt from the
//   same seed (the data is deterministic). Used by the CLI.
// - inProcessExecutor: runs on a database in this thread, no timeout. For tests.
//
// A failed result carries `infra: true` only when the harness, not the query,
// is to blame (the database could not start, the executor was closed).

import { Worker } from "node:worker_threads";
import { runReadOnly } from "./db.mjs";

export const DEFAULT_TIMEOUT_MS = 20_000;
const STARTUP_TIMEOUT_MS = 120_000;
const WORKER_HEAP_MB = 1024;

export function inProcessExecutor(db) {
  return { run: (sql, opts) => runReadOnly(db, sql, opts), close: async () => {} };
}

export function workerExecutor({ seed = 42, gold = true, timeoutMs = DEFAULT_TIMEOUT_MS, startupTimeoutMs = STARTUP_TIMEOUT_MS, workerUrl = new URL("./sql-worker.mjs", import.meta.url) } = {}) {
  let worker = null;
  let ready = null;
  let current = null; // { id, finish } of the query in flight
  let nextId = 1;
  let chain = Promise.resolve();
  let closed = false;

  const start = () => {
    const w = new Worker(workerUrl, { workerData: { seed, gold }, resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB } });
    worker = w;
    ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`database did not start in ${startupTimeoutMs / 1000}s`)), startupTimeoutMs);
      w.on("message", (m) => {
        if (m?.ready) {
          clearTimeout(timer);
          resolve();
        } else if (current && m?.id === current.id) {
          current.finish(m.res);
        }
      });
      const died = (why) => {
        clearTimeout(timer);
        if (worker === w) worker = null;
        reject(new Error(why)); // no effect once ready
        // A worker that dies while running a query died because of that query.
        current?.finish({ ok: false, error: `query crashed the database (${why})` });
      };
      w.on("error", (e) => died(String(e?.message ?? e).slice(0, 200)));
      w.on("exit", (code) => died(`worker exited with code ${code}`));
    });
    ready.catch(() => {});
  };

  const runOne = async (sql, opts) => {
    if (closed) return { ok: false, error: "executor closed", infra: true };
    if (!worker) start();
    const w = worker;
    try {
      await ready;
    } catch (e) {
      if (worker === w) worker = null;
      await w.terminate().catch(() => {});
      return { ok: false, error: `database unavailable: ${e.message}`, infra: true };
    }
    const id = nextId++;
    return new Promise((resolve) => {
      let timer = null;
      const finish = (res) => {
        if (current?.id !== id) return;
        current = null;
        clearTimeout(timer);
        resolve(res);
      };
      current = { id, finish };
      timer = setTimeout(() => {
        finish({ ok: false, error: `query timed out after ${Math.round(timeoutMs / 1000)}s`, timeout: true });
        if (worker === w) worker = null;
        w.terminate().catch(() => {});
      }, timeoutMs);
      w.postMessage({ id, sql, opts });
    });
  };

  return {
    // PGlite runs one query at a time anyway: queue them so a timeout only ever
    // hits the query that caused it.
    run(sql, opts) {
      const p = chain.then(() => runOne(sql, opts));
      chain = p.catch(() => {});
      return p;
    },
    async close() {
      await chain; // let queued queries finish first
      closed = true;
      const w = worker;
      worker = null;
      if (w) await w.terminate();
    },
  };
}
