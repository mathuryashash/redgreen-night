#!/usr/bin/env node
// Pull-the-plug test (dry run). Starts the orchestrator, kills the whole process tree mid-step with
// taskkill /F /T, restarts it with the same run id, does that twice, then reads the run log and checks:
//   - after each kill the restart reports exactly the step that was in flight,
//   - that same step is started again as the next attempt and Omega resumes at that step,
//   - steps that had already finished are not run again,
//   - no step finished twice, no finding was recorded twice, no pull request effect was duplicated.
// Exit code 0 means every check passed. Only the PIDs this script started are ever killed.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readLog } from "../src/log.mjs";
import { safeSpawnSync } from "../src/safe-exec.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const runId = `plug-${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}`;
const runDir = join(root, "runs", runId);
const logFile = join(runDir, "run.jsonl");
const effectsFile = join(runDir, "effects.jsonl");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ARGS = ["src/cli.mjs", "--dry-run", "--run-id", runId, "--max-findings", "3", "--step-delay-ms", "1500", "--poll-interval-ms", "50", "--sonar-timeout-ms", "400"];
const KILLS = [
  { findingId: "demo-f1", step: "push_pr", afterEffect: "pr:demo-f1", why: "after the pull-request effect was written, before the step was saved" },
  { findingId: "demo-f2", step: "fix", why: "while the fixer was working" }
];

const checks = [];
const check = (name, ok, evidence) => { checks.push({ name, ok: Boolean(ok), evidence }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${evidence ? `  (${evidence})` : ""}`); };

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const effects = () => (existsSync(effectsFile) ? readFileSync(effectsFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

function start() {
  const child = spawn(process.execPath, ARGS, { cwd: root, stdio: "ignore", windowsHide: true });
  const exited = new Promise((res) => child.once("exit", (code, signal) => res({ code, signal })));
  return { child, pid: child.pid, exited };
}

async function waitFor(pred, ms, what) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = pred();
    if (v) return v;
    await sleep(40);
  }
  throw new Error(`timed out waiting for ${what}`);
}

function killTree(pid) {
  try {
    if (process.platform !== "win32") { process.kill(pid, "SIGKILL"); return true; } // hard kill, no cleanup, like a power cut
    const r = safeSpawnSync("taskkill", ["/F", "/T", "/PID", String(pid)], { encoding: "utf8", windowsHide: true });
    return r.status === 0;
  } catch { return false; }
}

mkdirSync(runDir, { recursive: true });
console.log(`plug test, run ${runId}, log ${logFile}`);
const killRecords = [];
let proc = start();
console.log(`started pid ${proc.pid}`);

for (const k of KILLS) {
  const startedEv = await waitFor(() => {
    const evs = readLog(logFile).events;
    const s = evs.find((e) => e.type === "step_started" && e.findingId === k.findingId && e.step === k.step && e.attempt === 1);
    const fin = evs.find((e) => (e.type === "step_finished" || e.type === "step_replayed") && e.findingId === k.findingId && e.step === k.step);
    if (!s || fin) return null;
    if (k.afterEffect && !effects().some((e) => e.key === k.afterEffect)) return null;
    return s;
  }, 120_000, `${k.findingId}/${k.step} to be in flight`);
  await sleep(250);
  const beforeKill = readLog(logFile).events.at(-1);
  const killed = killTree(proc.pid);
  await proc.exited;
  console.log(`KILLED pid ${proc.pid} (taskkill /F /T ok=${killed}, alive after=${alive(proc.pid)}) during ${k.findingId}/${k.step} ${k.why}`);
  killRecords.push({ ...k, pid: proc.pid, startedLine: startedEv.line, lastLineBeforeKill: beforeKill.line, killedOk: killed && !alive(proc.pid) });
  await sleep(300);
  proc = start();
  console.log(`restarted as pid ${proc.pid}`);
}

const final = await Promise.race([proc.exited, sleep(180_000).then(() => ({ timeout: true }))]);
if (final.timeout) { killTree(proc.pid); check("final run completed within 180 s", false); }

// ---------------------------------------------------------------- verify from the log
const { events, torn } = readLog(logFile);
const of = (type) => events.filter((e) => e.type === type);

check("every kill really ended the process tree", killRecords.every((k) => k.killedOk));
check("final process exited cleanly", final.code === 0, `exit code ${final.code}`);
check("exactly one run_finished", of("run_finished").length === 1);
check("log has a restart line per kill", of("run_resumed").length === KILLS.length, `${of("run_resumed").length} run_resumed`);
if (torn) console.log(`note: ${torn} torn log line(s) skipped`);

KILLS.forEach((k, i) => {
  const resumed = of("run_resumed")[i];
  const inflight = resumed?.interrupted?.find((x) => x.findingId === k.findingId && x.step === k.step);
  check(`kill ${i + 1}: restart reports ${k.findingId}/${k.step} as in flight`, inflight, resumed ? `L${resumed.line}, killed pid ${resumed.previousPid}` : "no run_resumed");
  check(`kill ${i + 1}: restart reports no other unfinished step`, resumed && resumed.interrupted.length === 1, `${resumed?.interrupted?.length} in flight`);
  const wf = of("workflow_resume").find((e) => e.findingId === k.findingId && resumed && e.line > resumed.line);
  check(`kill ${i + 1}: Omega resumes ${k.findingId} with next = ${k.step}`, wf && wf.next[0] === k.step, wf ? `completed [${wf.completed.join(", ")}] next [${wf.next.join(", ")}] L${wf.line}` : "no workflow_resume");
  const again = events.filter((e) => e.type === "step_started" && e.findingId === k.findingId && e.step === k.step);
  check(`kill ${i + 1}: ${k.step} started again as attempt 2`, again.length === 2 && again[1].attempt === 2 && resumed && again[1].line > resumed.line, `attempts ${again.map((e) => e.attempt).join(",")}`);
  const stepsBefore = ["red", "fix", "local_gate", "push_pr", "poll_sonar", "decide", "record"].slice(0, ["red", "fix", "local_gate", "push_pr", "poll_sonar", "decide", "record"].indexOf(k.step));
  const rerunBefore = stepsBefore.filter((s) => events.filter((e) => e.type === "step_started" && e.findingId === k.findingId && e.step === s).length !== 1);
  check(`kill ${i + 1}: steps finished before the kill were not started again`, rerunBefore.length === 0, stepsBefore.join(", ") || "none");
});

const finishedCounts = new Map();
for (const e of of("step_finished")) finishedCounts.set(`${e.findingId}/${e.step}`, (finishedCounts.get(`${e.findingId}/${e.step}`) ?? 0) + 1);
const dupFinished = [...finishedCounts].filter(([, n]) => n > 1);
check("no step finished twice", dupFinished.length === 0, dupFinished.map(([k]) => k).join(", "));
const fetchReplays = events.filter((e) => e.type === "step_replayed" && e.findingId === "_run" && e.step === "fetch").length;
check("run-level fetch was answered from its saved result after each restart", fetchReplays === KILLS.length, `${fetchReplays} replays`);

const doneIds = of("finding_done").map((e) => e.findingId);
check("each finding recorded exactly once", doneIds.length === 3 && new Set(doneIds).size === 3, doneIds.join(", "));
const outcomes = Object.fromEntries(of("finding_done").map((e) => [e.findingId, e.outcome]));
check("outcomes match the uninterrupted dry run", outcomes["demo-f1"] === "merged" && outcomes["demo-f2"] === "merged" && outcomes["demo-f3"] === "could_not_prove", JSON.stringify(outcomes));

const keys = effects().map((e) => e.key);
check("no duplicated outside effect (PR, merge)", new Set(keys).size === keys.length, keys.join(", "));
check("exactly one PR effect per finding that reached push", ["pr:demo-f1", "pr:demo-f2"].every((k) => keys.filter((x) => x === k).length === 1));
const pr1 = of("step_finished").find((e) => e.findingId === "demo-f1" && e.step === "push_pr");
check("the rerun push_pr found the existing PR effect instead of making a new one", pr1 && /already existed/.test(pr1.summary), pr1?.summary);

const passed = checks.every((c) => c.ok);
const result = { runId, passed, kills: killRecords, checks, logFile, finishedAt: new Date().toISOString() };
writeFileSync(join(runDir, "plug-test-result.json"), JSON.stringify(result, null, 2));
console.log(`\nplug test ${passed ? "PASSED" : "FAILED"}: ${checks.filter((c) => c.ok).length}/${checks.length} checks. Evidence: ${logFile}`);
process.exit(passed ? 0 : 1);
