// Agents: something that turns a prompt into text.
//  - claude:     the local Claude Code CLI on the person's own plan (no API key).
//                Spawned with no tools, from an empty folder, with no settings,
//                hooks, skills or MCP servers: it can only return text. The
//                runner executes the SQL itself, read-only.
//  - mock-gold / mock-naive: return the question's gold or naive SQL, for tests and CI.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { tmpdir } from "node:os";

const MODEL_RE = /^[A-Za-z0-9._\[\]-]{1,60}$/;

export function findClaude(env = process.env, platform = process.platform) {
  if (env.CLAUDE_BIN) return env.CLAUDE_BIN;
  if (platform !== "win32") return "claude";
  const candidates = [
    env.APPDATA && join(env.APPDATA, "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"),
    env.USERPROFILE && join(env.USERPROFILE, ".local", "bin", "claude.exe"),
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

export function claudeAgent({ model = "sonnet", command = findClaude(), timeoutMs = 5 * 60e3, spawnImpl = spawn } = {}) {
  if (!MODEL_RE.test(model)) throw new Error(`invalid model name: ${model}`);
  if (!command) throw new Error("claude CLI not found; set CLAUDE_BIN to its full path");
  if (process.platform === "win32" && !isAbsolute(command) && spawnImpl === spawn) {
    throw new Error("CLAUDE_BIN must be an absolute path on Windows");
  }
  const args = [
    "-p",
    "--tools", "",
    "--strict-mcp-config",
    "--setting-sources", "",
    "--disable-slash-commands",
    "--permission-mode", "plan",
    "--no-session-persistence",
    "--model", model,
    "--output-format", "json",
  ];
  return {
    name: `claude:${model}`,
    model,
    ask: (prompt) =>
      new Promise((resolve) => {
        const cwd = mkdtempSync(join(tmpdir(), "erp-bench-"));
        let out = "";
        let err = "";
        let done = false;
        let timer = null;
        const finish = (r) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          try {
            rmSync(cwd, { recursive: true, force: true });
          } catch {
            /* best effort */
          }
          resolve(r);
        };
        let child;
        try {
          child = spawnImpl(command, args, { cwd, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
        } catch (e) {
          return finish({ ok: false, error: `could not start claude: ${e.message}` });
        }
        timer = setTimeout(() => {
          child.kill();
          finish({ ok: false, error: "timed out" });
        }, timeoutMs);
        child.stdout.setEncoding?.("utf8");
        child.stderr.setEncoding?.("utf8");
        child.stdout.on("data", (d) => (out += d));
        child.stderr.on("data", (d) => (err += d));
        child.on("error", (e) => finish({ ok: false, error: `could not start claude: ${e.message}` }));
        child.on("close", (code) => {
          try {
            const j = JSON.parse(out);
            if (j.is_error || typeof j.result !== "string") return finish({ ok: false, error: String(j.result || j.terminal_reason || "empty answer").slice(0, 300) });
            // The model that really answered: an alias the plan cannot serve can fall back silently.
            finish({ ok: true, text: j.result, usage: j.usage ?? null, models: Object.keys(j.modelUsage ?? {}) });
          } catch {
            finish({ ok: false, error: String(err || out || `exit code ${code}`).slice(0, 300) });
          }
        });
        child.stdin.on("error", () => {});
        child.stdin.end(prompt);
      }),
  };
}

// Mock agents know the question through a side channel (the runner passes it).
export function mockAgent(kind) {
  return {
    name: `mock-${kind}`,
    ask: async (_prompt, q) => {
      const sql = kind === "naive" ? q.naive ?? q.gold : q.gold;
      return { ok: true, text: `\`\`\`sql\n${sql}\n\`\`\`` };
    },
  };
}

export function makeAgent(spec) {
  if (spec === "mock-gold") return mockAgent("gold");
  if (spec === "mock-naive") return mockAgent("naive");
  const m = /^claude(?::(.+))?$/.exec(spec ?? "claude");
  if (m) return claudeAgent({ model: m[1] ?? "sonnet" });
  throw new Error(`unknown agent: ${spec}`);
}

/** true when the model that answered is the one asked for (alias or full id). */
export function modelMatches(requested, served) {
  const req = String(requested).toLowerCase();
  return served.length > 0 && served.every((m) => {
    const got = String(m).toLowerCase();
    const base = req.replace(/\[.*\]$/, ""); // sonnet[1m] -> sonnet
    // Full id: exact or a dated variant of it. Alias: any model of that family.
    return base.startsWith("claude-") ? got === base || got.startsWith(`${base}-`) : got.startsWith(`claude-${base}-`);
  });
}

/**
 * Asks once before a run and refuses to start when the CLI serves a different
 * model than requested (for example an alias that silently falls back).
 */
export async function verifyModel(agent) {
  if (!agent.model) return null;
  const reply = await agent.ask("Reply with the single word: ok");
  if (!reply.ok) throw new Error(`could not reach the model: ${reply.error}`);
  const served = reply.models ?? [];
  if (!modelMatches(agent.model, served)) {
    throw new Error(`asked for model "${agent.model}" but the CLI answered with ${served.join(", ") || "an unknown model"}; use the full model id`);
  }
  return served;
}
