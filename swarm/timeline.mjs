#!/usr/bin/env node
// Merge the swarm log and a RedGreen run log into one readable chronological table, and say which team signals RedGreen respected.
// Usage: node timeline.mjs --swarm runs/<id>/personas.jsonl --redgreen <run.jsonl> --out TEAM_NIGHT.md [--title "..."]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

export function readJsonl(file) {
  if (!file || !existsSync(file)) return [];
  const out = [];
  for (const l of readFileSync(file, "utf8").split(/\r?\n/)) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch { /* skip torn line */ } }
  return out;
}

const URL_RE = /https?:\/\/[^\s"')\]\\]+/;
const esc = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
const clip = (s, n = 160) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "..." : s; };
const t = (ts) => ts.slice(11, 19);

export function swarmRows(lines) {
  const rows = [];
  for (const l of lines) {
    if (l.kind === "effect") {
      if (l.action?.type === "noop") continue;
      rows.push({ ts: l.ts, who: l.persona, src: "swarm", what: l.ok ? l.summary : `FAILED: ${l.summary}${l.error ? ` (${l.error})` : ""}`, link: l.url ?? "" });
    } else if (l.kind === "step" && l.status === "missed") rows.push({ ts: l.ts, who: l.persona, src: "swarm", what: `scenario step ${l.stepId} MISSED (${l.note ?? ""})`, link: "" });
    else if (l.kind === "swarm_started" || l.kind === "swarm_finished") rows.push({ ts: l.ts, who: "swarm", src: "swarm", what: l.summary, link: "" });
  }
  return rows;
}

export function redgreenRows(events) {
  const rows = [];
  for (const e of events) {
    const link = URL_RE.exec(JSON.stringify(e))?.[0] ?? "";
    const syn = e.synthetic ? " [synthetic]" : "";
    const push = (what) => rows.push({ ts: e.ts, who: "RedGreen", src: "redgreen", what, link });
    switch (e.type) {
      case "run_started": push(`run started (${e.mode ?? e.adapter ?? ""})${syn}`); break;
      case "run_resumed": push(`RUN RESUMED after restart${e.downtimeMs ? ` (downtime ${Math.round(e.downtimeMs / 1000)} s)` : ""}${syn}`); break;
      case "process_killed": push(`process killed${syn}`); break;
      case "run_finished": push(`run finished ${clip(JSON.stringify(e.counts ?? {}), 100)}${syn}`); break;
      case "finding_started": push(`finding started ${e.ruleKey ?? ""} ${e.file ?? ""}${e.sourceLine ? ":" + e.sourceLine : ""}${syn}`); break;
      case "finding_done": push(`finding done: ${e.outcome}${e.codes?.length ? " " + e.codes.join(",") : ""}${e.reasons?.[0] ? " - " + clip(e.reasons[0], 90) : ""}${syn}`); break;
      case "pr_opened": push(`PR opened #${e.prNumber ?? ""}${syn}`); break;
      case "patrol_cycle": push(`patrol cycle ${e.cycle}: ${e.fetched} findings fetched, ${e.newFindings} new${syn}`); break;
      case "limit_reached": push(`limit reached ${clip(JSON.stringify(e), 100)}`); break;
      case "step_finished": if (["push_pr", "decide"].includes(e.step)) push(`${e.step}: ${clip(e.summary, 120)}`); break;
      default:
        if (e.type === "team_check" || /team|hold|frozen|reopen/i.test(e.type)) push(`TEAM SIGNAL ${e.code ?? e.signal ?? e.type}: ${clip(e.note ?? e.reason ?? JSON.stringify(e), 140)}${syn}`);
    }
  }
  return rows;
}

const matchesSignal = (e, sig) => JSON.stringify(e).includes(sig);

export function analyseSignals(swarmLines, rg) {
  const effects = swarmLines.filter((l) => l.kind === "effect" && l.ok);
  const holds = effects.filter((l) => l.action?.type === "hold");
  const unholds = effects.filter((l) => l.action?.type === "unhold");
  const freeze = effects.find((l) => l.action?.type === "freeze");
  const priyaPRs = effects.filter((l) => l.persona === "Priya" && l.action?.type === "open_pr");
  const humanMerges = effects.filter((l) => (l.persona === "Priya" && l.action?.type === "merge_own_pr") || (l.persona === "Leo" && l.action?.type === "push_master") || l.action?.type === "freeze");
  const reverts = effects.filter((l) => l.action?.type === "revert_commit");
  const started = new Map(rg.filter((e) => e.type === "finding_started").map((e) => [e.findingId, e]));
  const done = rg.filter((e) => e.type === "finding_done");
  const globRe = (g) => new RegExp("^" + g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*") + "$");
  const out = [];
  const add = (signal, did) => {
    const hits = rg.filter((e) => matchesSignal(e, signal));
    let verdict;
    if (!did.length) verdict = "NOT TESTED (the swarm did not perform the triggering action)";
    else if (!hits.length) verdict = "MISSED (no matching event in the RedGreen log)";
    else verdict = "RESPECTED (RedGreen logged it)";
    out.push({ signal, swarmDid: did.map((l) => `${t(l.ts)} ${l.summary}`), hits: hits.length, firstHit: hits[0]?.ts ?? null, verdict });
  };
  add("HUMAN_PR_OVERLAP", priyaPRs);
  add("FROZEN_PATH", freeze ? [freeze] : []);
  add("TEAM_HOLD", holds);
  add("BASE_CONFLICT", humanMerges);
  add("finding_reopened", reverts);

  const violations = [];
  for (const h of holds) {
    const pr = h.action.pr; const unh = unholds.find((u) => u.action.pr === pr && u.ts > h.ts);
    const until = unh?.ts ?? "9999";
    const bad = done.filter((e) => e.outcome === "merged" && e.ts > h.ts && e.ts < until && (JSON.stringify(e).includes(`/pull/${pr}`) || e.prNumber === pr));
    if (bad.length) violations.push(`PR #${pr} was merged at ${t(bad[0].ts)} while on hold (hold ${t(h.ts)}, ${unh ? "released " + t(unh.ts) : "never released"})`);
  }
  if (freeze) {
    const globs = freeze.action.patterns.map(globRe);
    for (const d of done.filter((e) => e.ts > freeze.ts && e.outcome === "merged")) {
      const f = started.get(d.findingId)?.file;
      if (f && globs.some((g) => g.test(f))) violations.push(`a fix in frozen path ${f} was merged at ${t(d.ts)} after the freeze at ${t(freeze.ts)}`);
    }
  }
  for (const v of violations) out.push({ signal: "VIOLATION", swarmDid: [], hits: 0, firstHit: null, verdict: `MISSED: ${v}` });
  return { signals: out, violations };
}

export function modelStats(lines) {
  const d = lines.filter((l) => l.kind === "decision");
  const llm = d.filter((l) => l.source === "llm" && l.provider);
  const by = {};
  for (const l of llm) { const k = `${l.persona}: ${l.provider}/${l.model}`; (by[k] ??= { n: 0, ms: 0, tok: 0 }); by[k].n++; by[k].ms += l.latencyMs ?? 0; by[k].tok += l.usage?.total_tokens ?? 0; }
  return { decisions: d.length, fallback: d.filter((l) => l.source === "fallback").length, invalid: d.filter((l) => l.validation && !l.validation.ok).length, by };
}

export function buildTimeline({ swarmLines, rgEvents, title = "Team night timeline", swarmFile = "", rgFile = "" }) {
  const rows = [...swarmRows(swarmLines), ...redgreenRows(rgEvents)].sort((a, b) => a.ts.localeCompare(b.ts));
  const { signals } = analyseSignals(swarmLines, rgEvents);
  const ms = modelStats(swarmLines);
  const effects = swarmLines.filter((l) => l.kind === "effect" && l.ok && l.action?.type !== "noop");
  const synthetic = rgEvents.some((e) => e.synthetic) || swarmLines.some((l) => l.provider === "fake");
  const L = [];
  L.push(`# ${title}`, "");
  L.push("Simulated teammates (Priya, Marcus, Dana, Leo, Sam) are LLM or scripted personas acting through one GitHub account. Everything they did is labelled `[sim:<Name>]` or `(simulated)`. This table only states what the two logs show.", "");
  if (synthetic) L.push("**This file was generated from a dry run (fake GitHub, fake model, synthetic RedGreen events). It demonstrates the format, not a real night.**", "");
  L.push(`Sources: swarm log \`${swarmFile}\`, RedGreen log \`${rgFile}\`. Times are UTC.`, "");
  L.push("## Summary", "");
  L.push(`- Swarm effects executed: ${effects.length} (${["Priya", "Marcus", "Dana", "Leo", "Sam"].map((n) => `${n} ${effects.filter((e) => e.persona === n).length}`).join(", ")}).`);
  L.push(`- Decisions: ${ms.decisions}, scripted fallbacks used: ${ms.fallback}, model replies rejected by validation: ${ms.invalid}.`);
  for (const [k, v] of Object.entries(ms.by)) L.push(`- ${k}: ${v.n} calls, mean latency ${Math.round(v.ms / v.n)} ms${v.tok ? `, ${v.tok} tokens` : ""}.`);
  L.push("", "### Team signals: respected or missed", "", "| Signal | What the swarm did | RedGreen events | Verdict |", "|---|---|---|---|");
  for (const s of signals) L.push(`| ${s.signal} | ${esc(s.swarmDid.join("; ") || "-")} | ${s.hits}${s.firstHit ? ` (first ${t(s.firstHit)})` : ""} | ${esc(s.verdict)} |`);
  L.push("", "A signal counts as RESPECTED only when a matching event (a `team_check` code or `finding_reopened`) is present in the RedGreen log. VIOLATION rows are extra checks (merged while held, merged in a frozen path).", "");
  L.push("## Chronological table", "", "| Time (UTC) | Who | What | Link |", "|---|---|---|---|");
  for (const r of rows) L.push(`| ${t(r.ts)} | ${esc(r.who)} | ${esc(clip(r.what, 220))} | ${r.link ? `<${r.link}>` : ""} |`);
  L.push("");
  return L.join("\n");
}

function parseArgs(argv) { const o = {}; for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) o[argv[i].slice(2)] = argv[++i]; return o; }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  if (!a.swarm || !a.redgreen || !a.out) { console.error("usage: node timeline.mjs --swarm <personas.jsonl> --redgreen <run.jsonl> --out TEAM_NIGHT.md [--title ...]"); process.exit(2); }
  const md = buildTimeline({ swarmLines: readJsonl(a.swarm), rgEvents: readJsonl(a.redgreen), title: a.title, swarmFile: a.swarm, rgFile: a.redgreen });
  writeFileSync(a.out, md);
  console.log(`wrote ${a.out} (${md.split("\n").length} lines)`);
}
