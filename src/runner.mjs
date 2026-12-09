// Runs every question of every scenario through an agent and scores the answers.

import { runReadOnly } from "./db.mjs";
import { questionPrompt, repairPrompt, extractSql, extractExplore, explorePrompt, SCENARIOS, EXPLORE_LIMIT, EXPLORE_ROWS } from "./context.mjs";

/** First column of the first row (rows come as arrays: rowMode "array"). */
export function firstCell(result) {
  if (!result?.ok || !result.rows?.length) return null;
  const row = result.rows[0];
  const v = Array.isArray(row) ? row[0] : Object.values(row)[0];
  return v === undefined ? null : v;
}

const toCents = (x) => {
  const n = Number(x);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

/** true when `got` matches `want` for the question shape. Numbers match to the cent. */
export function isCorrect(shape, got, want) {
  if (got === null || got === undefined || want === null || want === undefined) return false;
  if (shape === "number") {
    const a = toCents(got);
    const b = toCents(want);
    return a !== null && b !== null && Math.abs(a - b) <= 1;
  }
  return String(got).trim().toLowerCase() === String(want).trim().toLowerCase();
}

// Accepts an executor ({ run }) or a PGlite database.
const runnerOf = (src) =>
  typeof src?.run === "function" && typeof src?.query !== "function" ? (sql, opts) => src.run(sql, opts) : (sql, opts) => runReadOnly(src, sql, opts);

export async function goldAnswers(src, questions) {
  const run = runnerOf(src);
  const out = {};
  for (const q of questions) {
    const r = await run(q.gold);
    if (!r.ok) throw new Error(`gold SQL of ${q.id} failed: ${r.error}`);
    out[q.id] = firstCell(r);
  }
  return out;
}

async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Asks the agent, retrying when it fails to answer at all (CLI crash, rate limit, timeout). */
async function askWithRetry(agent, prompt, q, retries, backoffMs) {
  let reply;
  for (let i = 0; i <= retries; i++) {
    reply = await agent.ask(prompt, q);
    if (reply.ok) return reply;
    if (i < retries) await sleep(backoffMs * 4 ** i);
  }
  return reply;
}

/**
 * @param {object} o
 * @param {{run: Function}} [o.exec] executor; or pass `db` to run in-process
 * @returns {Promise<object[]>} one record per (scenario, question, repeat).
 *   `infra: true` marks answers lost to the harness (agent never answered,
 *   executor crashed); they are left out of accuracy and reported apart.
 */
export async function runBench({ exec, db, plainExec, plainDb, agent, questions, scenarios = ["A", "B", "C", "D", "E", "F"], repeats = 1, concurrency = 3, retries = 2, backoffMs = 2000, onResult = () => {} }) {
  const goldSrc = exec ?? db;
  const plainSrc = plainExec ?? plainDb;
  const needsPlain = scenarios.filter((s) => !SCENARIOS[s]?.gold);
  if (needsPlain.length && !plainSrc) {
    // Never fall back to the gold database: the agent could find the gold views.
    throw new Error(`scenarios ${needsPlain.join(", ")} need a database without the gold schema (plainExec or plainDb)`);
  }
  const runGold = runnerOf(goldSrc);
  const runPlain = plainSrc ? runnerOf(plainSrc) : null;
  const gold = await goldAnswers(goldSrc, questions);
  const jobs = [];
  for (let r = 1; r <= repeats; r++) for (const s of scenarios) for (const q of questions) jobs.push({ s, q, r });

  return pool(jobs, concurrency, async ({ s, q, r }) => {
    const started = Date.now();
    const run = SCENARIOS[s]?.gold ? runGold : runPlain;
    const prompt = questionPrompt(s, q);
    const rec = { scenario: s, question: q.id, repeat: r, traps: q.traps, gold: gold[q.id], attempts: 0, explored: 0, sql: null, answer: null, correct: false, error: null, infra: false };

    let reply = await askWithRetry(agent, prompt, q, retries, backoffMs);
    let lastPrompt = prompt; // the repair attempt keeps what the agent saw, exploration included
    if (SCENARIOS[s]?.explore) {
      // Exploration: run each exploratory query read-only and show the agent its
      // first rows, until it gives a final answer or runs out of queries.
      const steps = [];
      let probe;
      while (reply.ok && (probe = extractExplore(reply.text)) !== null) {
        if (steps.length >= EXPLORE_LIMIT) {
          lastPrompt = explorePrompt(prompt, steps, 0);
          reply = await askWithRetry(agent, lastPrompt, q, retries, backoffMs);
          if (reply.ok && extractExplore(reply.text) !== null) reply = { ok: true, text: "", noAnswer: true }; // ignored the limit
          break;
        }
        const res = await run(probe, { maxRows: EXPLORE_ROWS });
        if (res.infra) {
          reply = { ok: false, error: res.error };
          break;
        }
        steps.push({ sql: probe, ...res });
        lastPrompt = explorePrompt(prompt, steps, EXPLORE_LIMIT - steps.length);
        reply = await askWithRetry(agent, lastPrompt, q, retries, backoffMs);
      }
      rec.explored = steps.length;
      rec.exploration = steps.map((st) => st.sql);
      // A repair must be a final answer, not more exploration.
      lastPrompt = explorePrompt(prompt, steps, 0);
    }
    rec.attempts = 1;
    rec.models = reply.models ?? null;
    if (reply.noAnswer) {
      rec.error = "no final answer after exploration";
    } else if (!reply.ok) {
      rec.error = `agent: ${reply.error}`;
      rec.infra = true;
    } else {
      rec.sql = extractSql(reply.text);
      let res = await run(rec.sql);
      if (!res.ok && !res.infra) {
        // One repair attempt with the database error, the same for every scenario.
        reply = await askWithRetry(agent, repairPrompt(lastPrompt, rec.sql, res.error), q, retries, backoffMs);
        rec.attempts = 2;
        if (reply.ok) {
          rec.sql = extractSql(reply.text);
          res = await run(rec.sql);
        } else {
          res = { ok: false, error: `agent: ${reply.error}`, infra: true };
        }
      }
      if (res.ok) {
        rec.answer = firstCell(res);
        rec.correct = isCorrect(q.shape, rec.answer, gold[q.id]);
      } else {
        rec.error = res.error;
        rec.infra = Boolean(res.infra);
      }
    }
    rec.ms = Date.now() - started;
    onResult(rec);
    return rec;
  });
}

/**
 * A wrong answer is "silent" when nothing about it looks wrong: no SQL error, not
 * empty, not zero. Those are the answers that reach a dashboard unnoticed.
 */
export function isSilentWrong(r) {
  if (r.correct || r.error || r.infra) return false;
  const a = r.answer;
  if (a === null || a === undefined || String(a).trim() === "") return false;
  const n = Number(a);
  return !(Number.isFinite(n) && n === 0);
}

/** Aggregate: accuracy per scenario, split by control/trap and per trap. Infra losses are excluded. */
export function summarize(records, questions, trapNames) {
  const byQ = Object.fromEntries(questions.map((q) => [q.id, q]));
  const scenarios = [...new Set(records.map((r) => r.scenario))].sort();
  const acc = (rs) => (rs.length ? rs.filter((r) => r.correct).length / rs.length : null);
  const out = {};
  for (const s of scenarios) {
    const all = records.filter((r) => r.scenario === s);
    const rs = all.filter((r) => !r.infra);
    const traps = {};
    for (const t of trapNames) {
      const tr = rs.filter((r) => byQ[r.question].traps.includes(t));
      if (tr.length) traps[t] = { accuracy: acc(tr), n: tr.length };
    }
    out[s] = {
      accuracy: acc(rs),
      n: rs.length,
      control: acc(rs.filter((r) => !byQ[r.question].traps.length)),
      trap: acc(rs.filter((r) => byQ[r.question].traps.length)),
      errors: rs.filter((r) => r.error).length,
      wrong: rs.filter((r) => !r.correct).length,
      silent: rs.filter(isSilentWrong).length,
      silentShare: rs.some((r) => !r.correct) ? rs.filter(isSilentWrong).length / rs.filter((r) => !r.correct).length : null,
      infraErrors: all.length - rs.length,
      traps,
    };
  }
  return out;
}
