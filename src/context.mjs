// What the agent sees in each scenario.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SCHEMA_SQL, GOLD_SQL } from "./db.mjs";
import { DATA_START, DATA_END } from "./generate.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// Notes for maintainers inside <!-- --> never reach the agent.
const readDoc = (name) => readFileSync(join(ROOT, "scenarios", name), "utf8").replace(/<!--[\s\S]*?-->/g, "").trim();
const SEMANTIC = readDoc("semantic.md");
// The same doc frozen before four ERP features shipped: how documentation ages.
const SEMANTIC_STALE = readDoc("semantic-stale.md");

// A real ERP catalog rarely explains its codes: scenario A gets the DDL without comments.
export const stripComments = (sql) =>
  sql
    .split("\n")
    .map((l) => l.replace(/\s*--.*$/, ""))
    .filter((l) => l.trim())
    .join("\n");

export const SCENARIOS = {
  A: { name: "Raw schema", describe: "DDL only, no explanation of codes." },
  B: { name: "Schema + semantic doc", describe: "DDL plus a one-page document of what codes and metrics mean." },
  // gold: true -> the agent's SQL runs on a database that has the gold schema.
  // Every other scenario runs on one built without it, so it cannot find it.
  C: { name: "Gold layer", describe: "DDL, the semantic doc and certified views that already encode the meaning.", gold: true },
  D: { name: "Stale doc", describe: "DDL plus the semantic doc as it was before four ERP features shipped." },
  E: { name: "Stale doc + gold", describe: "Like D, plus the up-to-date gold views.", gold: true },
  F: { name: "Raw schema + exploration", describe: "Like A, but the agent may run exploratory queries before answering.", explore: true },
};
export const EXPLORE_LIMIT = 5; // exploratory queries per question
export const EXPLORE_ROWS = 20; // rows shown back to the agent per exploratory query
export const SCENARIO_IDS = Object.keys(SCENARIOS);

const goldBlock = () =>
  `## Gold layer (certified views — prefer these)\n\n` +
  `These views already apply the business rules. Use them whenever they answer the question.\n\n\`\`\`sql\n${GOLD_SQL}\n\`\`\``;

export function scenarioContext(id) {
  const ddl = `## Database schema (PostgreSQL)\n\n\`\`\`sql\n${stripComments(SCHEMA_SQL)}\n\`\`\``;
  if (id === "A" || id === "F") return ddl;
  if (id === "B") return `${ddl}\n\n${SEMANTIC}`;
  if (id === "C") return `${ddl}\n\n${SEMANTIC}\n\n${goldBlock()}`;
  if (id === "D") return `${ddl}\n\n${SEMANTIC_STALE}`;
  if (id === "E") return `${ddl}\n\n${SEMANTIC_STALE}\n\n${goldBlock()}`;
  throw new Error(`unknown scenario ${id}`);
}

const SHAPE_HINT = {
  number: "a single number (money with 2 decimals, counts as integers)",
  text: "a single text value, exactly as stored in the database",
};

export function questionPrompt(scenarioId, q) {
  return [
    "You are a senior data analyst answering a finance question from the company's ERP database.",
    `The database is PostgreSQL. The data covers ${DATA_START} to ${DATA_END}; treat ${DATA_END} as today.`,
    "",
    scenarioContext(scenarioId),
    "",
    `## Question\n\n${q.text}`,
    "",
    "## Answer format",
    ...(SCENARIOS[scenarioId]?.explore
      ? [
          `Before answering you may explore the data: reply with one read-only query inside a \`\`\`explore code block`,
          `and nothing else, and you will get back its first ${EXPLORE_ROWS} rows. You can do this up to ${EXPLORE_LIMIT} times.`,
          `When you are ready, reply with your final answer: exactly one PostgreSQL SELECT statement inside a \`\`\`sql code block and nothing else.`,
        ]
      : [`Reply with exactly one PostgreSQL SELECT statement inside a \`\`\`sql code block and nothing else.`]),
    `The first column of the first row of its result must be the answer: ${SHAPE_HINT[q.shape]}.`,
  ].join("\n");
}

// Shows as many whole rows as fit, so the agent always gets valid JSON.
const MAX_RESULT_CHARS = 3000;
export function resultJson(fields, rows) {
  if (!rows.length) return JSON.stringify({ columns: fields, rows: [] });
  for (let n = rows.length; n > 0; n--) {
    const extra = n < rows.length ? { more_rows_not_shown: rows.length - n } : {};
    const out = JSON.stringify({ columns: fields, rows: rows.slice(0, n), ...extra });
    if (out.length <= MAX_RESULT_CHARS) return out;
  }
  // Not even one row fits: show the first row cut short.
  return `${JSON.stringify({ columns: fields, rows: rows.slice(0, 1) }).slice(0, MAX_RESULT_CHARS)}… (truncated)`;
}

/** The original prompt plus every exploratory query so far and what it returned. */
export function explorePrompt(original, steps, remaining) {
  const done = steps
    .map((st, i) => {
      const out = st.ok ? resultJson(st.fields, st.rows) : `Error: ${st.error}`;
      return `### Query ${i + 1}\n\n\`\`\`explore\n${st.sql}\n\`\`\`\n\nResult: ${out}`;
    })
    .join("\n\n");
  const next =
    remaining > 0
      ? `You may run ${remaining} more exploratory quer${remaining === 1 ? "y" : "ies"}, or give the final answer.`
      : "No exploration left: reply now with the final answer in a ```sql code block.";
  return `${original}\n\n## Your exploration so far\n\n${done || "(none)"}\n\n${next}`;
}

export function repairPrompt(original, sql, error) {
  return `${original}\n\n## Your previous attempt failed\n\n\`\`\`sql\n${sql}\n\`\`\`\n\nError: ${error}\n\nReply with a corrected query in the same format.`;
}

// Code blocks with their language tag (sql, postgresql, explore or none).
const blocksOf = (reply) =>
  [...String(reply ?? "").matchAll(/```(?:(sql|postgresql|explore)\b)?[ \t]*\n?([\s\S]*?)```/gi)].map((m) => ({ lang: (m[1] ?? "").toLowerCase(), body: m[2].trim() }));

/** Pull the SQL out of a model reply: the last non-explore code block, else the whole reply. */
export function extractSql(reply) {
  const blocks = blocksOf(reply).filter((b) => b.lang !== "explore");
  return blocks.length ? blocks[blocks.length - 1].body : String(reply ?? "").trim();
}

/** The exploratory query of a reply, or null when the reply gives a final answer. */
export function extractExplore(reply) {
  const blocks = blocksOf(reply);
  if (blocks.some((b) => b.lang !== "explore")) return null;
  const ex = blocks.filter((b) => b.lang === "explore");
  return ex.length ? ex[ex.length - 1].body : null;
}
