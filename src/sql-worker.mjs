// Worker thread that owns the PGlite database. The main thread can terminate it
// when a query runs too long, because PGlite cannot cancel a running query.

import { parentPort, workerData } from "node:worker_threads";
import { createDb, runReadOnly } from "./db.mjs";

const db = await createDb({ seed: workerData.seed, gold: workerData.gold !== false });
parentPort.on("message", async ({ id, sql, opts }) => {
  const res = await runReadOnly(db, sql, opts);
  parentPort.postMessage({ id, res });
});
parentPort.postMessage({ ready: true });
