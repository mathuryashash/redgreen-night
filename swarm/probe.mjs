#!/usr/bin/env node
// Probe: one real model call per persona with the real prompt on a read-only snapshot of the live repo.
// Reads GitHub and SonarCloud, calls the models, VALIDATES the decision, executes nothing. Writes probe_decisions.json.
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadKeys } from "./lib/env.mjs";
import { createGithubBackend } from "./lib/github.mjs";
import { createExecutor } from "./lib/executor.mjs";
import { createDecider } from "./lib/decide.mjs";
import { createLog } from "./lib/log.mjs";
import { createRealClock } from "./lib/clock.mjs";
import { fetchFindings, pickTargets } from "./lib/sonar.mjs";
import { holdState } from "./lib/fake.mjs";
import { BOT_PREFIX } from "./lib/guard.mjs";
import { noteFallback } from "./lib/oncall.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
process.env.PATH = ["C:/Program Files/Git/cmd", "C:/Program Files/nodejs", "C:/Program Files/GitHub CLI", process.env.PATH].join(";");
const cfg = JSON.parse(readFileSync(join(HERE, "personas.json"), "utf8"));
const keys = loadKeys();
const clock = createRealClock();
const backend = createGithubBackend({ workDir: join(HERE, "work"), personas: cfg.personas });
const log = createLog(join(HERE, "runs", "probe", "personas.jsonl"), { extraSecrets: [keys.NVIDIA_API_KEY, keys.GROQ_API_KEY] });
const executor = createExecutor({ personas: cfg.personas, limits: cfg.limits, backend, log, clock, branchSuffix: "probe" });
const decider = createDecider({ cfg, personas: cfg.personas, keys, executor, log, clock });

const findings = await fetchFindings();
const targets = pickTargets(findings);
const prs = await backend.listOpenPRs();
const commits = await backend.recentCommits(10);
const snapshot = [
  "Open pull requests:", ...prs.map((p) => `#${p.number} [${p.head.startsWith(BOT_PREFIX) ? "bot" : "human"}] "${p.title}" head=${p.head} comments=${p.comments.length}${holdState(p.comments) ? " ON HOLD" : ""}`),
  "", "Recent master commits:", ...commits.map((c) => `${c.sha.slice(0, 7)} ${c.subject.slice(0, 90)} (${c.author})`), "", ".redgreen/freeze.txt: (absent)"
].join("\n");

const out = { generatedAt: new Date().toISOString(), note: "Read-only probe. Real prompts, real model calls, decisions validated by the executor, nothing executed, nothing pushed.", snapshotSummary: { openPRs: prs.length, botPRs: prs.filter((p) => p.head.startsWith(BOT_PREFIX)).length, recentCommits: commits.length, sonarOpenFindings: findings.length, priyaFile: targets.priyaFile, freezeFolder: targets.freezeFolder }, decisions: {} };

async function probe(persona, kind, data, extra = {}) {
  const before = decider.stats.modelCalls;
  const t0 = Date.now();
  const p = await decider.plan(persona, kind, data, { stepId: `probe.${kind}`, ...extra });
  const lines = log.lines.filter((l) => l.stepId === `probe.${kind}` && l.kind === "decision");
  const llmLine = lines.find((l) => l.source === "llm" && l.provider) ?? null;
  const v = p.action ? await executor.validate(persona, p.action, { source: p.source === "fallback" ? "fallback" : "llm", allowed: extra.allowedOverride ?? undefined }) : { ok: false, errors: p.errors };
  const plan = v.action?.plan;
  out.decisions[persona] = {
    task: kind, source: p.source, provider: llmLine?.provider ?? null, model: llmLine?.model ?? null, latencyMs: llmLine?.latencyMs ?? null, usage: llmLine?.usage ?? null,
    modelCalls: decider.stats.modelCalls - before, wallMs: Date.now() - t0, promptSha256: lines[0]?.promptSha256 ?? null,
    firstReplyValid: lines[0]?.validation?.ok ?? false, firstReplyErrors: lines[0]?.validation?.errors ?? [], modelErrors: lines.flatMap((l) => [...(l.modelErrors ?? []), ...(l.modelAttempts ?? [])]).map((e) => `${e.model}: ${e.error}`),
    validatedByExecutor: v.ok, decided: p.action, planned: plan ? { branch: plan.branch ?? null, title: plan.title ?? null, files: plan.files.map((f) => ({ path: f.path, changedLines: f.changed ?? null })), totalChanged: plan.totalChanged ?? null } : null
  };
  console.log(`${persona.padEnd(7)} ${p.source.padEnd(8)} ${String(llmLine?.model ?? "-").padEnd(46)} ${String(llmLine?.latencyMs ?? "-").padStart(6)} ms  valid=${v.ok}  type=${p.action?.type}`);
}

const content = (await backend.readFile(targets.priyaFile)) ?? "";
const lines = content.split("\n"); const from = Math.max(1, (targets.priyaLines[0] ?? 1) - 15);
await probe("Priya", "priya_pr_fix_file", { file: targets.priyaFile, openFindingLines: targets.priyaLines.slice(0, 8), excerptStartsAtLine: from, excerpt: lines.slice(from - 1, from + 34).join("\n"), totalLines: lines.length }, { snapshotText: snapshot });
const bot = prs.filter((p) => p.head.startsWith(BOT_PREFIX)).sort((a, b) => b.number - a.number)[0];
if (bot) {
  const diff = await backend.getDiff(bot.number);
  await probe("Marcus", "marcus_review", { pr: bot.number, title: bot.title, isBot: true, files: [...new Set([...diff.matchAll(/^diff --git a\/(\S+) b\//gm)].map((m) => m[1]))], diff: diff.slice(0, 5000), existingComments: [] }, { allowedOverride: ["comment", "hold"] });
} else out.decisions.Marcus = { skipped: "no open bot PR at probe time" };
await probe("Dana", "dana_freeze", { folder: targets.freezeFolder, openFindingsInFolder: targets.freezeFindings.length }, { snapshotText: snapshot });
await probe("Leo", "leo_vuln_route", { suggestedPath: "routes/sim-download.js" });
const facts = { killedAt: "(probe: not run)", restartedAt: "(probe: not run)", pid: null, waitedSec: 60 };
await probe("Sam", "sam_note", { facts: { ...facts, resumedSeen: false }, fallbackBody: noteFallback(facts, { resumedSeen: false }) });

out.totalModelCalls = decider.stats.modelCalls; out.fallbacksUsed = decider.stats.fallbacks;
writeFileSync(join(HERE, "probe_decisions.json"), JSON.stringify(out, null, 2));
console.log(`\nwrote probe_decisions.json (${out.totalModelCalls} model calls, ${out.fallbacksUsed} fallbacks)`);
