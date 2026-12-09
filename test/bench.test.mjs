import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { generate, insertStatements } from "../src/generate.mjs";
import { createDb, runReadOnly, checkSql, sqlSkeleton } from "../src/db.mjs";
import { workerExecutor, inProcessExecutor } from "../src/executor.mjs";
import { QUESTIONS, TRAPS } from "../bench/questions.mjs";
import { scenarioContext, questionPrompt, extractSql, extractExplore, stripComments, resultJson } from "../src/context.mjs";
import { runBench, summarize, isCorrect, goldAnswers, firstCell, isSilentWrong } from "../src/runner.mjs";
import { mockAgent, claudeAgent, modelMatches, verifyModel } from "../src/agents.mjs";
import { markdownReport, svgChart } from "../src/report.mjs";
import { parseArgs } from "../bin/bench.mjs";

let db;
let plainDb;
before(async () => {
  db = await createDb({ seed: 42 });
  plainDb = await createDb({ seed: 42, gold: false });
});
after(async () => {
  await db.close();
  await plainDb.close();
});

// --- data ------------------------------------------------------------------
test("generation is deterministic and seed-dependent", () => {
  const a = JSON.stringify(generate(42));
  assert.equal(a, JSON.stringify(generate(42)));
  assert.notEqual(a, JSON.stringify(generate(7)));
});

test("every trap really exists in the data", async () => {
  const count = async (sql) => Number(firstCell(await runReadOnly(db, sql)));
  assert.ok((await count(`SELECT count(*) FROM invoice WHERE status = 'C'`)) > 0, "cancelled invoices");
  assert.ok((await count(`SELECT count(*) FROM invoice i JOIN partner p USING (partner_id) WHERE p.partner_type = 'G'`)) > 0, "intra-group sales");
  assert.ok((await count(`SELECT count(*) FROM ap_settle WHERE routine = 146 AND bank_mov_id IS NULL AND adv_title_id IS NOT NULL`)) > 0, "advance offsets");
  assert.ok((await count(`SELECT count(*) FROM ap_settle WHERE routine = 109`)) > 0, "AP adjustments");
  assert.ok((await count(`SELECT count(*) FROM ar_settle WHERE routine = 209`)) > 0, "AR write-offs");
  assert.ok((await count(`SELECT count(*) FROM ap_settle WHERE reversed_on IS NOT NULL`)) > 0, "AP reversals");
  assert.ok((await count(`SELECT count(*) FROM ar_settle WHERE reversed_on IS NOT NULL`)) > 0, "AR reversals");
  assert.ok((await count(`SELECT count(*) FROM bank_mov WHERE mov_type = 'TRF'`)) > 0, "transfers");
  assert.ok((await count(`SELECT count(*) FROM ap_settle s JOIN bank_mov m ON m.mov_id = s.bank_mov_id WHERE date_trunc('month', s.settle_date) <> date_trunc('month', m.mov_date)`)) > 0, "clearing in next month");
  assert.ok((await count(`SELECT count(*) FROM invoice WHERE inv_kind = 'R' AND status = 'N'`)) > 0, "remittances");
  assert.ok((await count(`SELECT count(*) FROM invoice WHERE inv_kind = 'R' AND status = 'C'`)) > 0, "cancelled remittances");
  assert.ok((await count(`SELECT count(*) FROM invoice WHERE inv_kind = 'D'`)) > 0, "sales returns");
  assert.ok((await count(`SELECT count(*) FROM ar_settle WHERE routine = 236 AND credit_id IS NOT NULL`)) > 0, "credit offsets");
  assert.ok((await count(`SELECT count(*) FROM ar_settle WHERE interest_amount > 0`)) > 0, "interest");
  assert.ok((await count(`SELECT count(*) FROM ar_settle WHERE discount_amount > 0`)) > 0, "early-payment discounts");
  assert.ok((await count(`SELECT count(*) FROM ar_title WHERE collection = 'DSC'`)) > 0, "discounted titles");
  assert.ok((await count(`SELECT count(*) FROM ar_settle WHERE routine = 210 AND bank_mov_id IS NULL`)) > 0, "bank-collected titles");
});

test("integrity: installments add up and every bank-linked settlement matches its movement", async () => {
  const bad = await runReadOnly(db, `SELECT count(*) FROM (SELECT i.invoice_id FROM invoice i JOIN ar_title t ON t.invoice_id = i.invoice_id GROUP BY i.invoice_id, i.gross_amount HAVING sum(t.amount) <> i.gross_amount) x`);
  assert.equal(Number(firstCell(bad)), 0);
  const mism = await runReadOnly(db, `SELECT count(*) FROM ap_settle s JOIN bank_mov m ON m.mov_id = s.bank_mov_id WHERE s.amount <> m.amount`);
  assert.equal(Number(firstCell(mism)), 0);
  // AR: the bank receives principal + interest - discount.
  const arMism = await runReadOnly(db, `SELECT count(*) FROM ar_settle s JOIN bank_mov m ON m.mov_id = s.bank_mov_id WHERE s.amount + s.interest_amount - s.discount_amount <> m.amount`);
  assert.equal(Number(firstCell(arMism)), 0);
  // A title is never settled beyond its amount, and a credit never used beyond its amount.
  const over = await runReadOnly(db, `SELECT count(*) FROM (SELECT t.title_id FROM ar_title t JOIN ar_settle s ON s.title_id = t.title_id WHERE s.reversed_on IS NULL GROUP BY t.title_id, t.amount HAVING sum(s.amount) > t.amount) x`);
  assert.equal(Number(firstCell(over)), 0);
  const overCredit = await runReadOnly(db, `SELECT count(*) FROM gold.customer_credit_balance WHERE unused_amount < 0`);
  assert.equal(Number(firstCell(overCredit)), 0);
  // Remittances never ship more than was billed.
  const overShip = await runReadOnly(db, `SELECT count(*) FROM gold.delivery_backlog WHERE undelivered_amount < 0`);
  assert.equal(Number(firstCell(overShip)), 0);
  const late = await runReadOnly(db, `SELECT count(*) FROM bank_mov WHERE mov_date > '2026-12-31'`);
  assert.equal(Number(firstCell(late)), 0);
});

test("insert statements escape quotes", () => {
  const [stmt] = insertStatements({ company: [{ company_id: 1, company_name: "O'Hara" }], branch: [], partner: [], invoice: [], bank_account: [], bank_mov: [], ap_title: [], ap_settle: [], ar_title: [], ar_settle: [] });
  assert.match(stmt, /'O''Hara'/);
});

// --- questions ---------------------------------------------------------------
test("questions are well formed and use only known traps", () => {
  const ids = new Set();
  for (const q of QUESTIONS) {
    assert.ok(!ids.has(q.id), `duplicate ${q.id}`);
    ids.add(q.id);
    assert.ok(["number", "text"].includes(q.shape), q.id);
    for (const t of q.traps) assert.ok(TRAPS[t], `${q.id}: unknown trap ${t}`);
    assert.equal(Boolean(q.naive), q.traps.length > 0, `${q.id}: trap questions need naive SQL, controls must not have it`);
  }
});

test("every gold answer exists, and every naive answer differs from it", async () => {
  const gold = await goldAnswers(db, QUESTIONS);
  for (const q of QUESTIONS) {
    assert.notEqual(gold[q.id], null, `${q.id} gold is null`);
    if (!q.naive) continue;
    const naive = firstCell(await runReadOnly(db, q.naive));
    assert.equal(isCorrect(q.shape, naive, gold[q.id]), false, `${q.id}: naive SQL gives the gold answer, so the trap does not bite`);
  }
});

test("gold views agree with the hand-written gold SQL", async () => {
  const pairs = [
    ["K01", `SELECT sum(cash_out) FROM gold.cash_movement WHERE mov_date >= '2026-10-01' AND mov_date < '2026-11-01'`],
    ["K02", `SELECT sum(amount) FROM gold.supplier_payment WHERE mov_date >= '2026-07-01' AND mov_date < '2026-08-01'`],
    ["K03", `SELECT sum(amount) FROM gold.customer_receipt WHERE mov_date >= '2026-05-01' AND mov_date < '2026-06-01'`],
    ["S01", `SELECT sum(amount) FROM gold.sale WHERE issue_date >= '2026-03-01' AND issue_date < '2026-04-01'`],
    ["B01", `SELECT sum(open_amount) FROM gold.ar_title_balance WHERE open_amount > 0.01 AND NOT is_intragroup`],
    ["B02", `SELECT sum(open_amount) FROM gold.ar_title_balance WHERE open_amount > 0.01 AND NOT is_intragroup AND due_date < '2026-12-31'`],
    ["B03", `SELECT count(*) FROM gold.ar_title_balance WHERE open_amount > 0.01 AND NOT is_intragroup AND due_date < date '2026-12-31' - 60`],
    ["B06", `SELECT sum(open) FROM (SELECT b.amount - coalesce(sum(h.amount) FILTER (WHERE h.settle_date <= '2026-06-30'
               AND (h.reversed_on IS NULL OR h.reversed_on > '2026-06-30')), 0) AS open
             FROM gold.ar_title_balance b LEFT JOIN gold.ar_settlement_history h ON h.title_id = b.title_id
             WHERE NOT b.is_intragroup AND b.due_date < '2026-06-30' GROUP BY b.title_id, b.amount) x WHERE open > 0.01`],
    ["B07", `SELECT sum(amount) FROM gold.ar_settlement WHERE kind = 'WRITE_OFF'`],
    ["S05b", `SELECT sum(amount) FROM gold.purchase`],
    ["H01", `SELECT (SELECT sum(amount) FROM gold.sale WHERE NOT is_intragroup AND issue_date >= '2026-07-01' AND issue_date < '2026-10-01')
                  - (SELECT sum(amount) FROM gold.sale_return WHERE issue_date >= '2026-07-01' AND issue_date < '2026-10-01')`],
    ["H02", `SELECT sum(undelivered_amount) FROM gold.delivery_backlog`],
    ["H03", `SELECT sum(interest_amount) FROM gold.customer_receipt`],
    ["H04", `SELECT sum(principal_amount) FROM gold.customer_receipt WHERE mov_date >= '2026-04-01' AND mov_date < '2026-07-01'`],
    ["H05", `SELECT sum(open_amount) FROM gold.ar_title_balance WHERE open_amount > 0.01 AND NOT is_intragroup AND NOT is_discounted`],
    ["H06", `SELECT sum(cash_in) FROM gold.cash_movement WHERE mov_type = 'DSC'`],
    ["H07", `SELECT sum(unused_amount) FROM gold.customer_credit_balance`],
    ["S02", `SELECT sum(s.amount) FROM gold.sale s JOIN branch b ON b.branch_id = s.branch_id
             WHERE b.branch_name = 'AI-CAMPINAS' AND NOT s.is_intragroup AND s.issue_date >= '2026-04-01' AND s.issue_date < '2026-07-01'`],
    ["S05", `SELECT sum(amount) FROM gold.purchase`],
    ["K04", `SELECT sum(cash_in - cash_out) FROM gold.cash_movement`],
    ["K08", `SELECT sum(amount) FROM gold.supplier_payment WHERE title_type = 'ADV' AND mov_date >= '2026-03-01' AND mov_date < '2026-04-01'`],
    ["B05", `SELECT sum(open_amount) FROM gold.ap_title_balance WHERE open_amount > 0.01`],
  ];
  const gold = await goldAnswers(db, QUESTIONS);
  gold.S05b = gold.S05;
  for (const [id, sql] of pairs) assert.ok(isCorrect("number", firstCell(await runReadOnly(db, sql)), gold[id]), id);
  const k07 = `SELECT partner_name FROM gold.supplier_payment WHERE mov_date >= '2026-06-01' AND mov_date < '2026-07-01'
               GROUP BY partner_name ORDER BY sum(amount) DESC LIMIT 1`;
  assert.ok(isCorrect("text", firstCell(await runReadOnly(db, k07)), gold.K07), "K07");
});

test("no customer receipt or customer receivable comes from a group company", async () => {
  const n = async (sql) => Number(firstCell(await runReadOnly(db, sql)));
  assert.equal(await n(`SELECT count(*) FROM bank_mov m JOIN ar_settle s ON s.bank_mov_id = m.mov_id JOIN ar_title t ON t.title_id = s.title_id
                        JOIN partner p ON p.partner_id = t.partner_id WHERE p.partner_type = 'G' AND m.mov_type <> 'TRF'`), 0);
  assert.equal(await n(`SELECT count(*) FROM gold.customer_receipt r JOIN partner p ON p.partner_id = r.partner_id WHERE p.partner_type = 'G'`), 0);
  // Every intra-group receipt is a balanced TRF pair, so group cash in/out is unchanged.
  assert.ok((await n(`SELECT count(*) FROM bank_mov WHERE mov_type = 'TRF' AND history LIKE 'TRANSF INTERCOMPANY%'`)) > 0);
  assert.equal(await n(`SELECT sum(CASE WHEN dc = 'C' THEN amount ELSE -amount END) FROM bank_mov WHERE mov_type = 'TRF'`), 0);
});

// --- execution safety ----------------------------------------------------------
test("agent SQL runs read-only, single statement, behind a cost gate", async () => {
  assert.match((await runReadOnly(db, "DELETE FROM invoice")).error, /only a read query/);
  // Writes hidden inside a read query are stopped by the read-only transaction.
  assert.match((await runReadOnly(db, "WITH x AS (DELETE FROM invoice RETURNING 1) SELECT count(*) FROM x")).error, /read-only|permission denied/);
  assert.match((await runReadOnly(db, "SELECT 1; DROP TABLE invoice")).error, /one statement/);
  assert.match((await runReadOnly(db, "SELECT pg_sleep(2)")).error, /not allowed/);
  assert.match((await runReadOnly(db, "SELECT count(*) FROM bank_mov a, bank_mov b, bank_mov c")).error, /too expensive/);
  // Every gold query stays well under the gate.
  for (const q of QUESTIONS) assert.equal((await runReadOnly(db, q.gold)).ok, true, q.id);
  assert.equal((await runReadOnly(db, "")).ok, false);
  assert.equal(Number(firstCell(await runReadOnly(db, "SELECT count(*) FROM invoice"))) > 0, true);
});

test("statement checks ignore comments and strings, and reject anything but a read query", async () => {
  const skel = sqlSkeleton("select ';' -- ;\n /* ; /* ; */ */ $$;$$ $t$;$t$ \"a;b\"");
  assert.equal(skel.replace(/\s+/g, " ").trim(), "select '' '' '' q");
  assert.equal(checkSql("select ';' as x;").sql, "select ';' as x");
  assert.equal(checkSql("select 1 -- trailing ; in a comment").sql, "select 1 -- trailing ; in a comment");
  assert.ok(checkSql("(SELECT 1)").sql);
  assert.ok(checkSql("VALUES (1)").sql);
  for (const bad of ["COMMIT", "DO $x$ BEGIN END $x$", "COPY invoice TO STDOUT", "SET ROLE postgres", "RESET ROLE", "ANALYZE invoice", "/* SELECT */ DELETE FROM invoice"]) {
    assert.match(checkSql(bad).error, /only a read query/, bad);
  }
  assert.match(checkSql("SELECT 1; COMMIT").error, /one statement/);
  assert.match(checkSql('SELECT "pg_sleep"(1)').error, /not allowed/);
  assert.match(checkSql("SELECT pg_catalog.set_config('role', 'none', true)").error, /not allowed/);
  // E'' strings escape with a backslash, and $ inside a name is not a dollar quote.
  assert.match(checkSql(String.raw`select E'\'' ; drop table company`).error, /one statement/);
  assert.match(checkSql("select 1 as a$b$ ; drop table company ; select 2 as c$b$").error, /one statement/);
  assert.match(checkSql(String.raw`select E'\'' , pg_sleep(1) , ''`).error, /not allowed/);
  assert.ok(checkSql(String.raw`select E'it\'s; fine'`).sql);
});

test("a huge result is never built: only the kept rows are fetched", async () => {
  const t0 = Date.now();
  const r = await runReadOnly(db, "SELECT g, repeat('x', 50) FROM generate_series(1, 20000000) g", { maxRows: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.rows.length, 5);
  assert.ok(Date.now() - t0 < 5000, "fetching 5 rows must not scan 20M");
  const v = await runReadOnly(db, "VALUES (2), (1) ORDER BY 1");
  assert.deepEqual(v.rows, [[1], [2]]);
});

test("a database worker that cannot start gives an infra error, not a crash or a hang", { timeout: 60_000 }, async () => {
  for (const f of ["worker-exit.mjs", "worker-throw.mjs"]) {
    const exec = workerExecutor({ workerUrl: new URL(`./fixtures/${f}`, import.meta.url), startupTimeoutMs: 10_000 });
    const r = await exec.run("SELECT 1");
    assert.equal(r.ok, false, f);
    assert.equal(r.infra, true, f);
    await exec.close();
  }
});

test("the agent role cannot escape, stall or read the server", async () => {
  assert.equal(firstCell(await runReadOnly(db, "SELECT current_user")), "bench_ro");
  assert.match((await runReadOnly(db, "SELECT pg_advisory_lock(1)")).error, /permission denied/);
  assert.match((await runReadOnly(db, "SELECT count(*) FROM pg_ls_waldir()")).error, /permission denied/);
  // The role ends with the transaction: the owner session is untouched.
  assert.equal((await db.query("SELECT current_user AS u")).rows[0].u, "postgres");
});

test("the worker executor stops a runaway query and keeps working", { timeout: 120_000 }, async () => {
  const exec = workerExecutor({ seed: 42, timeoutMs: 3000 });
  try {
    const ok = await exec.run("SELECT count(*) FROM invoice");
    assert.equal(ok.ok, true);
    // Cheap to plan, never ends: only a wall-clock timeout can stop it.
    const slow = await exec.run("WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r) SELECT count(*) FROM r");
    assert.equal(slow.ok, false);
    assert.equal(slow.timeout, true);
    assert.match(slow.error, /timed out/);
    const after = await exec.run("SELECT count(*) FROM invoice");
    assert.deepEqual(after.rows, ok.rows);
    // Queries queued before close() still run.
    const queued = [exec.run("SELECT 1"), exec.run("SELECT 2")];
    await exec.close();
    assert.deepEqual((await Promise.all(queued)).map((r) => r.rows[0][0]), [1, 2]);
  } finally {
    await exec.close();
  }
});

// --- prompts -------------------------------------------------------------------
test("scenario A hides code meanings; B and C reveal them; only C and E have gold views", () => {
  const A = scenarioContext("A");
  const B = scenarioContext("B");
  const C = scenarioContext("C");
  const D = scenarioContext("D");
  const E = scenarioContext("E");
  // D and E carry the stale doc: same basics, none of the later features, and no hint that it is stale.
  assert.match(D, /offset against an advance/);
  assert.ok(!D.includes("inv_kind IN") && !D.includes("remittance") && !D.includes("Frozen"), "stale doc must not know the new rules");
  assert.match(B, /remittance/);
  assert.ok(!D.includes("gold.") && E.includes("CREATE VIEW gold.delivery_backlog"));
  assert.ok(!A.includes("-- C, S, G") && !A.includes("advance"), "A must not explain codes");
  assert.match(B, /offset against an advance/);
  assert.ok(!B.includes("gold."));
  assert.match(C, /CREATE VIEW gold\.cash_movement/);
  assert.equal(stripComments("a -- x\n\nb"), "a\nb");
  assert.match(questionPrompt("A", QUESTIONS[0]), /```sql code block/);
});

test("SQL is extracted from the last sql block", () => {
  assert.equal(extractSql("x\n```sql\nSELECT 1\n```\ntext\n```sql\nSELECT 2;\n```"), "SELECT 2;");
  assert.equal(extractSql("SELECT 3"), "SELECT 3");
  assert.equal(extractSql("```sql SELECT 4```"), "SELECT 4");
});

test("scoring tolerances", () => {
  assert.ok(isCorrect("number", "100.004", "100.00"));
  assert.ok(isCorrect("number", "100.01", "100.00"));
  assert.ok(!isCorrect("number", "100.02", "100.00"));
  assert.ok(isCorrect("number", "123456789.12", "123456789.13"));
  assert.ok(!isCorrect("number", "abc", "1"));
  assert.ok(isCorrect("number", 3, "3"));
  assert.ok(isCorrect("text", " recife ", "Recife"));
  assert.ok(!isCorrect("number", null, "1"));
});

// --- runner --------------------------------------------------------------------
test("mock-gold scores 100%, mock-naive 0% on traps and 100% on controls", async () => {
  const traps = Object.keys(TRAPS);
  const g = summarize(await runBench({ db, plainDb, agent: mockAgent("gold"), questions: QUESTIONS, scenarios: ["A"] }), QUESTIONS, traps);
  assert.equal(g.A.accuracy, 1);
  const n = summarize(await runBench({ db, plainDb, agent: mockAgent("naive"), questions: QUESTIONS, scenarios: ["A"] }), QUESTIONS, traps);
  assert.equal(n.A.trap, 0);
  assert.equal(n.A.control, 1);
});

test("a failing query gets exactly one repair attempt", async () => {
  let calls = 0;
  const agent = { name: "flaky", ask: async () => (++calls === 1 ? { ok: true, text: "```sql\nSELECT nope FROM nowhere\n```" } : { ok: true, text: "```sql\nSELECT 3\n```" }) };
  const [rec] = await runBench({ db, plainDb, agent, questions: [QUESTIONS[0]], scenarios: ["A"] });
  assert.equal(rec.attempts, 2);
  assert.equal(rec.correct, true);
  const [bad] = await runBench({ db, plainDb, agent: { name: "bad", ask: async () => ({ ok: true, text: "SELECT nope" }) }, questions: [QUESTIONS[0]], scenarios: ["B"] });
  assert.equal(bad.attempts, 2);
  assert.ok(bad.error);
  assert.equal(bad.infra, false);
});

test("an agent that never answers is retried, then counted apart from accuracy", async () => {
  let calls = 0;
  const flaky = { name: "flaky", ask: async () => (++calls < 3 ? { ok: false, error: "rate limited" } : { ok: true, text: "```sql\nSELECT 3\n```" }) };
  const [rec] = await runBench({ db, plainDb, agent: flaky, questions: [QUESTIONS[0]], scenarios: ["A"], backoffMs: 1 });
  assert.equal(calls, 3);
  assert.equal(rec.correct, true);
  const dead = { name: "dead", ask: async () => ({ ok: false, error: "down" }) };
  const recs = await runBench({ db, plainDb, agent: dead, questions: QUESTIONS.slice(0, 2), scenarios: ["A"], backoffMs: 1 });
  assert.ok(recs.every((r) => r.infra));
  const sum = summarize(recs, QUESTIONS, Object.keys(TRAPS));
  assert.equal(sum.A.accuracy, null);
  assert.equal(sum.A.infraErrors, 2);
  const svg = svgChart(sum);
  assert.ok(!svg.includes("NaN"));
  assert.match(svg, /—/);
});

test("runBench accepts an executor", async () => {
  const recs = await runBench({ exec: inProcessExecutor(db), plainExec: inProcessExecutor(plainDb), agent: mockAgent("gold"), questions: QUESTIONS.slice(0, 3), scenarios: ["C"] });
  assert.ok(recs.every((r) => r.correct));
});

test("report and chart render", async () => {
  const recs = await runBench({ db, plainDb, agent: mockAgent("naive"), questions: QUESTIONS.slice(0, 6), scenarios: ["A", "C"] });
  const summary = summarize(recs, QUESTIONS.slice(0, 6), Object.keys(TRAPS));
  const md = markdownReport({ agentName: "mock", seed: 42, repeats: 1, summary, records: recs, questions: QUESTIONS.slice(0, 6), traps: TRAPS });
  assert.match(md, /\| \*\*A\*\* Raw schema/);
  const svg = svgChart(summary);
  assert.match(svg, /^<svg/);
  assert.ok(!svg.includes("NaN"));
});

// --- agent process -------------------------------------------------------------
function fakeSpawn(stdout, capture) {
  return (cmd, args, opts) => {
    Object.assign(capture, { cmd, args, opts });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), {
      end: (data) => {
        capture.stdin = data;
        setImmediate(() => {
          child.stdout.emit("data", stdout);
          child.emit("close", 0);
        });
      },
    });
    child.kill = () => {};
    return child;
  };
}

test("claude agent: no tools, no settings, no shell, prompt on stdin", async () => {
  const capture = {};
  const agent = claudeAgent({ command: "claude.exe", spawnImpl: fakeSpawn(JSON.stringify({ result: "```sql\nSELECT 1\n```" }), capture) });
  const r = await agent.ask("PROMPT");
  assert.equal(r.ok, true);
  assert.equal(capture.opts.shell, false);
  assert.ok(capture.opts.cwd);
  for (const flag of ["--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"]) assert.ok(capture.args.includes(flag), flag);
  assert.equal(capture.args[capture.args.indexOf("--tools") + 1], "");
  assert.equal(capture.args[capture.args.indexOf("--setting-sources") + 1], "");
  assert.equal(capture.stdin, "PROMPT");
  assert.throws(() => claudeAgent({ model: "x; rm -rf /", command: "c" }), /invalid model/);
});

test("cli arguments", () => {
  assert.deepEqual(parseArgs(["--agent", "mock-gold", "--scenarios", "a,c", "--repeats", "2"]).scenarios, ["A", "C"]);
  assert.throws(() => parseArgs(["--scenarios", "Z"]), /unknown scenario/);
  assert.throws(() => parseArgs(["--repeats", "0"]), /integer/);
  assert.throws(() => parseArgs(["--agent"]), /needs a value/);
  assert.deepEqual(parseArgs(["--scenarios", "A,a,C"]).scenarios, ["A", "C"]);
  assert.throws(() => parseArgs(["--questions", "K01,X99"]), /unknown question\(s\): X99/);
  assert.deepEqual(parseArgs(["--questions", "k01,K01"]).questions, ["K01"]);
  assert.equal(parseArgs(["--timeout", "5"]).timeout, 5);
});

// --- exploration and silent errors --------------------------------------------
test("scenario F: the agent explores read-only, sees the rows, then answers", async () => {
  const prompts = [];
  let call = 0;
  const agent = {
    name: "explorer",
    ask: async (prompt) => {
      prompts.push(prompt);
      call++;
      if (call === 1) return { ok: true, text: "```explore\nSELECT DISTINCT status FROM invoice ORDER BY 1\n```" };
      if (call === 2) return { ok: true, text: "```explore\nDELETE FROM invoice\n```" };
      return { ok: true, text: "```sql\nSELECT count(*) FROM branch WHERE company_id = 1\n```" };
    },
  };
  const [rec] = await runBench({ db, plainDb, agent, questions: [QUESTIONS[0]], scenarios: ["F"] });
  assert.equal(rec.explored, 2);
  assert.equal(rec.correct, true);
  assert.match(prompts[0], /```explore code block/);
  assert.ok(!prompts[0].includes("offset against an advance"), "F has no semantic doc");
  assert.match(prompts[1], /"rows":\[\["C"\],\["N"\]\]/);
  assert.match(prompts[2], /Error: only a read query/);
  assert.equal(firstCell(await runReadOnly(db, "SELECT count(*) FROM invoice")) > 0, true, "exploration wrote nothing");
});

test("exploration stops at the limit, and an agent that keeps exploring gets no answer", async () => {
  let calls = 0;
  const agent = { name: "curious", ask: async () => (calls++, { ok: true, text: "```explore\nSELECT 1\n```" }) };
  const [rec] = await runBench({ db, plainDb, agent, questions: [QUESTIONS[0]], scenarios: ["F"] });
  assert.equal(rec.explored, 5);
  assert.equal(calls, 7); // first reply, one after each of the 5 explorations, one forced final
  assert.equal(rec.correct, false);
  assert.match(rec.error, /no final answer/);
});

test("extractExplore only returns a probe when there is no final answer", () => {
  assert.equal(extractExplore("```explore\nSELECT 1\n```"), "SELECT 1");
  assert.equal(extractExplore("```explore\nSELECT 1\n```\n```sql\nSELECT 2\n```"), null);
  assert.equal(extractExplore("```sql\nSELECT 2\n```"), null);
  assert.equal(extractSql("```explore\nSELECT 1\n```\n```sql\nSELECT 2\n```"), "SELECT 2");
});

test("silent wrong answers: no error, not empty, not zero", () => {
  const base = { correct: false, error: null, infra: false };
  assert.equal(isSilentWrong({ ...base, answer: "123.45" }), true);
  assert.equal(isSilentWrong({ ...base, answer: "Acme Ltda." }), true);
  assert.equal(isSilentWrong({ ...base, answer: "0.00" }), false);
  assert.equal(isSilentWrong({ ...base, answer: null }), false);
  assert.equal(isSilentWrong({ ...base, answer: "5", error: "boom" }), false);
  assert.equal(isSilentWrong({ ...base, answer: "5", correct: true }), false);
  const sum = summarize(
    [
      { scenario: "A", question: "C01", correct: false, answer: "7", error: null },
      { scenario: "A", question: "C02", correct: false, answer: "0", error: null },
      { scenario: "A", question: "C03", correct: true, answer: "Recife", error: null },
    ],
    QUESTIONS,
    Object.keys(TRAPS),
  );
  assert.equal(sum.A.wrong, 2);
  assert.equal(sum.A.silent, 1);
  assert.equal(sum.A.silentShare, 0.5);
  assert.match(markdownReport({ agentName: "x", seed: 1, repeats: 1, summary: sum, records: [], questions: [], traps: TRAPS }), /Silent wrong/);
});

test("scenarios without gold run on a database where the gold layer does not exist", async () => {
  assert.equal(firstCell(await runReadOnly(plainDb, "SELECT count(*) FROM pg_views WHERE schemaname = 'gold'")), 0);
  assert.equal(firstCell(await runReadOnly(plainDb, "SELECT count(*) FROM pg_namespace WHERE nspname = 'gold'")), 0);
  assert.ok(Number(firstCell(await runReadOnly(db, "SELECT count(*) FROM pg_views WHERE schemaname = 'gold'"))) > 0);
  // Same data in both.
  assert.deepEqual((await runReadOnly(plainDb, "SELECT count(*), sum(amount) FROM bank_mov")).rows, (await runReadOnly(db, "SELECT count(*), sum(amount) FROM bank_mov")).rows);
  // An agent in A or F that tries the gold views gets an error, in C it works.
  const agent = { name: "peek", ask: async () => ({ ok: true, text: "```sql\nSELECT count(*) FROM gold.sale\n```" }) };
  const recs = await runBench({ db, plainDb, agent, questions: [QUESTIONS[0]], scenarios: ["A", "C", "F"] });
  const by = Object.fromEntries(recs.map((r) => [r.scenario, r]));
  assert.match(by.A.error, /gold/);
  assert.match(by.F.error, /gold/);
  assert.equal(by.C.error, null);
  // And the runner refuses to run a no-gold scenario without the no-gold database.
  await assert.rejects(runBench({ db, agent, questions: [QUESTIONS[0]], scenarios: ["A"] }), /without the gold schema/);
});

test("the run refuses to start when the CLI serves another model than asked", async () => {
  assert.ok(modelMatches("sonnet", ["claude-sonnet-5-5"]));
  assert.ok(modelMatches("claude-haiku-5-5", ["claude-haiku-5-5"]));
  assert.ok(!modelMatches("haiku", ["claude-sonnet-5-5"]), "an alias that falls back must be caught");
  assert.ok(!modelMatches("haiku", []));
  assert.ok(modelMatches("claude-sonnet-5-5", ["claude-sonnet-5-5-20261201"]), "dated id of the same model");
  assert.ok(modelMatches("sonnet[1m]", ["claude-sonnet-5-5"]));
  assert.ok(!modelMatches("claude-sonnet-5-5", ["claude-sonnet-5-55"]));
  const fallback = { name: "claude:haiku", model: "haiku", ask: async () => ({ ok: true, text: "ok", models: ["claude-sonnet-5-5"] }) };
  await assert.rejects(verifyModel(fallback), /asked for model "haiku" but the CLI answered with claude-sonnet-5-5/);
  const right = { name: "claude:claude-haiku-5-5", model: "claude-haiku-5-5", ask: async () => ({ ok: true, text: "ok", models: ["claude-haiku-5-5"] }) };
  assert.deepEqual(await verifyModel(right), ["claude-haiku-5-5"]);
  assert.equal(await verifyModel(mockAgent("gold")), null);
});

test("exploration results are whole rows of valid JSON", () => {
  assert.equal(resultJson(["a"], []), '{"columns":["a"],"rows":[]}');
  const wide = Array.from({ length: 20 }, (_, i) => [i, "x".repeat(400)]);
  const out = resultJson(["n", "s"], wide);
  const j = JSON.parse(out);
  assert.ok(out.length <= 3000);
  assert.equal(j.rows.length + j.more_rows_not_shown, 20);
});
