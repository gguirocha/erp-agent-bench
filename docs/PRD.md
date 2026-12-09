# PRD — erp-agent-bench

## Problem
Companies want AI agents to answer business questions straight from their ERP.
Public text-to-SQL benchmarks use clean, generic schemas (insurance, retail).
None measures the traps that make ERP numbers "correct but wrong": invoices
settled with a supplier advance, reversed settlements, cancelled invoices,
accounting entries with no cash movement, internal clearing accounts, debit/credit
signs, settlement date vs bank clearing date.

## Goal
A reproducible benchmark that answers: **how often does an LLM agent get ERP
finance questions right, and how much does business meaning (a semantic layer or
a gold layer) change that?** Anyone can run it in minutes, with no database
server to install.

## What it contains
1. **Synthetic ERP** (deterministic, seeded): companies, branches, partners,
   invoices, payables/receivables, settlements, bank movements. 100% synthetic.
   PostgreSQL semantics through PGlite (Postgres compiled to WASM, in-process).
2. **Trap catalogue**: each trap is documented with the real-world reason it
   exists.
3. **Questions** in business language, each with a hand-written gold SQL and,
   for trap questions, the naive SQL a reasonable analyst would write. A test
   proves that naive ≠ gold on the generated data, so every trap really bites.
4. **Three scenarios** given to the same agent:
   - **A — raw schema**: DDL only, as most companies start.
   - **B — schema + semantic doc**: a short document of what things mean.
   - **C — gold layer**: certified views that encode the meaning, plus the doc.
5. **Runner**: asks the agent for one SQL query per question, runs it in a
   read-only transaction with a timeout, allows one repair on SQL error, and
   compares the result with gold (numeric tolerance 0.01).
6. **Report**: Markdown + SVG chart, accuracy per scenario and per trap.

## Agent
Default: the local `claude` CLI (the person's own plan, no API key), spawned
with no tools, from an empty folder, with no settings loaded. The model only
returns text; the runner executes the SQL. A `mock` agent (naive/gold SQL) makes
tests and CI run with no model at all.

## Out of scope (v1)
Multi-turn exploration tools for the agent, other vendors' models (pluggable
later), Oracle dialect.

## Acceptance
- `npm test` green offline; every trap question has naive ≠ gold.
- `npm run bench -- --agent mock-gold` scores 100%, `mock-naive` scores 0% on
  trap questions.
- One real run with Claude produces the report.
- Nothing from any real company: names, schemas and numbers are invented.
