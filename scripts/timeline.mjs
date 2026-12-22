#!/usr/bin/env node
// Readable timeline of a run log.
//   npm run timeline -- runs/night-3/run.jsonl            (prints markdown)
//   npm run timeline -- runs/night-4/run.jsonl --out TIMELINE.md
// It only reads the log. Heartbeats and patrol sleeps are folded into one line each, so a 7 hour
// log fits on a few screens. Every line carries the log line number it came from.

import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && a !== args[args.indexOf("--out") + 1]);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : null;
if (!file) { console.error("usage: node scripts/timeline.mjs <run.jsonl> [--out file.md]"); process.exit(1); }

// Who does each step. Same table as the README "What the agents do".
const ROLE = {
  fetch: "Scout (plain code)", team_guard: "Team guard (plain code)", merge_guard: "Team guard (plain code)", red: "Red agent (Tirion)", fix: "Fix agent (Tirion)", local_gate: "Gatekeeper (plain code)",
  push_pr: "Courier (plain code)", poll_sonar: "SonarQube PR gate", decide: "Referee (plain code)", record: "Scribe (plain code)"
};

const events = [];
let torn = 0;
readFileSync(file, "utf8").split(/\r?\n/).forEach((text, i) => {
  if (!text.trim()) return;
  try { events.push({ ...JSON.parse(text), line: i + 1 }); } catch { torn += 1; }
});

const hhmm = (ts) => ts.slice(11, 19);
const mins = (ms) => (ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${(ms / 60_000).toFixed(1)} min`);
const t0 = Date.parse(events[0].ts);
const rel = (ts) => { const m = Math.round((Date.parse(ts) - t0) / 60_000); return `+${String(Math.floor(m / 60)).padStart(1, "0")}h${String(m % 60).padStart(2, "0")}`; };
const short = (s, n = 110) => (s && s.length > n ? `${s.slice(0, n - 1)}...` : s ?? "");

const lines = [];
const by = (type) => events.filter((e) => e.type === type);
const start = by("run_started")[0];
const fin = by("run_finished").at(-1);
const resumes = by("run_resumed");
const done = new Map(by("finding_done").map((e) => [e.findingId, e]));
const pids = new Set(events.map((e) => e.pid));

lines.push(`# Timeline: ${events[0].runId}`, "");
lines.push(`- Mode: ${start?.mode ?? "?"}, started ${start?.ts ?? events[0].ts}, ${fin ? `finished ${fin.ts} (${mins(Date.parse(fin.ts) - t0)} wall clock)` : "NOT finished in this log"}`);
lines.push(`- Log lines: ${events.length}${torn ? `, ${torn} torn line(s) skipped` : ""}. Processes: ${pids.size} (${[...pids].join(", ")}). Restarts after a kill: ${resumes.length}.`);
if (fin) lines.push(`- Result: ${JSON.stringify(fin.counts)}${fin.stopped ? `, stopped by ${fin.stopped.limit}` : ""}, ${fin.patrolCycles ?? 0} patrol cycles.`);
lines.push(`- Heartbeats folded: ${by("heartbeat").length}. Checkpoints folded: ${by("checkpoint").length} (one per step, written by Omega).`, "");

const outcomes = {};
for (const d of done.values()) outcomes[d.outcome] = (outcomes[d.outcome] ?? 0) + 1;
lines.push("## Outcomes", "", "| Outcome | Findings |", "| --- | --- |", ...Object.entries(outcomes).map(([k, v]) => `| ${k} | ${v} |`), "");

lines.push("## What happened, in order", "", "| Clock | Elapsed | Line | Who | What |", "| --- | --- | --- | --- | --- |");
const row = (e, who, what) => lines.push(`| ${hhmm(e.ts)} | ${rel(e.ts)} | L${e.line} | ${who} | ${what.replace(/\|/g, "/")} |`);

let quietPatrol = 0;
for (const e of events) {
  switch (e.type) {
    case "run_started": row(e, "run", `started (${e.mode}), limits ${JSON.stringify(e.limits)}`); break;
    case "run_resumed": row(e, "RESTART", `**run_resumed** after the kill of pid ${e.previousPid}; down ${mins(e.downtimeMs ?? 0)}; in flight: ${e.interrupted.map((i) => `${i.findingId.slice(-6)}/${i.step} (attempt ${i.attempt})`).join(", ") || "nothing"}`); break;
    case "step_replayed": row(e, ROLE[e.step] ?? e.step, `${e.findingId.slice(-6)}/${e.step} answered from the ledger, not run again`); break;
    case "workflow_resume": row(e, "Omega", `${e.findingId.slice(-6)} resumes at [${e.next.join(", ")}], already done [${e.completed.join(", ")}]`); break;
    case "finding_started": row(e, "Scout", `finding ${e.findingId.slice(-6)} ${e.ruleKey} ${e.file}:${e.sourceLine}`); break;
    case "finding_resumed": row(e, "Scout", `finding ${e.findingId.slice(-6)} picked up again after restart`); break;
    case "step_finished":
      if (e.step === "fetch" || e.step.startsWith("fetch_") || e.step === "record") break;
      row(e, ROLE[e.step] ?? e.step, `${e.findingId.slice(-6)}/${e.step} done in ${mins(e.durationMs)}${e.attempt > 1 ? ` (attempt ${e.attempt})` : ""}: ${short(e.summary)}`); break;
    case "step_failed": row(e, ROLE[e.step] ?? e.step, `${e.findingId.slice(-6)}/${e.step} FAILED: ${short(e.error, 90)}`); break;
    case "finding_done": row(e, "Scribe", `**${e.outcome}** ${e.findingId.slice(-6)}${e.codes?.length ? ` ${e.codes.join(",")}` : ""}${e.reasons?.[0] ? `: ${short(e.reasons[0], 80)}` : ""}`); break;
    case "patrol_cycle":
      quietPatrol += e.newFindings === 0 ? 1 : 0;
      if (e.newFindings > 0) row(e, "Patrol", `cycle ${e.cycle}: ${e.fetched} fetched, ${e.newFindings} new`);
      break;
    case "limit_reached": row(e, "run", `limit reached: ${e.limit} ${e.value}`); break;
    case "run_finished": row(e, "run", `finished ${JSON.stringify(e.counts)}`); break;
    default: break;
  }
}
if (quietPatrol) lines.push("", `Patrol: ${quietPatrol} cycle(s) fetched the findings list again and found nothing new (folded out of the table above).`);

const md = `${lines.join("\n")}\n`;
if (out) { writeFileSync(out, md); console.log(`wrote ${out} (${lines.length} lines from ${events.length} log lines)`); } else process.stdout.write(md);
