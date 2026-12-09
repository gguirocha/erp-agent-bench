#!/usr/bin/env node
// Usage: node bin/bench.mjs [--agent claude|claude:<model>|mock-gold|mock-naive]
//        [--scenarios A,B,C,D,E] [--questions K01,B02] [--repeats 1] [--concurrency 3] [--seed 42]
//        [--timeout 20] [--out results/<name>]

import { mkdirSync, writeFileSync, appendFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { workerExecutor, DEFAULT_TIMEOUT_MS } from "../src/executor.mjs";
import { makeAgent, verifyModel } from "../src/agents.mjs";
import { runBench, summarize } from "../src/runner.mjs";
import { markdownReport, svgChart } from "../src/report.mjs";
import { QUESTIONS, TRAPS } from "../bench/questions.mjs";
import { SCENARIO_IDS } from "../src/context.mjs";

export function parseArgs(argv) {
  const o = { agent: "claude", scenarios: [...SCENARIO_IDS], questions: null, repeats: 1, concurrency: 3, seed: 42, out: null, timeout: DEFAULT_TIMEOUT_MS / 1000 };
  const num = (v, name, min, max) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer from ${min} to ${max}`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === "--agent") o.agent = v();
    else if (a === "--scenarios") o.scenarios = v().split(",").map((s) => s.trim().toUpperCase());
    else if (a === "--questions") o.questions = v().split(",").map((s) => s.trim().toUpperCase());
    else if (a === "--repeats") o.repeats = num(v(), "--repeats", 1, 10);
    else if (a === "--concurrency") o.concurrency = num(v(), "--concurrency", 1, 8);
    else if (a === "--seed") o.seed = num(v(), "--seed", 0, 2 ** 31);
    else if (a === "--out") o.out = v();
    else if (a === "--timeout") o.timeout = num(v(), "--timeout", 1, 300);
    else throw new Error(`unknown argument: ${a}`);
  }
  o.scenarios = [...new Set(o.scenarios)];
  for (const s of o.scenarios) if (!SCENARIO_IDS.includes(s)) throw new Error(`unknown scenario: ${s}`);
  if (o.questions) {
    o.questions = [...new Set(o.questions)];
    const known = new Set(QUESTIONS.map((q) => q.id));
    const unknown = o.questions.filter((id) => !known.has(id));
    if (unknown.length) throw new Error(`unknown question(s): ${unknown.join(", ")}`);
  }
  return o;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const questions = args.questions ? QUESTIONS.filter((q) => args.questions.includes(q.id)) : QUESTIONS;
  if (!questions.length) throw new Error("no question selected");
  const agent = makeAgent(args.agent);
  const served = await verifyModel(agent);
  if (served) console.log(`model check: ${served.join(", ")}`);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outDir = resolve(args.out ?? join("results", `${stamp}-${agent.name.replace(/[^a-z0-9-]+/gi, "_")}`));
  mkdirSync(outDir, { recursive: true });
  const jsonl = join(outDir, "records.jsonl");
  writeFileSync(jsonl, "");

  const exec = workerExecutor({ seed: args.seed, gold: true, timeoutMs: args.timeout * 1000 });
  // Scenarios without the gold layer query a database built without it.
  const plainExec = workerExecutor({ seed: args.seed, gold: false, timeoutMs: args.timeout * 1000 });
  const total = questions.length * args.scenarios.length * args.repeats;
  let done = 0;
  console.log(`erp-agent-bench: ${agent.name}, ${total} answers -> ${outDir}`);
  const records = await runBench({
    exec,
    plainExec,
    agent,
    questions,
    scenarios: args.scenarios,
    repeats: args.repeats,
    concurrency: args.concurrency,
    onResult: (r) => {
      appendFileSync(jsonl, JSON.stringify(r) + "\n");
      done++;
      console.log(`[${done}/${total}] ${r.scenario} ${r.question} ${r.correct ? "ok" : r.error ? "error" : "wrong"}`);
    },
  });

  const summary = summarize(records, questions, Object.keys(TRAPS));
  writeFileSync(join(outDir, "summary.json"), JSON.stringify({ agent: agent.name, servedModels: served, seed: args.seed, repeats: args.repeats, summary }, null, 1));
  writeFileSync(join(outDir, "chart.svg"), svgChart(summary));
  writeFileSync(join(outDir, "README.md"), markdownReport({ agentName: agent.name, seed: args.seed, repeats: args.repeats, summary, records, questions, traps: TRAPS }));
  for (const [id, s] of Object.entries(summary)) {
    console.log(`${id}: all ${s.accuracy === null ? "-" : Math.round(s.accuracy * 100) + "%"} · control ${s.control === null ? "-" : Math.round(s.control * 100) + "%"} · trap ${s.trap === null ? "-" : Math.round(s.trap * 100) + "%"}`);
  }
  await Promise.all([exec.close(), plainExec.close()]);
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try {
    const norm = (p) => (process.platform === "win32" ? realpathSync(p).toLowerCase() : realpathSync(p));
    return norm(process.argv[1]) === norm(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main().catch((e) => {
    console.error(`erp-agent-bench: ${e.message}`);
    process.exitCode = 1;
  });
}
