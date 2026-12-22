// The durable per-finding workflow, built on Omega (@future-agi/omega-core).
//
// How a kill is survived:
//  1. Omega's workflow runner writes a checkpoint after every step. We save it to disk (atomic rename).
//  2. Each step also saves its own result in a small ledger file. A step that finished but whose
//     checkpoint was not written yet is answered from the ledger instead of being done again.
//  3. Every outside effect (push, PR, merge) is keyed by finding id, so doing it twice does it once.
//  4. The JSONL run log says which steps started and never finished. On restart that becomes a
//     run_resumed event, which is what the morning report and the plug test read.
// A step that was in flight when the process died is run again from its start. Steps are written for that.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry, defineWorkflow, inputStep, outputStep, tool, toolStep
} from "@future-agi/omega-core";
import { CODES, evaluateFinal, plainReason, evaluateLocal, evaluateRed } from "./gate.mjs";
import { classifySonar } from "./sonar.mjs";
import { createLog, readLog, summariseState } from "./log.mjs";
import { knownFrom, remainingSleepMs, reopenedFindings, selectNew } from "./patrol.mjs";
import { frozenBy, holdCommentBody, holdState, humanOverlap, parseFreeze } from "./team.mjs";

// team_guard runs before red (a person's work comes first). merge_guard runs after the SonarQube gate and before decide.
// Both belong to the team-guard role. Without team support in the adapter, or with team.enabled false, they pass through.
export const STEPS = ["team_guard", "red", "fix", "local_gate", "push_pr", "poll_sonar", "merge_guard", "decide", "record"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ ledger

function createLedger(dir) {
  mkdirSync(dir, { recursive: true });
  const file = (id, step) => join(dir, `${id.replace(/[^\w.-]/g, "_")}.${step}.json`);
  return {
    read(id, step) {
      const f = file(id, step);
      if (!existsSync(f)) return null;
      try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; }
    },
    write(id, step, result) {
      const f = file(id, step);
      writeFileSync(`${f}.tmp`, JSON.stringify(result));
      renameSync(`${f}.tmp`, f);
    }
  };
}

// ------------------------------------------------------------------ the run

export async function runOrchestrator({ config, adapter, log: injectedLog, onStepStarted, sleep: patrolSleep = sleep, now = () => Date.now() }) {
  mkdirSync(config.runDir, { recursive: true });
  const logFile = join(config.runDir, "run.jsonl");
  // One writer per run id. A second process on the same run would double every step, so refuse to start.
  const lockFile = join(config.runDir, "run.lock");
  if (existsSync(lockFile)) {
    const other = Number.parseInt(readFileSync(lockFile, "utf8"), 10);
    let alive = false;
    if (Number.isInteger(other) && other !== process.pid) { try { process.kill(other, 0); alive = true; } catch { alive = false; } }
    if (alive) throw new Error(`run ${config.runId} is already running as pid ${other}. Stop it first, or use another --run-id.`);
  }
  writeFileSync(lockFile, String(process.pid));
  process.once("exit", () => { try { if (readFileSync(lockFile, "utf8") === String(process.pid)) rmSync(lockFile); } catch { /* already gone */ } });
  const log = injectedLog ?? createLog(logFile, { runId: config.runId, now });
  const ledger = createLedger(join(config.runDir, "ledger"));
  const checkpointDir = join(config.runDir, "checkpoints");
  mkdirSync(checkpointDir, { recursive: true });

  // ---- what happened before this process started
  const before = readLog(logFile);
  // Ignore lines written by this very process (start-up notes): "before" means before us.
  before.events = before.events.filter((e) => e.pid !== process.pid);
  const state = summariseState(before.events);
  const attempts = new Map(state.attempts);
  const finished = before.events.some((e) => e.type === "run_finished");
  if (finished) {
    log.emit("run_already_finished", { note: "the log already holds run_finished; nothing to do" });
    return { alreadyFinished: true, logFile };
  }
  const firstStart = before.events.find((e) => e.type === "run_started");
  const runStartMs = firstStart ? Date.parse(firstStart.ts) : now();
  if (!firstStart) {
    log.emit("run_started", {
      mode: config.dryRun ? "dry-run" : config.liveLocal ? "live-local" : "live",
      adapter: adapter.kind,
      projectKey: config.projectKey,
      limits: config.limits,
      note: config.dryRun ? "dry run: nothing is pushed, no pull request, no merge, model steps are scripted" : config.liveLocal ? "live-local: real Tirion and real local gate, nothing pushed, no pull request, no merge, SonarQube step SKIPPED" : "live run"
    });
  } else {
    const last = state.lastEvent;
    log.emit("run_resumed", {
      previousPid: last?.pid ?? null,
      lastEventAt: last?.ts ?? null,
      downtimeMs: last ? now() - Date.parse(last.ts) : null,
      interrupted: state.interrupted.map((e) => ({ findingId: e.findingId, step: e.step, startedAt: e.ts, startLine: e.line, attempt: e.attempt })),
      tornLines: before.torn
    });
  }

  const heartbeat = setInterval(() => log.emit("heartbeat", { upMs: now() - runStartMs }), config.heartbeatMs);
  heartbeat.unref();

  // ---- step plumbing
  const findings = new Map();
  let baselineFailing = [];
  let baselineSha = null;

  async function runStep(findingId, step, fn) {
    const key = `${findingId}::${step}`;
    const attempt = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, attempt);
    log.emit("step_started", { findingId, step, attempt });
    onStepStarted?.({ findingId, step, attempt });
    const t0 = Date.now();
    const cached = ledger.read(findingId, step);
    if (cached) {
      log.emit("step_replayed", { findingId, step, attempt, note: "finished before the kill; answered from the ledger, not run again" });
      return cached;
    }
    try {
      const result = await fn();
      ledger.write(findingId, step, result);
      log.emit("step_finished", { findingId, step, attempt, durationMs: Date.now() - t0, modelRequests: result.modelRequests ?? 0, summary: result.summary ?? null });
      return result;
    } catch (err) {
      log.emit("step_failed", { findingId, step, attempt, durationMs: Date.now() - t0, error: String(err?.message ?? err) });
      throw err;
    }
  }

  const terminalOf = (id) => {
    const tg = ledger.read(id, "team_guard");
    if (tg?.blocked) return { stage: "team_guard", verdict: refusal(tg.code) };
    const red = ledger.read(id, "red");
    if (red && red.verdict.decision !== "proved") return { stage: "red", verdict: red.verdict };
    const gate = ledger.read(id, "local_gate");
    if (gate && gate.local.decision !== "merge") return { stage: "local_gate", verdict: gate.local };
    const pr = ledger.read(id, "push_pr");
    if (pr?.refused) return { stage: "push_pr", verdict: pr.refused };
    return null;
  };
  // The old-suite baseline of the finding's base. After a rebase onto a moved base it is the fresh one.
  const baselineOf = (id) => ledger.read(id, "push_pr")?.baselineFailing ?? ledger.read(id, "local_gate")?.baselineFailing ?? baselineFailing;
  // Old-suite failures on the finding's own base commit (cached per sha); the run-start baseline when the base is the same.
  const baseCache = new Map();
  async function baselineFor(sha) {
    if (!sha || sha === baselineSha || typeof adapter.baselineAt !== "function") return baselineFailing;
    if (!baseCache.has(sha)) baseCache.set(sha, (await adapter.baselineAt(sha)).failedTests ?? []);
    return baseCache.get(sha);
  }
  const refusal = (code) => ({ decision: "refuse", codes: [code], reasons: [{ code, plain: plainReason(code) }] });

  // A log line that a rerun of the same step must not write twice.
  const emitOnce = (type, fields, same) => {
    if (readLog(logFile).events.some((e) => e.type === type && e.findingId === fields.findingId && same(e))) return;
    log.emit(type, fields);
  };
  const teamOn = () => Boolean(config.team?.enabled);

  // Waits for the SonarQube Cloud PR gate on one exact commit. Used after the push and again after update-branch.
  async function pollGate(id, f, { headSha, pullNumber, extra = {} }) {
    const started = Date.now();
    let snap;
    let verdict;
    for (let attempt = 1; ; attempt += 1) {
      snap = await adapter.snapshot(f, { headSha, pullNumber, attempt });
      verdict = classifySonar({ ...snap, timedOut: false });
      log.emit("sonar_poll", { findingId: id, attempt, state: verdict.state, detail: verdict.detail, ...extra });
      if (verdict.state === "ok" || verdict.state === "error") break;
      if (Date.now() - started >= config.sonarTimeoutMs) {
        verdict = classifySonar({ ...snap, timedOut: true });
        break;
      }
      await sleep(config.pollIntervalMs);
    }
    const timedOut = verdict.state !== "ok" && verdict.state !== "error";
    return { sonar: { ...snap, timedOut }, state: verdict.state, detail: verdict.detail };
  }

  const impl = {
    // Team guard, before red: a person's open pull request or a frozen path comes first. No Tirion call in either case.
    async team_guard(id) {
      if (!teamOn() || typeof adapter.listHumanPrs !== "function") return { blocked: false, checked: false, summary: "team guard off or not supported by this adapter" };
      const f = findings.get(id);
      const prs = await adapter.listHumanPrs();
      const pr = humanOverlap(prs, f.file, config.branchPrefix);
      let block = null;
      if (pr) {
        block = { code: CODES.HUMAN_PR_OVERLAP, prNumber: pr.number, prUrl: pr.url ?? null, detail: `open pull request #${pr.number} (${pr.headRefName}) touches ${f.file}` };
      } else {
        const globs = parseFreeze(await adapter.readFreezeFile(config.team.freezeFile));
        const hit = frozenBy(globs, f.file);
        if (hit) block = { code: CODES.FROZEN_PATH, detail: `${f.file} matches "${hit}" in ${config.team.freezeFile} on ${config.baseBranch}` };
      }
      const same = (e) => e.phase === "before_red";
      if (block) {
        emitOnce("team_check", { findingId: id, phase: "before_red", result: "skipped", code: block.code, detail: block.detail, prNumber: block.prNumber ?? null, prUrl: block.prUrl ?? null }, same);
        return { blocked: true, outcome: "skipped", ...block, summary: `skipped before red: ${block.code} (${block.detail}); Tirion was not called` };
      }
      emitOnce("team_check", { findingId: id, phase: "before_red", result: "clear", code: null, detail: `no open human pull request on ${f.file}, not in ${config.team.freezeFile}` }, same);
      return { blocked: false, checked: true, summary: "no human pull request on this file, path not frozen" };
    },
    async red(id) {
      if (terminalOf(id)) return { skipped: true, summary: "skipped by the team guard" };
      const f = findings.get(id);
      const prep = await adapter.prepare(f);
      const w = await adapter.writeRed(f, prep.worktree);
      const baseAttack = await adapter.runAttack(prep.worktree, w.testPath);
      const verdict = evaluateRed({ baseAttack });
      return {
        ...prep, ...w, baseAttack, verdict: { decision: verdict.decision, codes: verdict.codes, reasons: verdict.reasons },
        modelRequests: w.modelRequests,
        summary: verdict.decision === "proved" ? `attack test ${w.testPath} fails on the unchanged code (${baseAttack.failedTests.join("; ") || "assertion failed"})` : `could not prove: ${verdict.codes.join(", ")}`
      };
    },
    async fix(id) {
      if (terminalOf(id)) return { skipped: true, summary: "skipped, no proof" };
      const f = findings.get(id);
      const red = ledger.read(id, "red");
      const w = await adapter.writeFix(f, red.worktree);
      const changedFiles = adapter.changedFiles(red.worktree, red.redSha);
      return { fixSha: w.fixSha, changedFiles, modelRequests: w.modelRequests, summary: `fix commit ${w.fixSha.slice(0, 7)} changes ${changedFiles.join(", ") || "nothing"}` };
    },
    async local_gate(id) {
      if (terminalOf(id)) return { skipped: true, summary: "skipped, no proof" };
      const red = ledger.read(id, "red");
      const fix = ledger.read(id, "fix");
      const fixedAttack = await adapter.runAttack(red.worktree, red.testPath);
      const oldSuite = await adapter.runOldSuite(red.worktree);
      const baselineFailingNow = await baselineFor(red.baseSha);
      const local = evaluateLocal({ baseAttack: red.baseAttack, fixedAttack, oldSuite, changedFiles: fix.changedFiles, baselineFailingTests: baselineFailingNow, policy: config.policy });
      return {
        baselineFailing: baselineFailingNow, fixedAttack, oldSuite, local: { decision: local.decision, codes: local.codes, reasons: local.reasons },
        summary: local.merge ? `attack test passes, old suite ${oldSuite.pass}/${oldSuite.tests} pass, files allowed` : `refused locally: ${local.codes.join(", ")}`
      };
    },
    async push_pr(id) {
      const t = terminalOf(id);
      if (t) return { skipped: true, summary: `nothing pushed (${t.stage})` };
      const red = ledger.read(id, "red");
      const fix = ledger.read(id, "fix");
      let headSha = fix.fixSha;
      let extra = {};
      if (typeof adapter.syncBase === "function") {
        const f = findings.get(id);
        const sync = await adapter.syncBase(f, { worktree: red.worktree, branch: red.branch, baseSha: red.baseSha });
        extra = { sync: { moved: sync.moved, rebased: sync.rebased, conflict: sync.conflict, baseSha: sync.baseSha } };
        if (sync.moved) log.emit("base_moved", { findingId: id, from: red.baseSha, to: sync.baseSha, rebased: sync.rebased, conflict: sync.conflict });
        if (sync.conflict) return { ...extra, refused: refusal(CODES.BASE_MOVED_CONFLICT), summary: "base moved and the rebase conflicts: aborted, nothing pushed (BASE_MOVED_CONFLICT)" };
        if (sync.rebased) {
          // The code changed under the fix: run the local gate again, against the fresh base.
          headSha = sync.headSha;
          // Diff against the new base, minus our own red commit: the attack test is ours, not part of the fix
          // (without this every rebased fix was refused as FORBIDDEN_FILES; found live in team-2).
          const norm = (p) => String(p).replace(/\\/g, "/");
          const changed = adapter.changedFiles(red.worktree, sync.baseSha).filter((p) => norm(p) !== norm(red.testPath));
          const fixedAttack = await adapter.runAttack(red.worktree, red.testPath);
          const oldSuite = await adapter.runOldSuite(red.worktree);
          const baselineFailingNow = await baselineFor(sync.baseSha);
          const local = evaluateLocal({ baseAttack: red.baseAttack, fixedAttack, oldSuite, changedFiles: changed, baselineFailingTests: baselineFailingNow, policy: config.policy });
          extra = { ...extra, regate: { fixedAttack, oldSuite, changedFiles: changed }, baselineFailing: baselineFailingNow, headSha };
          if (!local.merge) return { ...extra, refused: { decision: local.decision, codes: local.codes, reasons: local.reasons }, summary: `rebased onto the new base, local gate refused: ${local.codes.join(", ")}` };
        }
      }
      const pr = await adapter.pushAndOpenPr(findings.get(id), { branch: red.branch, headSha });
      return { ...extra, ...pr, summary: `${config.dryRun ? "dry run, would open" : "opened"} PR ${pr.pullNumber} for ${fix.fixSha.slice(0, 7)}${pr.duplicate ? " (already existed, reused)" : ""}` };
    },
    async poll_sonar(id) {
      if (terminalOf(id)) return { skipped: true, summary: "not asked, refused earlier" };
      const f = findings.get(id);
      if (config.liveLocal) return { sonar: null, state: "skipped", detail: "live-local run: SonarQube Cloud was not asked", summary: "SonarQube PR gate: SKIPPED (live-local, nothing was pushed)" };
      const pr = ledger.read(id, "push_pr");
      const r = await pollGate(id, f, { headSha: pr.headSha, pullNumber: pr.pullNumber });
      return { ...r, summary: `SonarQube PR gate: ${r.state} (${r.detail})` };
    },
    // Team guard, before merge (after the SonarQube gate): a hold stops the merge, a moved base is merged in and judged again.
    async merge_guard(id) {
      if (!teamOn() || typeof adapter.prSignals !== "function") return { blocked: false, checked: false, summary: "team guard off or not supported by this adapter" };
      if (terminalOf(id) || config.liveLocal) return { blocked: false, checked: false, summary: "no pull request to guard" };
      const poll = ledger.read(id, "poll_sonar");
      if (poll?.state !== "ok") return { blocked: false, checked: false, summary: `SonarQube gate is ${poll?.state ?? "unknown"}, not green; nothing to guard` };
      const f = findings.get(id);
      const pr = ledger.read(id, "push_pr");
      const prUrl = pr.url ?? null;
      const check = (fields) => emitOnce("team_check", { findingId: id, phase: "before_merge", prNumber: pr.pullNumber, prUrl, ...fields }, (e) => e.phase === "before_merge");

      // (2) hold: label or an unresolved /hold comment
      const hold = holdState(await adapter.prSignals(f, { pullNumber: pr.pullNumber }), config.team.holdLabel);
      if (hold.held) {
        const key = `hold-comment:${id}`;
        const c = await adapter.commentOnce(key, { pullNumber: pr.pullNumber, body: holdCommentBody({ key, holdLabel: config.team.holdLabel, reason: hold.via === "label" ? `label ${config.team.holdLabel}` : "a /hold comment" }) });
        check({ result: "held", code: CODES.TEAM_HOLD, detail: hold.detail });
        return { blocked: true, outcome: "held", code: CODES.TEAM_HOLD, detail: hold.detail, via: hold.via, commented: !c.duplicate, summary: `held: ${hold.detail}; pull request left open, ${c.duplicate ? "explaining comment already there" : "one explaining comment posted"}` };
      }

      // (3) base moved: update the branch once, then wait for the SonarQube gate on the new head
      const info = await adapter.prBehind(f, { pullNumber: pr.pullNumber, headSha: pr.headSha });
      const started = typeof adapter.branchUpdateStarted === "function" ? await adapter.branchUpdateStarted(f) : false;
      if (!info.behind && !started) {
        check({ result: "clear", code: null, detail: "no hold, branch is up to date with the base" });
        return { blocked: false, checked: true, summary: "no hold, branch up to date with the base" };
      }
      const up = await adapter.updateBranch(f, { pullNumber: pr.pullNumber, expectedHeadSha: info.headSha });
      if (!up.ok) {
        const detail = `update-branch failed: ${String(up.detail ?? "no detail").split("\n")[0]}`;
        check({ result: "refused", code: CODES.BASE_CONFLICT, detail });
        return { blocked: true, outcome: "refused", code: CODES.BASE_CONFLICT, detail, summary: `refused: ${detail}` };
      }
      log.emit("branch_updated", { findingId: id, pullNumber: pr.pullNumber, from: info.headSha, to: up.headSha, duplicate: Boolean(up.duplicate) });
      const r = await pollGate(id, f, { headSha: up.headSha, pullNumber: pr.pullNumber, extra: { headSha: up.headSha, repoll: true } });
      check({ result: "updated", code: null, detail: `base had moved; branch updated to ${up.headSha.slice(0, 7)}, SonarQube gate asked again: ${r.state}` });
      return { blocked: false, checked: true, updated: true, headSha: up.headSha, ...r, summary: `branch was behind the base, updated to ${up.headSha.slice(0, 7)}; SonarQube PR gate on the new head: ${r.state} (${r.detail})` };
    },
    async decide(id) {
      const f = findings.get(id);
      const early = ledger.read(id, "team_guard");
      const late = ledger.read(id, "merge_guard");
      for (const g of [early, late]) {
        if (g?.blocked) {
          const decision = g.outcome === "held" ? "held" : g.outcome === "skipped" ? "skipped" : "refuse";
          return { decision, codes: [g.code], reasons: [{ code: g.code, plain: plainReason(g.code), detail: g.detail }], merged: null, summary: `${decision}: ${g.code} (${g.detail})` };
        }
      }
      const red = ledger.read(id, "red");
      const gate = ledger.read(id, "local_gate");
      const pushed = ledger.read(id, "push_pr");
      const regate = pushed?.regate;
      let verdict;
      if (red.verdict.decision !== "proved") verdict = evaluateRed({ baseAttack: red.baseAttack });
      else if (pushed?.refused) verdict = pushed.refused;
      else if (gate.local.decision !== "merge") {
        verdict = evaluateLocal({ baseAttack: red.baseAttack, fixedAttack: gate.fixedAttack, oldSuite: gate.oldSuite, changedFiles: ledger.read(id, "fix").changedFiles, baselineFailingTests: baselineOf(id), policy: config.policy });
      } else {
        verdict = evaluateFinal({
          baseAttack: red.baseAttack, fixedAttack: regate?.fixedAttack ?? gate.fixedAttack, oldSuite: regate?.oldSuite ?? gate.oldSuite,
          changedFiles: regate?.changedFiles ?? ledger.read(id, "fix").changedFiles, baselineFailingTests: baselineOf(id), policy: config.policy,
          sonar: late?.updated ? late.sonar : ledger.read(id, "poll_sonar").sonar
        });
      }
      let merged = null;
      if (config.liveLocal && gate.local.decision === "merge" && red.verdict.decision === "proved") {
        // Local pass with no SonarQube verdict. This is never a pass: it gets its own outcome and nothing is merged.
        return { decision: "local_pass_sonar_skipped", codes: ["SONAR_SKIPPED"], reasons: [{ code: "SONAR_SKIPPED", plain: "Local gate passed. SonarQube Cloud was skipped on purpose, so this is NOT a pass and nothing was merged." }], merged: null, summary: "local gate passed; SonarQube SKIPPED; not merged, not counted as a pass" };
      }
      if (verdict.merge) {
        const pr = ledger.read(id, "push_pr");
        merged = await adapter.merge(f, { pullNumber: pr.pullNumber, headSha: late?.updated ? late.headSha : pr.headSha });
      }
      return {
        decision: verdict.decision, codes: verdict.codes, reasons: verdict.reasons, merged,
        summary: verdict.merge ? (config.dryRun ? "gate says merge (dry run: not merged)" : "gate says merge, merged") : `${verdict.decision}: ${verdict.codes.join(", ")}`
      };
    },
    async record(id) {
      const d = ledger.read(id, "decide");
      const outcome = { merge: "merged", refuse: "refused", local_pass_sonar_skipped: "local_pass_sonar_skipped" }[d.decision] ?? d.decision;
      if (!readLog(logFile).events.some((e) => e.type === "finding_done" && e.findingId === id)) {
        const pushed = ledger.read(id, "push_pr");
        const prRef = pushed?.pullNumber ? { pullNumber: pushed.pullNumber, ...(pushed.url ? { prUrl: pushed.url } : {}) } : {};
        log.emit("finding_done", { findingId: id, outcome, dryRun: config.dryRun, codes: d.codes, reasons: d.reasons.map((r) => r.plain), ...prRef });
      }
      return { outcome, summary: `recorded ${outcome}` };
    }
  };

  // ---- Omega workflow: one tool step per row of the pipeline table
  const tools = new ToolRegistry();
  for (const step of STEPS) {
    tools.register(tool({
      name: `rg_${step}`,
      description: `RedGreen Night step: ${step}`,
      inputSchema: { findingId: "string" },
      execute: async ({ findingId }) => {
        const r = await runStep(findingId, step, () => impl[step](findingId));
        return { step, ok: true, summary: r.summary ?? null };
      }
    }));
  }
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry() });
  let currentFinding = null;
  const runner = new AgentWorkflowRunner({
    runtime,
    agents: [],
    onEvent: (event) => {
      if (event.kind !== "workflow.checkpointed" || !currentFinding) return;
      const file = join(checkpointDir, `${currentFinding.replace(/[^\w.-]/g, "_")}.json`);
      writeFileSync(`${file}.tmp`, JSON.stringify({ workflowRunId: event.workflowRunId, checkpoint: event.checkpoint }));
      renameSync(`${file}.tmp`, file);
      log.emit("checkpoint", { findingId: currentFinding, phase: event.checkpoint.phase, completed: event.checkpoint.completedNodeIds, next: event.checkpoint.nextNodeIds });
    }
  });
  const retry = { maxAttempts: Math.max(1, config.stepRetries), backoffMs: 100 };
  const workflow = defineWorkflow({
    id: "redgreen-finding",
    name: "RedGreen Night finding",
    steps: [
      inputStep(),
      ...STEPS.map((s) => toolStep(s, `rg_${s}`, { arguments: { findingId: "{{input.findingId}}" }, retry })),
      outputStep("final", { inputFrom: "nodes.record.content" })
    ]
  }).workflow;

  // ---- run-level step: fetch findings and the baseline of the old suite
  const fetched = await runStep("_run", "fetch", async () => {
    const list = await adapter.listFindings();
    const baseline = await adapter.baselineOldSuite();
    return {
      findings: list, baseline: { baseSha: baseline.baseSha ?? null, status: baseline.status, tests: baseline.tests, pass: baseline.pass, failedTests: baseline.failedTests },
      summary: `${list.length} findings; old suite on base: ${baseline.pass}/${baseline.tests} pass${baseline.failedTests.length ? `, ${baseline.failedTests.length} already failing` : ""}`
    };
  });
  for (const f of fetched.findings) findings.set(f.id, f);
  baselineFailing = fetched.baseline.failedTests ?? [];
  baselineSha = fetched.baseline.baseSha ?? null;
  // The adapter keeps its own scenario table in memory; make sure it is loaded after a restart.
  if (typeof adapter.listFindingsIfNeeded === "function") await adapter.listFindingsIfNeeded();

  // ---- the loop
  const counts = { merged: 0, refused: 0, could_not_prove: 0, error: 0, local_pass_sonar_skipped: 0, skipped: 0, held: 0 };
  let stopped = null;
  const order = fetched.findings.slice(0, config.limits.maxFindings);
  if (fetched.findings.length > order.length) log.emit("limit_reached", { limit: "maxFindings", value: config.limits.maxFindings, notRun: fetched.findings.length - order.length });

  // Takes one finding through the workflow. Returns the limit that stops the run, or null to carry on.
  async function processFinding(f) {
    const doneNow = readLog(logFile).events;
    const done = doneNow.find((e) => e.type === "finding_done" && e.findingId === f.id);
    if (done) { counts[done.outcome] = (counts[done.outcome] ?? 0) + 1; return null; }

    const used = doneNow.filter((e) => e.type === "step_finished").reduce((n, e) => n + (e.modelRequests ?? 0), 0);
    if (used >= config.limits.maxModelRequests) return { limit: "maxModelRequests", value: config.limits.maxModelRequests, used };
    if (now() - runStartMs >= config.limits.wallClockMs) return { limit: "wallClockMs", value: config.limits.wallClockMs };

    const startedBefore = doneNow.some((e) => e.type === "finding_started" && e.findingId === f.id);
    log.emit(startedBefore ? "finding_resumed" : "finding_started", { findingId: f.id, ruleKey: f.ruleKey, file: f.file, sourceLine: f.line, message: f.message });

    currentFinding = f.id;
    const cpFile = join(checkpointDir, `${f.id.replace(/[^\w.-]/g, "_")}.json`);
    let saved = null;
    if (existsSync(cpFile)) { try { saved = JSON.parse(readFileSync(cpFile, "utf8")); } catch { saved = null; } }
    let result;
    try {
      if (saved && saved.checkpoint.phase !== "finished") {
        log.emit("workflow_resume", { findingId: f.id, completed: saved.checkpoint.completedNodeIds, next: saved.checkpoint.nextNodeIds });
        result = await runner.resume(workflow, { input: { findingId: f.id } }, { checkpoint: saved.checkpoint });
      } else if (saved) {
        // finished in the previous process, only the final log line might be missing
        await runStep(f.id, "record", () => impl.record(f.id));
        result = { status: "succeeded" };
      } else {
        result = await runner.run(workflow, { input: { findingId: f.id } });
      }
    } catch (err) {
      result = { status: "failed", error: String(err?.message ?? err) };
    }
    if (result.status !== "succeeded") {
      const why = result.error ?? JSON.stringify(result.failure ?? result.status);
      log.emit("finding_done", { findingId: f.id, outcome: "error", codes: [], reasons: [`workflow ${result.status}: ${why}`], dryRun: config.dryRun });
    }
    const outcome = readLog(logFile).events.findLast((e) => e.type === "finding_done" && e.findingId === f.id)?.outcome ?? "error";
    counts[outcome] = (counts[outcome] ?? 0) + 1;
    return null;
  }

  // ---- patrol mode: the queue is drained, so keep fetching until a limit ends the night
  async function patrol() {
    const intervalMs = config.patrolIntervalMs;
    const { maxFindings, wallClockMs } = config.limits;
    const deadline = runStartMs + wallClockMs;
    const outOfTime = { limit: "wallClockMs", value: wallClockMs };
    const chunkMs = Math.max(1, Math.min(config.heartbeatMs || 1000, 1000));
    for (;;) {
      if (now() >= deadline) return outOfTime;
      const events = readLog(logFile).events;
      const cycle = 1 + events.filter((e) => e.type === "patrol_cycle_done").length;

      // Written before sleeping, so a restart sleeps only what is left.
      let idle = events.find((e) => e.type === "patrol_idle" && e.cycle === cycle);
      if (!idle) {
        const processed = new Set(events.filter((e) => e.type === "finding_done").map((e) => e.findingId)).size;
        idle = log.emit("patrol_idle", { cycle, intervalMs, sleepUntil: new Date(now() + intervalMs).toISOString(), processed });
      }
      const from = now();
      const wakeAt = Math.min(from + remainingSleepMs(idle.sleepUntil, from), deadline);
      while (now() < wakeAt) await patrolSleep(Math.min(wakeAt - now(), chunkMs));
      if (now() >= deadline) return outOfTime;

      // Ledgered: a restart in the middle of the cycle works on the same list.
      const found = await runStep("_patrol", `fetch_${cycle}`, async () => {
        const list = await adapter.listFindings();
        const evs = readLog(logFile).events;
        const known = knownFrom(evs, fetched.findings);
        // A merged finding that comes back under a new id is processed again, and said so.
        const back = teamOn() ? reopenedFindings(list, evs, known) : [];
        const fresh = selectNew(list, known, new Set(back.map((r) => r.finding.id)));
        const reopened = back.filter((r) => fresh.some((f) => f.id === r.finding.id)).map((r) => ({ findingId: r.finding.id, ruleKey: r.finding.ruleKey, file: r.finding.file, sourceLine: r.finding.line ?? null, earlierFindingId: r.earlier.findingId, earlierSourceLine: r.earlier.sourceLine, earlierPullNumber: r.earlier.pullNumber, earlierPrUrl: r.earlier.prUrl }));
        return { findings: fresh, reopened, seen: list.length, summary: `patrol ${cycle}: ${list.length} findings fetched, ${fresh.length} new${reopened.length ? `, ${reopened.length} reopened` : ""}` };
      });
      for (const r of found.reopened ?? []) emitOnce("finding_reopened", { findingId: r.findingId, cycle, ...r }, () => true);
      const report = { cycle, fetched: found.seen, newFindings: found.findings.length, findingIds: found.findings.map((f) => f.id) };
      if (!readLog(logFile).events.some((e) => e.type === "patrol_cycle" && e.cycle === cycle)) log.emit("patrol_cycle", report);

      for (const f of found.findings) {
        findings.set(f.id, f);
        const started = new Set(readLog(logFile).events.filter((e) => e.type === "finding_started").map((e) => e.findingId));
        if (!started.has(f.id) && started.size >= maxFindings) return { limit: "maxFindings", value: maxFindings };
        const limit = await processFinding(f);
        if (limit) return limit;
      }
      log.emit("patrol_cycle_done", report);
    }
  }

  for (const f of order) {
    stopped = await processFinding(f);
    if (stopped) break;
  }
  if (!stopped && config.patrolIntervalMs > 0) {
    stopped = await patrol().catch((err) => { clearInterval(heartbeat); throw err; });
  }
  currentFinding = null;

  if (stopped) log.emit("limit_reached", stopped);
  clearInterval(heartbeat);
  const events = readLog(logFile).events;
  const patrolCycles = events.filter((e) => e.type === "patrol_cycle_done").length;
  if (events.some((e) => e.type === "patrol_cycle")) {
    // Patrol findings finished before a restart are not visited again, so count from the log.
    const outcomes = new Map(events.filter((e) => e.type === "finding_done").map((e) => [e.findingId, e.outcome]));
    for (const key of Object.keys(counts)) counts[key] = 0;
    for (const outcome of outcomes.values()) counts[outcome] = (counts[outcome] ?? 0) + 1;
  }
  log.emit("run_finished", { counts, stopped, patrolCycles, elapsedMs: now() - runStartMs });
  return { counts, logFile, stopped, patrolCycles };
}

export { CODES };
