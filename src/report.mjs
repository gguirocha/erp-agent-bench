// Markdown report + a dependency-free SVG bar chart.

import { SCENARIOS } from "./context.mjs";

const pct = (x) => (x === null || x === undefined ? "—" : `${Math.round(x * 100)}%`);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function svgChart(summary, title = "Correct answers by scenario") {
  const ids = Object.keys(summary);
  const W = Math.max(640, 80 + 115 * ids.length);
  const H = 300;
  const left = 60;
  const bottom = 250;
  const top = 50;
  const groupW = (W - left - 20) / Math.max(ids.length, 1);
  const barW = Math.min(46, groupW / 3);
  const y = (v) => bottom - (bottom - top) * v;
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="system-ui, sans-serif" font-size="12">`,
    `<rect width="${W}" height="${H}" fill="#ffffff"/>`,
    `<text x="${left}" y="28" font-size="15" font-weight="600" fill="#1f2328">${esc(title)}</text>`,
  ];
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    parts.push(`<line x1="${left}" x2="${W - 20}" y1="${y(v)}" y2="${y(v)}" stroke="#d0d7de" stroke-width="1"/>`);
    parts.push(`<text x="${left - 8}" y="${y(v) + 4}" text-anchor="end" fill="#57606a">${v * 100}%</text>`);
  }
  ids.forEach((id, i) => {
    const x0 = left + i * groupW + (groupW - barW * 2 - 6) / 2;
    const bars = [
      { v: summary[id].control, color: "#8c959f", label: "control" },
      { v: summary[id].trap, color: "#0969da", label: "trap" },
    ];
    bars.forEach((b, j) => {
      const x = x0 + j * (barW + 6);
      if (b.v === null || b.v === undefined) {
        // No answer in this group (for example every call was lost): no bar, not a 0% bar.
        parts.push(`<text x="${x + barW / 2}" y="${bottom - 5}" text-anchor="middle" fill="#57606a">—</text>`);
        return;
      }
      parts.push(`<rect x="${x}" y="${y(b.v)}" width="${barW}" height="${bottom - y(b.v)}" fill="${b.color}" rx="2"/>`);
      parts.push(`<text x="${x + barW / 2}" y="${y(b.v) - 5}" text-anchor="middle" fill="#1f2328">${pct(b.v)}</text>`);
    });
    parts.push(`<text x="${x0 + barW + 3}" y="${bottom + 18}" text-anchor="middle" fill="#1f2328" font-weight="600">${esc(id)}</text>`);
    parts.push(`<text x="${x0 + barW + 3}" y="${bottom + 34}" text-anchor="middle" fill="#57606a">${esc(SCENARIOS[id]?.name ?? "")}</text>`);
  });
  parts.push(`<rect x="${W - 190}" y="16" width="10" height="10" fill="#8c959f"/><text x="${W - 175}" y="25" fill="#57606a">control questions</text>`);
  parts.push(`<rect x="${W - 190}" y="32" width="10" height="10" fill="#0969da"/><text x="${W - 175}" y="41" fill="#57606a">trap questions</text>`);
  parts.push("</svg>");
  return parts.join("\n");
}

export function markdownReport({ agentName, seed, repeats, summary, records, questions, traps, chartFile = "chart.svg" }) {
  const ids = Object.keys(summary);
  const lines = [
    `# erp-agent-bench results`,
    "",
    `Agent: \`${agentName}\` · seed ${seed} · ${questions.length} questions × ${ids.length} scenarios × ${repeats} run(s)`,
    "",
    `![chart](${chartFile})`,
    "",
    "| Scenario | All | Control | Trap | Answers | Wrong | Silent wrong | Query errors | Lost (harness) |",
    "|---|---|---|---|---|---|---|---|---|",
    ...ids.map((id) => {
      const s = summary[id];
      return `| **${id}** ${SCENARIOS[id].name} | ${pct(s.accuracy)} | ${pct(s.control)} | ${pct(s.trap)} | ${s.n} | ${s.wrong ?? "—"} | ${s.silent ?? "—"} (${pct(s.silentShare)}) | ${s.errors} | ${s.infraErrors ?? 0} |`;
    }),
    "",
    "**Silent wrong**: a wrong answer with no SQL error that is not empty and not zero, so nothing about it looks wrong; in brackets, its share of the wrong answers.",
    "Answers lost to the harness (the agent never answered, the executor crashed) are left out of the percentages.",
    "",
    "## By trap",
    "",
    `| Trap | ${ids.join(" | ")} |`,
    `|---|${ids.map(() => "---").join("|")}|`,
    ...Object.keys(traps)
      .filter((t) => ids.some((id) => summary[id].traps[t]))
      .map((t) => `| ${t} | ${ids.map((id) => pct(summary[id].traps[t]?.accuracy)).join(" | ")} |`),
    "",
    "## By question",
    "",
    `| Question | Traps | ${ids.join(" | ")} |`,
    `|---|---|${ids.map(() => "---").join("|")}|`,
  ];
  for (const q of questions) {
    const cells = ids.map((id) => {
      const rs = records.filter((r) => r.scenario === id && r.question === q.id && !r.infra);
      const lost = records.filter((r) => r.scenario === id && r.question === q.id && r.infra).length;
      if (!rs.length) return lost ? "·" : "—";
      const ok = rs.filter((r) => r.correct).length;
      const errs = rs.filter((r) => r.error).length;
      if (rs.length === 1) return ok ? "✅" : errs ? "⚠️" : "❌";
      return `${ok}/${rs.length}${errs ? ` (⚠️${errs})` : ""}`;
    });
    lines.push(`| ${q.id} ${esc(q.text)} | ${q.traps.join(", ") || "—"} | ${cells.join(" | ")} |`);
  }
  lines.push("", "✅ correct · ❌ wrong answer · ⚠️ query failed · `k/n` correct out of n runs · · lost to the harness", "");
  return lines.join("\n");
}

/**
 * Accuracy by scenario for several runs side by side (for example one per model).
 * @param {Record<string, object>} runs label -> summary
 */
export function compareChart(runs, title = "Correct answers by scenario and model") {
  const labels = Object.keys(runs);
  const ids = [...new Set(labels.flatMap((l) => Object.keys(runs[l])))].sort();
  const colors = ["#0969da", "#8c959f", "#bf8700", "#1a7f37"];
  const W = Math.max(640, 80 + 115 * ids.length);
  const H = 340;
  const left = 60;
  const bottom = 280;
  const top = 80;
  const groupW = (W - left - 20) / Math.max(ids.length, 1);
  const barW = Math.min(30, (groupW - 16) / labels.length);
  const y = (v) => bottom - (bottom - top) * v;
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="system-ui, sans-serif" font-size="12">`,
    `<rect width="${W}" height="${H}" fill="#ffffff"/>`,
    `<text x="${left}" y="28" font-size="15" font-weight="600" fill="#1f2328">${esc(title)}</text>`,
  ];
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    parts.push(`<line x1="${left}" x2="${W - 20}" y1="${y(v)}" y2="${y(v)}" stroke="#d0d7de" stroke-width="1"/>`);
    parts.push(`<text x="${left - 8}" y="${y(v) + 4}" text-anchor="end" fill="#57606a">${v * 100}%</text>`);
  }
  ids.forEach((id, i) => {
    const x0 = left + i * groupW + (groupW - barW * labels.length - 4 * (labels.length - 1)) / 2;
    labels.forEach((l, j) => {
      const v = runs[l][id]?.accuracy;
      const x = x0 + j * (barW + 4);
      if (v === null || v === undefined) {
        parts.push(`<text x="${x + barW / 2}" y="${bottom - 5}" text-anchor="middle" fill="#57606a">—</text>`);
        return;
      }
      parts.push(`<rect x="${x}" y="${y(v)}" width="${barW}" height="${bottom - y(v)}" fill="${colors[j % colors.length]}" rx="2"/>`);
      parts.push(`<text x="${x + barW / 2}" y="${y(v) - 5}" text-anchor="middle" fill="#1f2328" font-size="11">${pct(v)}</text>`);
    });
    const cx = x0 + (barW * labels.length + 4 * (labels.length - 1)) / 2;
    parts.push(`<text x="${cx}" y="${bottom + 18}" text-anchor="middle" fill="#1f2328" font-weight="600">${esc(id)}</text>`);
    parts.push(`<text x="${cx}" y="${bottom + 34}" text-anchor="middle" fill="#57606a" font-size="11">${esc(SCENARIOS[id]?.name ?? "")}</text>`);
  });
  labels.forEach((l, j) => {
    parts.push(`<rect x="${left + j * 140}" y="40" width="10" height="10" fill="${colors[j % colors.length]}"/><text x="${left + j * 140 + 15}" y="49" fill="#57606a">${esc(l)}</text>`);
  });
  parts.push("</svg>");
  return parts.join("\n");
}
