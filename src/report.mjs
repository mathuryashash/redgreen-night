// Morning report. Built from the JSONL run log and nothing else. Every claim carries [L<n>], the line in
// run.jsonl that says so. If the log does not say it, the report does not either.

const L = (e) => (e ? `[L${e.line}]` : "[no log line]");
const fmtMs = (ms) => {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return "unknown";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 90) return `${s.toFixed(1)} s`;
  const m = s / 60;
  if (m < 90) return `${m.toFixed(1)} min`;
  return `${(m / 60).toFixed(2)} h`;
};
const clean = (s) => String(s ?? "").replaceAll("\u2014", ",").replaceAll("\u2013", "-");

export function buildReport(events, { torn = 0, logName = "run.jsonl" } = {}) {
  const out = [];
  const by = (type) => events.filter((e) => e.type === type);
  const started = by("run_started")[0];
  const finished = by("run_finished").at(-1);
  const resumes = by("run_resumed");
  const dry = started?.mode === "dry-run";
  const local = started?.mode === "live-local";
  const findingsSeen = new Map();
  for (const e of by("finding_started")) if (!findingsSeen.has(e.findingId)) findingsSeen.set(e.findingId, e);
  const done = new Map();
  for (const e of by("finding_done")) done.set(e.findingId, e);
  const stepEvent = (id, step, type = "step_finished") => events.findLast((e) => e.findingId === id && e.step === step && e.type === type);
  const pids = [...new Set(events.map((e) => e.pid))];

  out.push(`# Morning report${started ? `: run ${started.runId}` : ""}`);
  out.push("");
  if (!started) {
    out.push(`The log ${logName} has no run_started event, so there is nothing to report. ${events.length} events were read.`);
    return out.join("\n") + "\n";
  }
  const lastEvent = events.at(-1);
  out.push(`- Mode: ${dry ? "DRY RUN. Nothing was pushed, no pull request was opened, nothing was merged, and the model steps were scripted." : local ? "LIVE-LOCAL. Real Tirion sessions and a real local gate, but nothing was pushed, no pull request was opened, nothing was merged, and the SonarQube Cloud step was SKIPPED." : "live"} ${L(started)}`);
  out.push(`- Target project key: ${started.projectKey} ${L(started)}`);
  out.push(`- Started ${started.ts}; ${finished ? `finished ${finished.ts} ${L(finished)}` : `NOT FINISHED, last event ${lastEvent.ts} ${L(lastEvent)}`}`);
  out.push(`- Processes that wrote to this log: ${pids.length} (pids ${pids.join(", ")}). Restarts after a crash: ${resumes.length}.`);
  out.push(`- Log lines read: ${events.length}${torn ? `; ${torn} torn line(s) skipped (a kill cut a write in half)` : ""}.`);
  out.push("");

  // ---- summary
  const outcomes = { merged: [], refused: [], could_not_prove: [], error: [] };
  for (const [id, e] of done) (outcomes[e.outcome] ?? (outcomes[e.outcome] = [])).push(id);
  const notRun = [...findingsSeen.keys()].filter((id) => !done.has(id));
  out.push("## In one glance");
  out.push("");
  out.push("| Result | Count |");
  out.push("| --- | --- |");
  out.push(`| ${dry ? "Would merge (gate said yes)" : "Fixed and merged"} | ${outcomes.merged.length} |`);
  if (local) out.push(`| Passed the local gate, SonarQube SKIPPED (NOT a pass) | ${(outcomes.local_pass_sonar_skipped ?? []).length} |`);
  out.push(`| Refused by the gate | ${outcomes.refused.length} |`);
  out.push(`| Could not prove | ${outcomes.could_not_prove.length} |`);
  out.push(`| Errored | ${outcomes.error.length} |`);
  const teamChecks = by("team_check");
  const reopened = by("finding_reopened");
  if (teamChecks.length || (outcomes.skipped ?? []).length || (outcomes.held ?? []).length) {
    out.push(`| Skipped for a teammate (open pull request or frozen path) | ${(outcomes.skipped ?? []).length} |`);
    out.push(`| Held for a teammate (pull request left open) | ${(outcomes.held ?? []).length} |`);
  }
  if (reopened.length) out.push(`| Reopened (merged before, back again) | ${reopened.length} |`);
  out.push(`| Started but not finished | ${notRun.length} |`);
  const limit = by("limit_reached");
  for (const l of limit) out.push(`\nLimit reached: ${l.limit} ${l.value ?? ""} ${l.notRun ? `(${l.notRun} findings not attempted)` : ""} ${L(l)}`);
  out.push("");

  // ---- patrol cycles (only when the run patrolled, so other reports stay as they were)
  const idles = by("patrol_idle");
  const cycles = by("patrol_cycle");
  const cyclesDone = by("patrol_cycle_done");
  if (idles.length || cycles.length || cyclesDone.length) {
    out.push("## Patrol cycles");
    out.push("");
    out.push(`- Patrol cycles completed: ${cyclesDone.length} ${L(cyclesDone.at(-1))}`);
    const idle = idles.at(-1);
    out.push(`- Interval: ${fmtMs(idle?.intervalMs)} ${L(idle)}`);
    out.push(`- New findings found by patrol: ${cycles.reduce((n, c) => n + (c.newFindings ?? 0), 0)} ${L(cycles.at(-1))}`);
    for (const i of idles) {
      const resumed = resumes.find((r) => r.line > i.line);
      if (!resumed) continue;
      const cycle = cycles.find((c) => c.cycle === i.cycle);
      // A fetch that had already started means the sleep was over when the process died.
      const awake = events.some((e) => e.type === "step_started" && e.findingId === "_patrol" && e.step === `fetch_${i.cycle}` && e.line < resumed.line);
      if (!awake && (!cycle || resumed.line < cycle.line)) out.push(`- cycle ${i.cycle} was interrupted while sleeping; resumed with the remaining time ${L(i)} ${L(resumed)}`);
    }
    if (finished?.stopped?.limit === "wallClockMs") out.push(`- Stopped cleanly at the wall clock limit. ${L(finished)}`);
    if (cycles.length) {
      out.push("");
      out.push("| Cycle | Fetched | New findings | Log line |");
      out.push("| --- | --- | --- | --- |");
      for (const c of cycles) out.push(`| ${c.cycle} | ${c.fetched} | ${c.newFindings} | ${L(c)} |`);
    }
    out.push("");
  }

  const startEv = (id) => findingsSeen.get(id);
  const head = (id) => {
    const s = startEv(id);
    return `**${clean(s?.ruleKey ?? "?")}** in \`${clean(s?.file ?? "?")}${s?.sourceLine ? `:${s.sourceLine}` : ""}\` (${id}) ${L(s)}`;
  };

  const prLink = (n, url) => (n ? (url ? `[PR #${n}](${url})` : `PR #${n}`) : "an earlier pull request (number not in the log)");

  // ---- team signals (only when the team guard or patrol wrote something, so older reports stay as they were)
  if (teamChecks.length || reopened.length) {
    const results = (r) => teamChecks.filter((e) => e.result === r);
    const updates = by("branch_updated");
    out.push("## Team signals");
    out.push("");
    out.push(`- Team guard checks logged: ${teamChecks.length} (clear ${results("clear").length}, skipped ${results("skipped").length}, held ${results("held").length}, refused ${results("refused").length}, branch updated ${results("updated").length}). Reopened findings: ${reopened.length}.`);
    for (const e of results("skipped")) out.push(`- Skipped: ${head(e.findingId)}. ${e.code}: ${clean(e.detail)}${e.prNumber ? `, see ${prLink(e.prNumber, e.prUrl)}` : ""}. Tirion was not called. ${L(e)}`);
    for (const e of results("held")) {
      const dn = done.get(e.findingId);
      out.push(`- Held: ${head(e.findingId)}. ${e.code}: ${clean(e.detail)}. ${prLink(e.prNumber, e.prUrl ?? dn?.prUrl)} was left open with one comment from me, and I did not merge it. ${L(e)}`);
    }
    for (const e of updates) out.push(`- Branch updated: ${head(e.findingId)}. The base moved, so ${prLink(e.pullNumber, done.get(e.findingId)?.prUrl)} was brought up to date once (${String(e.from).slice(0, 7)} to ${String(e.to).slice(0, 7)}) and SonarQube was asked again for the new commit. ${L(e)}`);
    for (const e of results("refused")) out.push(`- Refused at merge time: ${head(e.findingId)}. ${e.code}: ${clean(e.detail)}. ${prLink(e.prNumber, e.prUrl)} is still open. ${L(e)}`);
    for (const e of reopened) out.push(`- Reopened: ${clean(e.ruleKey)} in \`${clean(e.file)}${e.sourceLine ? `:${e.sourceLine}` : ""}\` (${e.findingId}) is back after it was merged earlier in ${prLink(e.earlierPullNumber, e.earlierPrUrl)} (${e.earlierFindingId}). It was processed again. ${L(e)}`);
    if (!results("skipped").length && !results("held").length && !updates.length && !reopened.length) out.push("- No teammate got in the way this run.");
    out.push("");
  }

  // ---- fixed
  out.push(dry ? "## Fixed (would merge, dry run)" : "## Fixed and merged");
  out.push("");
  if (!outcomes.merged.length) out.push("Nothing passed the gate.");
  for (const id of outcomes.merged) {
    const red = stepEvent(id, "red"); const fix = stepEvent(id, "fix"); const gate = stepEvent(id, "local_gate");
    const pr = stepEvent(id, "push_pr"); const poll = stepEvent(id, "poll_sonar"); const dec = stepEvent(id, "decide");
    out.push(`- ${head(id)}: ${clean(startEv(id)?.message)}`);
    out.push(`  - Proof: ${clean(red?.summary)} ${L(red)}`);
    out.push(`  - Fix: ${clean(fix?.summary)} ${L(fix)}`);
    out.push(`  - Local gate: ${clean(gate?.summary)} ${L(gate)}`);
    out.push(`  - ${dry ? "Pull request (dry run)" : "Pull request"}: ${clean(pr?.summary)} ${L(pr)}`);
    out.push(`  - ${clean(poll?.summary)} ${L(poll)}`);
    out.push(`  - Decision: ${clean(dec?.summary)} ${L(dec)}; recorded ${L(done.get(id))}`);
  }
  out.push("");

  // ---- local pass with Sonar skipped (live-local only)
  if (local) {
    out.push("## Passed the local gate, SonarQube SKIPPED (not a pass)");
    out.push("");
    const lp = outcomes.local_pass_sonar_skipped ?? [];
    if (!lp.length) out.push("Nothing reached this state.");
    for (const id of lp) {
      const red = stepEvent(id, "red"); const fix = stepEvent(id, "fix"); const gate = stepEvent(id, "local_gate"); const dec = stepEvent(id, "decide");
      out.push(`- ${head(id)}: ${clean(startEv(id)?.message)}`);
      out.push(`  - Proof: ${clean(red?.summary)} ${L(red)}`);
      out.push(`  - Fix: ${clean(fix?.summary)} ${L(fix)}`);
      out.push(`  - Local gate: ${clean(gate?.summary)} ${L(gate)}`);
      out.push(`  - Decision: ${clean(dec?.summary)} ${L(dec)}; recorded ${L(done.get(id))}`);
    }
    out.push("");
  }

  // ---- refused
  out.push("## Refused");
  out.push("");
  if (!outcomes.refused.length) out.push("Nothing was refused.");
  for (const id of outcomes.refused) {
    const d = done.get(id);
    out.push(`- ${head(id)}: refused. ${clean((d.reasons ?? []).join(" "))} Codes: ${(d.codes ?? []).join(", ")} ${L(d)}`);
    const dec = stepEvent(id, "decide");
    if (dec) out.push(`  - Gate decision: ${clean(dec.summary)} ${L(dec)}`);
  }
  out.push("");

  // ---- could not prove
  out.push("## Could not prove (needs a human)");
  out.push("");
  if (!outcomes.could_not_prove.length) out.push("Every finding that was tried got a failing attack test.");
  for (const id of outcomes.could_not_prove) {
    const d = done.get(id);
    out.push(`- ${head(id)}: I could not write a test that fails on the unchanged code, so I did not touch it. ${clean((d.reasons ?? []).join(" "))} ${L(d)}`);
  }
  out.push("");

  // ---- errors and unfinished
  if (outcomes.error.length || notRun.length) {
    out.push("## Errors and unfinished work");
    out.push("");
    for (const id of outcomes.error) out.push(`- ${head(id)}: errored. ${clean((done.get(id).reasons ?? []).join(" "))} ${L(done.get(id))}`);
    for (const id of notRun) out.push(`- ${head(id)}: started and never recorded as done. Last step seen: ${events.findLast((e) => e.findingId === id && e.step)?.step ?? "none"} ${L(events.findLast((e) => e.findingId === id))}`);
    out.push("");
  }

  // ---- my mistakes
  out.push("## My mistakes");
  out.push("");
  const mistakes = [];
  for (const id of outcomes.could_not_prove) {
    const red = stepEvent(id, "red");
    mistakes.push(`${id}: my attack test did not fail on the unchanged code, so it proved nothing and I stopped there ${L(red)}.`);
  }
  for (const id of outcomes.refused) {
    const d = done.get(id);
    const codes = d.codes ?? [];
    if (codes.includes("OLD_TESTS_FAIL")) mistakes.push(`${id}: my fix broke the existing tests, and the gate caught it ${L(stepEvent(id, "local_gate"))}.`);
    if (codes.includes("FORBIDDEN_FILES")) mistakes.push(`${id}: my fix edited files I am not allowed to touch (tests or config), and the gate caught it ${L(stepEvent(id, "local_gate"))}.`);
    if (codes.includes("ATTACK_STILL_FAILS")) mistakes.push(`${id}: my fix did not make the attack test pass ${L(stepEvent(id, "local_gate"))}.`);
    if (codes.includes("SONAR_ERROR")) mistakes.push(`${id}: my fix passed my own checks but SonarQube Cloud's quality gate said no ${L(stepEvent(id, "poll_sonar"))}.`);
    if (codes.includes("SONAR_STALE") || codes.includes("SONAR_MISSING") || codes.includes("SONAR_TIMEOUT")) {
      mistakes.push(`${id}: SonarQube Cloud never gave a verdict for the exact commit I wanted to merge (${codes.filter((c) => c.startsWith("SONAR")).join(", ")}). A missing or old analysis counts as a fail, so I left it ${L(stepEvent(id, "poll_sonar"))}.`);
    }
  }
  for (const f of by("step_failed")) mistakes.push(`${f.findingId} step ${f.step} threw on attempt ${f.attempt}: ${clean(f.error)} ${L(f)}.`);
  for (const c of by("run_crashed")) mistakes.push(`The process crashed on its own: ${clean(String(c.error).split("\n")[0])} ${L(c)}.`);
  if (torn) mistakes.push(`${torn} log line(s) were cut off mid-write by a kill and could not be read.`);
  if (!mistakes.length) out.push("The log shows no mistakes this run. That is a statement about the log, not a promise.");
  for (const m of mistakes) out.push(`- ${clean(m)}`);
  out.push("");

  // ---- the crash
  out.push("## What the crash cost");
  out.push("");
  if (!resumes.length) out.push("No restart appears in this log. The run was not interrupted.");
  resumes.forEach((r, i) => {
    const next = resumes[i + 1];
    const inRange = (e) => e.line > r.line && (!next || e.line < next.line);
    const boot = events.find((e) => e.type === "process_started" && e.pid === r.pid);
    const loaded = events.find((e) => e.type === "omega_loaded" && e.pid === r.pid);
    out.push(`### Restart ${i + 1} ${L(r)}`);
    out.push("");
    out.push(`- Previous process pid ${r.previousPid}; its last log line was at ${r.lastEventAt}. The new process (pid ${r.pid}) wrote this restart line at ${r.ts}. The log shows ${fmtMs(Date.parse(r.ts) - Date.parse(r.lastEventAt))} between those two lines. That includes the kill, the manual or scripted restart, and ${loaded ? `${fmtMs(loaded.loadMs)} to load Omega in the new process ${L(loaded)}` : "start-up"}${boot ? "" : " (no start-up note in this log)"}.`);
    if (!r.interrupted?.length) out.push("- No step was in flight when it died, so no work was repeated.");
    for (const it of r.interrupted ?? []) {
      const rerun = events.find((e) => inRange(e) && e.findingId === it.findingId && e.step === it.step && e.type === "step_started");
      const rerunDone = rerun && events.find((e) => e.line > rerun.line && e.findingId === it.findingId && e.step === it.step && (e.type === "step_finished" || e.type === "step_replayed"));
      const ranMs = Date.parse(r.lastEventAt) - Date.parse(it.startedAt);
      out.push(`- In flight at the kill: step \`${it.step}\` of ${it.findingId}, started at ${it.startedAt} (attempt ${it.attempt}) [L${it.startLine}]. ${ranMs > 0 ? `It had been running for at least ${fmtMs(ranMs)} (the log's last line after its start).` : "The log cannot say how long it had run: its last line is its own start."} Its work was thrown away and done again.`);
      if (rerun) out.push(`  - Redone as attempt ${rerun.attempt} ${L(rerun)}${rerunDone ? `, ${rerunDone.type === "step_replayed" ? "answered from the saved result instead of being run again" : `finished in ${fmtMs(rerunDone.durationMs)}`} ${L(rerunDone)}` : ", and the log does not show it finishing"}.`);
      else out.push("  - The log does not show this step being redone.");
    }
    for (const w of events.filter((e) => e.type === "workflow_resume" && inRange(e)).slice(0, 3)) out.push(`- Omega resumed ${w.findingId} from its saved checkpoint: completed [${w.completed.join(", ")}], next [${w.next.join(", ")}] ${L(w)}.`);
  });
  const replays = by("step_replayed");
  if (replays.length) out.push(`- Steps answered from saved results instead of being run again: ${replays.length} (${replays.map((e) => `${e.findingId}/${e.step}`).filter((s) => !s.startsWith("_run")).join(", ") || "run-level fetch only"}).`);
  const redone = new Map();
  for (const e of by("step_started")) if (e.attempt > 1) redone.set(`${e.findingId}/${e.step}`, e);
  out.push(`- Steps started more than once: ${redone.size}${redone.size ? ` (${[...redone.keys()].join(", ")})` : ""}.`);
  out.push("");

  // ---- time and usage
  out.push("## Time and model usage");
  out.push("");
  const wall = finished?.elapsedMs ?? (lastEvent ? Date.parse(lastEvent.ts) - Date.parse(started.ts) : null);
  out.push(`- Wall clock from first start to ${finished ? "finish" : "last event"}: ${fmtMs(wall)} ${L(finished ?? lastEvent)}.`);
  const perStep = new Map();
  for (const e of by("step_finished")) {
    const row = perStep.get(e.step) ?? { n: 0, ms: 0, req: 0 };
    row.n += 1; row.ms += e.durationMs ?? 0; row.req += e.modelRequests ?? 0;
    perStep.set(e.step, row);
  }
  out.push("");
  out.push("| Step | Runs | Time | Model requests |");
  out.push("| --- | --- | --- | --- |");
  for (const [step, r] of perStep) out.push(`| ${step} | ${r.n} | ${fmtMs(r.ms)} | ${r.req} |`);
  const totalReq = [...perStep.values()].reduce((n, r) => n + r.req, 0);
  out.push("");
  out.push(`- Model requests counted in the log: ${totalReq}${dry ? ". These are scripted numbers from the dry-run fixtures, NOT real usage." : "."}`);
  out.push(`- Tokens and dollars: ${dry ? "not measured in a dry run" : "NOT VERIFIED, the log does not record them yet"}.`);
  out.push(`- Heartbeat lines: ${by("heartbeat").length}.`);
  out.push("");
  out.push(`Built from ${logName} only. Re-run \`npm run report\` to rebuild it.`);
  return `${out.join("\n")}\n`;
}
