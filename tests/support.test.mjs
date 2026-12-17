import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseTap } from "../src/testrun.mjs";
import { buildTirionArgs, interpretTirionExit, tirionEnv, redPrompt } from "../src/tirion.mjs";
import { buildConfig, parseArgs } from "../src/config.mjs";
import { createLog, readLog, summariseState } from "../src/log.mjs";
import { buildReport } from "../src/report.mjs";

// ---- TAP parsing (samples taken from real node --test --test-reporter=tap output)
test("parseTap: assertion failure is fail with the test name", () => {
  const tap = "# Subtest: a b\nnot ok 1 - a b\n# Subtest: ok one\nok 2 - ok one\n# tests 2\n# suites 0\n# pass 1\n# fail 1\n";
  const r = parseTap(tap, 1);
  assert.equal(r.status, "fail");
  assert.deepEqual(r.failedTests, ["a b"]);
});
test("parseTap: a crashed test file is error, not fail", () => {
  const tap = "TAP version 13\n# Subtest: syn.test.mjs\nnot ok 1 - syn.test.mjs\n  ---\n  failureType: 'testCodeFailure'\n  ...\n1..1\n# tests 1\n# pass 0\n# fail 1\n";
  assert.equal(parseTap(tap, 1).status, "error");
});
test("parseTap: no results is error; all ok is pass", () => {
  assert.equal(parseTap("", 1).status, "error");
  assert.equal(parseTap("ok 1 - x\n# tests 1\n# pass 1\n# fail 0\n", 0).status, "pass");
});
test("parseTap: exit code 1 with no named failure is still not a pass", () => {
  assert.equal(parseTap("ok 1 - x\n# tests 1\n# pass 1\n# fail 0\n", 1).status, "fail");
});

// ---- Tirion
test("buildTirionArgs: array form, workspace access, fail-on-ask, session and limits", () => {
  const a = buildTirionArgs({ prompt: "p", cwd: "D:/x y", sessionId: "rg-1", resultFile: "r.json", timeoutSec: 60, maxModelRequests: 5 });
  assert.deepEqual(a.slice(0, 4), ["--prompt", "p", "-C", "D:/x y"]);
  for (const pair of [["--access", "workspace"], ["--prompt-permission-mode", "fail-on-ask"], ["--session-id", "rg-1"], ["--timeout", "60"], ["--max-model-requests", "5"]]) {
    const i = a.indexOf(pair[0]);
    assert.ok(i >= 0 && a[i + 1] === pair[1], pair[0]);
  }
  assert.ok(buildTirionArgs({ prompt: "p", cwd: "c", sessionId: "s", resultFile: "r", resume: true }).includes("--resume"));
  assert.throws(() => buildTirionArgs({ prompt: "p" }));
});
test("interpretTirionExit", () => {
  assert.equal(interpretTirionExit(0).ok, true);
  assert.equal(interpretTirionExit(75).retry, true);
  assert.equal(interpretTirionExit(143).ok, false);
  assert.equal(interpretTirionExit(99).ok, false);
});
test("tirionEnv passes an allowlist and switches telemetry off, never secrets", () => {
  const env = tirionEnv({ PATH: "p", LOCALAPPDATA: "l", ANTHROPIC_API_KEY: "secret", SONAR_TOKEN: "secret" });
  assert.equal(env.PATH, "p");
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.SONAR_TOKEN, undefined);
  assert.equal(env.TIRION_DISABLE_TELEMETRY, "1");
});
test("red prompt forbids fixing", () => assert.match(redPrompt({ ruleKey: "r", file: "f", message: "m" }, "t.js"), /not allowed to fix/));

// ---- config
test("config: dry run by default; live needs two flags and a target", () => {
  assert.equal(buildConfig({}).dryRun, true);
  assert.throws(() => buildConfig({ live: true }), /i-understand-this-pushes/);
  assert.throws(() => buildConfig({ live: true, "i-understand-this-pushes": true }), /--target/);
  assert.equal(buildConfig({ live: true, "i-understand-this-pushes": true, target: "D:/t" }).dryRun, false);
});
test("config: limits and flags", () => {
  const c = buildConfig(parseArgs(["--max-findings", "3", "--max-model-requests=9", "--wall-clock-minutes", "2", "--run-id", "x"]));
  assert.equal(c.limits.maxFindings, 3);
  assert.equal(c.limits.maxModelRequests, 9);
  assert.equal(c.limits.wallClockMs, 120_000);
  assert.equal(c.runId, "x");
  assert.throws(() => buildConfig({ "max-findings": "abc" }), /bad number/);
  assert.throws(() => parseArgs(["oops"]));
});

// ---- log
test("log: append, read with line numbers, skip a torn last line", () => {
  const dir = mkdtempSync(join(tmpdir(), "rg-log-"));
  const file = join(dir, "run.jsonl");
  const log = createLog(file, { runId: "r1", pid: 7 });
  log.emit("step_started", { findingId: "a", step: "red", attempt: 1 });
  appendFileSync(file, '{"ts":"x","type":"step_fini'); // cut off by a kill
  const { events, torn } = readLog(file);
  assert.equal(events.length, 1);
  assert.equal(events[0].line, 1);
  assert.equal(torn, 1);
  assert.equal(summariseState(events).interrupted.length, 1);
});
test("summariseState: finished steps are not interrupted, finished findings are remembered", () => {
  const ev = [
    { type: "step_started", findingId: "a", step: "red", attempt: 1 }, { type: "step_finished", findingId: "a", step: "red" },
    { type: "step_started", findingId: "a", step: "fix", attempt: 1 }, { type: "finding_done", findingId: "b" }
  ];
  const s = summariseState(ev);
  assert.deepEqual(s.interrupted.map((e) => e.step), ["fix"]);
  assert.ok(s.doneFindings.has("b"));
  assert.equal(s.attempts.get("a::red"), 1);
});

// ---- report
const E = (line, type, fields = {}) => ({ line, ts: new Date(Date.UTC(2026, 11, 18, 1, 0, line)).toISOString(), runId: "r", pid: 1, type, ...fields });
test("report: cites log lines, covers every section, no em dashes, admits mistakes and crash", () => {
  const events = [
    E(1, "run_started", { mode: "dry-run", projectKey: "k" }),
    E(2, "finding_started", { findingId: "a", ruleKey: "js:S1", file: "x.js", sourceLine: 3, message: "bad" }),
    E(3, "step_finished", { findingId: "a", step: "red", summary: "attack fails on base", durationMs: 1000, modelRequests: 1 }),
    E(4, "finding_done", { findingId: "a", outcome: "refused", codes: ["OLD_TESTS_FAIL"], reasons: ["The existing test suite fails after the fix."] }),
    E(5, "step_finished", { findingId: "a", step: "local_gate", summary: "refused locally", durationMs: 10, modelRequests: 0 }),
    E(6, "finding_started", { findingId: "b", ruleKey: "js:S2", file: "y.js", message: "m" }),
    E(7, "step_started", { findingId: "b", step: "fix", attempt: 1 }),
    E(8, "run_resumed", { pid: 2, previousPid: 1, lastEventAt: E(7, "x").ts, interrupted: [{ findingId: "b", step: "fix", startedAt: E(7, "x").ts, startLine: 7, attempt: 1 }] }),
    E(9, "step_started", { findingId: "b", step: "fix", attempt: 2, pid: 2 }),
    E(10, "step_finished", { findingId: "b", step: "fix", attempt: 2, durationMs: 500, modelRequests: 2, summary: "ok" }),
    E(11, "finding_done", { findingId: "b", outcome: "could_not_prove", codes: ["ATTACK_PASSES_ON_BASE"], reasons: ["The attack test passed on the unchanged code, so it does not prove the problem."] }),
    E(12, "run_finished", { counts: {}, elapsedMs: 11000 })
  ];
  const md = buildReport(events);
  for (const heading of ["## In one glance", "## Fixed", "## Refused", "## Could not prove", "## My mistakes", "## What the crash cost", "## Time and model usage"]) assert.ok(md.includes(heading), heading);
  assert.match(md, /\[L4\]/);
  assert.match(md, /my fix broke the existing tests/);
  assert.match(md, /Restart 1 \[L8\]/);
  assert.match(md, /attempt 2 \[L9\]/);
  assert.match(md, /NOT real usage/);
  assert.ok(!md.includes("\u2014"));
});
test("report: empty log is honest", () => {
  assert.match(buildReport([]), /nothing to report/);
});
test("report: unfinished run says so", () => {
  const md = buildReport([E(1, "run_started", { mode: "dry-run", projectKey: "k" }), E(2, "finding_started", { findingId: "a", ruleKey: "r", file: "f" })]);
  assert.match(md, /NOT FINISHED/);
  assert.match(md, /started and never recorded as done/);
});
void writeFileSync;

import { cleanEnv } from "../src/testrun.mjs";
test("cleanEnv removes NODE_TEST_CONTEXT so nested node --test prints TAP", () => {
  const env = cleanEnv({ NODE_TEST_CONTEXT: "child-v8", PATH: "p" });
  assert.equal(env.NODE_TEST_CONTEXT, undefined);
  assert.equal(env.PATH, "p");
});
