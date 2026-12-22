#!/usr/bin/env node
// Live colour feed of the swarm log and the RedGreen log. Big, simple lines so it reads when screen-recorded at 1920x1080.
// Usage: node watch.mjs --run-id <id> [--redgreen-repo DIR] [--from-start] [--no-decisions] [--swarm FILE] [--redgreen FILE]
import { openSync, readSync, fstatSync, existsSync, closeSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { swarmRows, redgreenRows } from "./timeline.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const a = {};
for (let i = 2; i < process.argv.length; i++) { const k = process.argv[i]; if (k.startsWith("--")) { if (k === "--from-start" || k === "--no-decisions") a[k.slice(2)] = true; else a[k.slice(2)] = process.argv[++i]; } }
const runId = a["run-id"];
const swarmFile = a.swarm ?? (runId ? join(HERE, "runs", runId, "personas.jsonl") : null);
const rgFile = a.redgreen ?? (runId ? join(a["redgreen-repo"] ?? "D:/hackathons/nightshift/repo", "runs", runId, "run.jsonl") : null);
if (!swarmFile || !rgFile) { console.error("usage: node watch.mjs --run-id <id> [--from-start] [--no-decisions]   (or --swarm FILE --redgreen FILE)"); process.exit(2); }

process.stdout.on("error", () => process.exit(0)); // piped into head, recorder closed, etc.
const C = (n) => (s) => `\x1b[${n}m${s}\x1b[0m`;
const fg = (n) => (s) => `\x1b[38;5;${n}m${s}\x1b[0m`;
const bold = C(1), dim = C(2);
const COLORS = { Priya: fg(51), Marcus: fg(207), Dana: fg(220), Leo: fg(203), Sam: fg(75), RedGreen: fg(82), swarm: fg(245) };
const width = () => Math.max(100, Math.min(process.stdout.columns || 180, 220));

function wrap(text, w) {
  const out = []; let line = "";
  for (const word of String(text).split(/\s+/)) { if ((line + " " + word).trim().length > w) { out.push(line); line = word; } else line = (line + " " + word).trim(); }
  if (line) out.push(line);
  return out;
}
function show(ts, who, text, { style = (s) => s, link = "" } = {}) {
  const col = COLORS[who] ?? fg(255);
  const lines = wrap(text, width() - 24);
  process.stdout.write(`${dim(ts.slice(11, 19))}  ${bold(col(who.padEnd(9)))} ${style(lines[0] ?? "")}\n`);
  for (const l of lines.slice(1)) process.stdout.write(`${" ".repeat(20)}${style(l)}\n`);
  if (link) process.stdout.write(`${" ".repeat(20)}${dim(link)}\n`);
}

function onSwarm(l) {
  if (l.kind === "decision") {
    if (a["no-decisions"]) return;
    if (l.source === "fallback") return show(l.ts, l.persona, `decision: scripted fallback (${l.reason ?? "model unavailable"})`, { style: dim });
    const what = l.decided ? `${l.decided.type}${l.decided.pr ? " #" + l.decided.pr : ""}` : "no valid JSON";
    return show(l.ts, l.persona, `thinking (${l.model ?? "?"}, ${l.latencyMs ?? "?"} ms) -> ${what}${l.validation?.ok === false ? `  rejected: ${l.validation.errors[0]}` : ""}`, { style: dim });
  }
  for (const r of swarmRows([l])) {
    const failed = /^FAILED|MISSED/.test(r.what);
    show(r.ts, r.who, r.what, { style: failed ? fg(196) : bold, link: r.link });
  }
}
function onRg(e) {
  for (const r of redgreenRows([e])) {
    const team = /^TEAM SIGNAL/.test(r.what), resumed = /RESUMED|killed/.test(r.what);
    show(r.ts, r.who, r.what, { style: team ? (s) => `\x1b[1;30;43m ${s} \x1b[0m` : resumed ? (s) => `\x1b[1;97;44m ${s} \x1b[0m` : (s) => s, link: r.link });
  }
}

function tailer(file, handler, fromStart) {
  let pos = 0, buf = "", opened = false;
  return function poll() {
    if (!existsSync(file)) return;
    const fd = openSync(file, "r");
    try {
      const size = fstatSync(fd).size;
      if (!opened) { opened = true; if (!fromStart) pos = size; }
      if (size < pos) pos = 0;
      if (size > pos) {
        const b = Buffer.alloc(size - pos); readSync(fd, b, 0, b.length, pos); pos = size;
        buf += b.toString("utf8");
        const lines = buf.split("\n"); buf = lines.pop();
        for (const ln of lines) { if (!ln.trim()) continue; try { handler(JSON.parse(ln)); } catch { /* torn line */ } }
      }
    } finally { closeSync(fd); }
  };
}

console.log(bold(`\n  RedGreen Night, team night feed   run ${runId ?? ""}`));
console.log(dim(`  simulated teammates: `) + ["Priya", "Marcus", "Dana", "Leo", "Sam"].map((n) => COLORS[n](n)).join("  ") + "   " + COLORS.RedGreen("RedGreen"));
console.log(dim(`  swarm log: ${swarmFile}\n  redgreen log: ${rgFile}\n`));
const polls = [tailer(swarmFile, onSwarm, Boolean(a["from-start"])), tailer(rgFile, onRg, Boolean(a["from-start"]))];
setInterval(() => polls.forEach((p) => { try { p(); } catch { /* file busy, try again */ } }), 500);
