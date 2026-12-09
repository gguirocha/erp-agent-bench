# erp-agent-bench

**Can an AI agent answer finance questions straight from an ERP, and keep
getting them right after the ERP changes?** This benchmark measures it on a
synthetic ERP full of the traps real ERPs have. Two Claude models answer 35
questions under six kinds of context, three times each.

![Correct answers by scenario and model](docs/results/comparison.svg)

## What it found

1. **The model infers structure, not policy.** From the raw schema both models
   always got the debit/credit sign right (100%), a fact the schema itself
   gives away. They almost never excluded sales to their own group or invoices
   billed now and delivered later (0%). Those are business decisions, and no
   column names them. Letting the agent query the data first (scenario F)
   improves accuracy from 25–33% to 49–57%, but leaves these rules unfixed
   (intragroup 6–22%).
2. **Partial context turns loud errors into silent ones.** With the raw schema,
   a share of the wrong answers came back as `0.00` or empty, so someone might
   notice. With a stale doc, 79–89% of the wrong answers were plausible numbers.
   With exploration, all of them were. More context made the agent more
   accurate and its mistakes harder to see.
3. **Context beats model size.** With a current one-page business-rules doc,
   the small model (Haiku) scores 100%, like the bigger one (Sonnet). Without
   it, Sonnet scores 33%. Picking a bigger model changes the result by a few
   points. Writing down the rules changes it by 67.
4. **A gold layer's value is surviving drift, not accuracy on day one.** With a
   current doc, adding certified views changes nothing (100% → 100%). When the
   doc is four features out of date, they take accuracy from 68–73% back to
   97–99%. Views are code: they are tested and change with the ERP. The doc is
   not, and does not.

## The scenarios

| Scenario | What the agent sees |
|---|---|
| **A — Raw schema** | The DDL. No explanation of codes. Where most companies start. |
| **B — Schema + semantic doc** | The DDL plus one page of what the codes and metrics mean. |
| **C — Gold layer** | The DDL, the doc and certified views that already encode the meaning. |
| **D — Stale doc** | The DDL plus the same doc as it was **before four ERP features shipped**. The agent is not told. |
| **E — Stale doc + gold** | Like D, plus the up-to-date gold views. |
| **F — Raw schema + exploration** | Like A, but the agent may run up to 5 read-only queries and see 20 rows of each before answering. |

Scenarios without the gold layer run on a database built without it, so an
exploring agent cannot find the views and read their definitions.

## Results

35 questions × 6 scenarios × 3 runs per model, seed 42, 09 Dec 2026. Full reports:
[Sonnet](docs/results/2026-12-09-sonnet-r3/README.md),
[Haiku](docs/results/2026-12-09-haiku-r3/README.md).

| Scenario | Sonnet 5.5 | Haiku 5.5 | Hard (H01–H10), Sonnet / Haiku | Silent share of wrong answers, Sonnet / Haiku |
|---|---|---|---|---|
| **A** Raw schema | 33% | 25% | 10/30 · 7/30 | 63% · 75% |
| **B** Schema + semantic doc | 100% | 100% | 30/30 · 30/30 | — |
| **C** Gold layer | 100% | 100% | 30/30 · 30/30 | — |
| **D** Stale doc | 73% | 68% | 19/30 · 15/30 | 89% · 79% |
| **E** Stale doc + gold | 99% | 97% | 29/30 · 27/30 | 0% · 67% (1 and 3 wrong) |
| **F** Raw schema + exploration | 49% | 57% | 16/30 · 18/30 | 100% · 100% |

A **silent wrong** answer is wrong but has no SQL error and is not zero or
empty, so nothing about it looks wrong. The three runs agreed closely: the
widest spread was about 9 points (Sonnet in A and in F). In F the agent ran
1.5 (Sonnet) and 2.2 (Haiku) exploratory queries per question on average.

Accuracy per trap, Sonnet / Haiku:

| Trap | A | D | F |
|---|---|---|---|
| `CANCELLED` | 0 / 0% | 7 / 4% | 22 / 26% |
| `INTRAGROUP` | 0 / 0% | 58 / 56% | 6 / 22% |
| `FUTURE_DELIVERY` | 0 / 0% | 4 / 4% | 17 / 21% |
| `RETURNS` | 22 / 0% | 33 / 0% | 56 / 56% |
| `PARTIAL_OPEN` | 13 / 13% | 100 / 92% | 17 / 38% |
| `DC_SIGN` | 100 / 100% | 100 / 100% | 100 / 100% |

B and C score 100% on every trap for both models.

Limits of these runs: two models from one family, one synthetic ERP, and the
stale doc is one constructed example of drift. Which model really answered
matters: the CLI's `haiku` alias was silently served by Sonnet on this plan.
The Haiku run therefore uses the full model id and records the served model on
every answer (all 630 were Haiku). For the Sonnet run the `sonnet` alias was
checked by hand to be served by Sonnet. The runner now refuses to start when
the served model differs from the one asked for.

## The traps

Public text-to-SQL benchmarks use clean schemas. ERPs are not clean: an invoice
paid with a supplier advance, a reversed settlement or a bank clearing date in the
next month all produce numbers that look right and are wrong. And the document
that explains them is always a few releases behind.

| Trap | What goes wrong |
|---|---|
| `CANCELLED` | Cancelled invoices still sit in the invoice table. |
| `INTRAGROUP` | Sales to your own group companies are not revenue from customers. |
| `ADVANCE_OFFSET` | An installment offset against a supplier advance is not a new payment: the advance already left the bank. |
| `NON_CASH` | Accounting adjustments and write-offs settle titles without any cash. |
| `REVERSED` | Reversed settlements and bank movements are still in the tables. |
| `CLEARING_DATE` | Money moves on the bank clearing date, which can fall in the next month. |
| `INTERNAL_TRANSFER` | Transfers between your own companies are not cash in or out for the group. |
| `DC_SIGN` | Bank amounts are always positive; the direction is a D/C flag. |
| `PARTIAL_OPEN` | A title can be partially settled; the open balance is what still stands. |
| `FUTURE_DELIVERY` | A future-delivery sale is billed once and shipped later on remittance invoices that are not revenue. |
| `RETURNS` | Sales returns are incoming invoices, not purchases, and become customer credit that settles titles without cash. |
| `SETTLE_EXTRAS` | Settlements record principal; late interest and early-payment discounts make the bank amount differ. |
| `DISCOUNTED` | Receivables discounted with a bank stay in the ledger, but the cash came earlier, from the bank. |

The last four are the "features shipped after the doc was written": scenario D's
doc does not know them, and two of its old rules became wrong ("sales = outgoing
invoices" now includes remittances; "purchases = incoming invoices" now includes
returns). They come from patterns seen in a real mid-size ERP, rebuilt with
invented data.

35 questions: 5 controls, 20 single-topic trap questions and 10 hard ones
(H01–H10) that combine several rules, as-of dates and cross-module
reconciliation. Every trap question ships with the **naive SQL** a reasonable
analyst would write, and the test suite proves the naive answer differs from the
gold answer on the generated data, so every trap really bites.

One lesson from building it: three sales questions first asked for "revenue".
With the stale doc, the agent read that as net of returns, a fair reading. They
now say "gross, before returns". Defining the metric is part of the product.

## Run it

Requires Node 20+. No database server: the ERP runs in-process on
[PGlite](https://pglite.dev) (PostgreSQL compiled to WASM).

```bash
npm install
npm test                                        # offline, no model needed
npm run bench -- --agent mock-gold              # sanity check: 100%
npm run bench -- --agent mock-naive             # sanity check: 0% on traps
npm run bench -- --agent claude:sonnet          # the real thing
npm run bench -- --agent claude:claude-haiku-5-5 --repeats 3
```

Options: `--scenarios A,B,C,D,E,F`, `--questions K01,B04`, `--repeats 3`,
`--concurrency 3`, `--seed 42`, `--timeout 20` (seconds per query),
`--out results/my-run`. Each run writes
`records.jsonl`, `summary.json`, `chart.svg` and a `README.md` report.

### The Claude agent
`--agent claude[:model]` uses the [Claude Code](https://claude.com/claude-code)
CLI installed on your machine, so it runs on **your own plan, no API key**. It is
started with no tools, no settings, hooks, skills or MCP servers, from an empty
temp folder: the model only returns text. The runner executes the SQL itself.
Before the run it asks one question and stops if the CLI answers with a
different model than requested.

## How a question is scored
1. The agent gets the scenario context and the question, and must reply with one
   `SELECT`. In scenario F it may first send up to 5 exploratory queries, each
   run the same read-only way, and sees up to 20 rows of each.
2. The SQL runs in a **read-only** transaction as a role that can only read the
   ERP tables (and the gold views, in C and E), with risky functions revoked, one
   `SELECT`/`WITH`/`VALUES` statement only, behind a planner-cost gate (`EXPLAIN`
   first). It runs in a worker thread with a wall-clock timeout; only the kept
   rows are fetched.
3. On a SQL error the agent gets **one** repair attempt with the error message —
   the same in every scenario.
4. The first column of the first row is compared with the gold answer
   (numbers to the cent, text case-insensitive). Answers lost to the harness
   (the agent never replied after retries) are reported apart, not counted wrong.

## Layout
```
src/schema.sql        synthetic ERP schema (legacy style on purpose)
src/generate.mjs      deterministic data generator (seeded, integer cents)
src/gold.sql          gold layer: certified views
scenarios/semantic.md the one-page semantic doc (scenarios B and C)
scenarios/semantic-stale.md the same doc before four features shipped (D and E)
bench/questions.mjs   questions, gold SQL, naive SQL, traps
src/db.mjs            database build (with or without gold), read-only role, SQL checks
src/executor.mjs      worker thread with timeout (sql-worker.mjs)
src/context.mjs       what each scenario shows the agent, prompts
src/runner.mjs        ask → (explore) → run → repair once → score
src/report.mjs        Markdown + SVG report
```

## Limits
- One synthetic ERP, finance slice only, PostgreSQL dialect.
- Two models from one family. Other families may behave differently.
- A different seed changes the numbers, not the traps.
- The gold answers encode business decisions (for example: a group company is
  never a "customer"; a balance "as of" a date counts a settlement reversed only
  after that date). They are written down in `scenarios/semantic.md`.

## License
MIT. All names, companies and figures are invented.
