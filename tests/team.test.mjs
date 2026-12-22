// Team guards: the pure helpers, the orchestrator with a fake adapter, the live adapter with a fake gh, and one
// real kill of a dry run between the hold comment and its checkpoint. Nothing here touches GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { frozenBy, globToRegExp, holdCommentBody, holdState, humanOverlap, parseFreeze } from "../src/team.mjs";
import { mergedFindings, reopenedFindings, selectNew, knownFrom } from "../src/patrol.mjs";
import { buildConfig } from "../src/config.mjs";
import { createLog, readLog } from "../src/log.mjs";
import { runOrchestrator, STEPS } from "../src/orchestrator.mjs";
import { createLiveAdapter } from "../src/adapters/live.mjs";
import { createDryAdapter } from "../src/adapters/dry.mjs";
import { buildReport } from "../src/report.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

// ------------------------------------------------------------------ pure helpers

test("freeze globs: folders, wildcards, basenames, anchors, comments", () => {
  const globs = parseFreeze("# money code\nlib/legacy/**\n*.sql  # all migrations\n\n/config/prod.json\nvendor/\r\nsrc/*/secret.js\n");
  assert.deepEqual(globs, ["lib/legacy/**", "*.sql", "/config/prod.json", "vendor/", "src/*/secret.js"]);
  assert.equal(frozenBy(globs, "lib/legacy/payments.mjs"), "lib/legacy/**");
  assert.equal(frozenBy(globs, "lib/legacy/deep/er/x.mjs"), "lib/legacy/**");
  assert.equal(frozenBy(globs, "lib/legacy.mjs"), null);
  assert.equal(frozenBy(globs, "db/migrations/001.sql"), "*.sql");
  assert.equal(frozenBy(globs, "config/prod.json"), "/config/prod.json");
  assert.equal(frozenBy(globs, "other/config/prod.json"), null);
  assert.equal(frozenBy(globs, "vendor/lib/a.js"), "vendor/");
  assert.equal(frozenBy(globs, "src/a/secret.js"), "src/*/secret.js");
  assert.equal(frozenBy(globs, "src/a/b/secret.js"), null);
  assert.equal(frozenBy(globs, "lib\\legacy\\x.mjs"), "lib/legacy/**", "windows separators are normalised");
  assert.equal(frozenBy([], "a.js"), null);
  assert.ok(globToRegExp("**/*.test.js").test("a/b/c.test.js") && globToRegExp("**/*.test.js").test("c.test.js"));
});

test("humanOverlap: only pull requests whose head is outside the bot prefix count", () => {
  const prs = [
    { number: 7, headRefName: "redgreen/abc", files: [{ path: "lib/a.js" }] },
    { number: 41, headRefName: "team/priya/x", files: [{ path: "lib/b.js" }, { path: "lib/c.js" }] },
    { number: 42, headRefName: "feature/y", files: ["lib/d.js"] }
  ];
  assert.equal(humanOverlap(prs, "lib/a.js", "redgreen/"), null, "a bot pull request is not a human one");
  assert.equal(humanOverlap(prs, "lib/c.js", "redgreen/").number, 41);
  assert.equal(humanOverlap(prs, "./lib/d.js", "redgreen/").number, 42);
  assert.equal(humanOverlap(prs, "lib/none.js", "redgreen/"), null);
  assert.equal(humanOverlap([], "lib/a.js", "redgreen/"), null);
  assert.equal(humanOverlap(undefined, "lib/a.js", "redgreen/"), null);
});

test("holdState: label, /hold, /unhold, later /hold, bold name prefix, our own comments ignored", () => {
  const c = (body, createdAt, author = "p") => ({ body, createdAt, author });
  const T = (n) => `2026-01-01T00:0${n}:00Z`;
  assert.equal(holdState({ labels: [], comments: [] }, "redgreen:hold").held, false);
  assert.deepEqual(holdState({ labels: ["x", { name: "redgreen:hold" }], comments: [] }, "redgreen:hold").via, "label");
  assert.equal(holdState({ labels: ["redgreen:hold"], comments: [c("/unhold", T(1))] }, "redgreen:hold").held, true, "the label wins until it is removed");
  assert.equal(holdState({ labels: [], comments: [c("/hold wait for Dana", T(1))] }, "redgreen:hold").held, true);
  assert.equal(holdState({ labels: [], comments: [c("/hold wait", T(1)), c("ok now\n/unhold", T(2))] }, "redgreen:hold").held, false);
  assert.equal(holdState({ labels: [], comments: [c("/hold a", T(1)), c("/unhold", T(2)), c("/hold again", T(3))] }, "redgreen:hold").held, true);
  // order of the array does not matter, the timestamps do
  assert.equal(holdState({ labels: [], comments: [c("/unhold", T(2)), c("/hold wait", T(1))] }, "redgreen:hold").held, false);
  assert.equal(holdState({ labels: [], comments: [c("**Marcus (simulated teammate):** /hold not yet", T(1))] }, "redgreen:hold").held, true);
  assert.equal(holdState({ labels: [], comments: [c("please do not /hold this", T(1))] }, "redgreen:hold").held, false, "only a command at the start of a line counts");
  assert.equal(holdState({ labels: [], comments: [c("/hold one", T(1)), c("first line\n  /UNHOLD", T(2))] }, "redgreen:hold").held, false);
  const ours = holdCommentBody({ key: "hold-comment:X", holdLabel: "redgreen:hold", reason: "a /hold comment" });
  assert.equal(holdState({ labels: [], comments: [c(ours, T(1), "bot")] }, "redgreen:hold").held, false, "our own comment is never read as a command");
  assert.ok(!ours.includes("\u2014"));
});

// ------------------------------------------------------------------ reopened findings (patrol)

test("reopenedFindings: a merged finding that comes back under a new id, line-ish", () => {
  const events = [
    { type: "finding_started", findingId: "A", ruleKey: "js:S1", file: "lib/a.mjs", sourceLine: 10 },
    { type: "finding_done", findingId: "A", outcome: "merged", pullNumber: 31, prUrl: "https://x/pull/31" },
    { type: "finding_started", findingId: "R", ruleKey: "js:S1", file: "lib/r.mjs", sourceLine: 5 },
    { type: "finding_done", findingId: "R", outcome: "refused" }
  ];
  assert.deepEqual(mergedFindings(events).map((m) => [m.findingId, m.pullNumber]), [["A", 31]]);
  const fetched = [
    { id: "A", ruleKey: "js:S1", file: "lib/a.mjs", line: 10 }, // the stale listing of the merged one: same id, ignored
    { id: "A2", ruleKey: "js:S1", file: "lib/a.mjs", line: 12 }, // back, line moved by two
    { id: "A3", ruleKey: "js:S1", file: "lib/a.mjs", line: 40 }, // far away: a different problem
    { id: "A4", ruleKey: "js:S2", file: "lib/a.mjs", line: 10 }, // other rule
    { id: "R2", ruleKey: "js:S1", file: "lib/r.mjs", line: 5 } // earlier one was refused, not merged
  ];
  const known = knownFrom(events);
  const back = reopenedFindings(fetched, events, known);
  assert.deepEqual(back.map((b) => [b.finding.id, b.earlier.findingId, b.earlier.pullNumber]), [["A2", "A", 31]]);
  // an exact-signature reopen would be dropped as "same problem": the reopen set lets it through, and only it
  const exact = { id: "A5", ruleKey: "js:S1", file: "lib/a.mjs", line: 10 };
  assert.deepEqual(selectNew([exact], known), []);
  assert.deepEqual(selectNew([exact], known, new Set(["A5"])).map((f) => f.id), ["A5"]);
});

// ------------------------------------------------------------------ orchestrator with a fake adapter (no git, no tests of a target)

const SHA = "a".repeat(40);
const NEW_SHA = "b".repeat(40);
const FIND = { id: "F1", ruleKey: "js:S1", file: "lib/a.mjs", line: 3, message: "problem" };
const okSnap = (headSha, pullNumber) => ({ headSha, pullRequest: { key: String(pullNumber), commit: { sha: headSha }, status: { qualityGateStatus: "OK" } }, projectStatus: { projectStatus: { status: "OK", conditions: [] } } });

// A whole pipeline in memory. `team` overrides the team methods. Every method call is recorded in `calls`.
function fullAdapter({ findings = [FIND], team = {} } = {}) {
  const calls = [];
  let attacks = 0;
  const base = {
    kind: "fake",
    async listFindings() { return structuredClone(findings); },
    async baselineOldSuite() { return { status: "pass", tests: 1, pass: 1, failedTests: [] }; },
    async prepare(f) { return { worktree: `wt-${f.id}`, branch: `redgreen/${f.id}`, baseSha: "base" }; },
    async writeRed(f) { return { testPath: `tests/${f.id}.test.mjs`, redSha: "red", modelRequests: 1 }; },
    async runAttack() { attacks += 1; return attacks % 2 === 1 ? { status: "fail", failedTests: ["attack"] } : { status: "pass", failedTests: [] }; },
    async writeFix() { return { fixSha: SHA, modelRequests: 1 }; },
    changedFiles: () => ["lib/a.mjs"],
    async runOldSuite() { return { status: "pass", tests: 1, pass: 1, failedTests: [] }; },
    async pushAndOpenPr() { return { pullNumber: 9, headSha: SHA, url: "https://example.test/pull/9", duplicate: false }; },
    async snapshot(f, { headSha, pullNumber }) { return okSnap(headSha, pullNumber); },
    async merge(f, a) { return { merged: true, ...a }; },
    async listHumanPrs() { return []; },
    async readFreezeFile() { return ""; },
    async prSignals() { return { labels: [], comments: [] }; },
    async commentOnce() { return { duplicate: false }; },
    async prBehind(f, { headSha }) { return { behind: false, headSha }; },
    async branchUpdateStarted() { return false; },
    async updateBranch(f, { expectedHeadSha }) { return { ok: true, headSha: expectedHeadSha }; },
    ...team
  };
  const adapter = {};
  for (const [name, fn] of Object.entries(base)) {
    adapter[name] = typeof fn === "function" ? (...args) => { calls.push({ name, args }); return fn.apply(adapter, args); } : fn;
  }
  adapter.calls = calls;
  adapter.called = (name) => calls.filter((c) => c.name === name);
  return adapter;
}

function harness(t, fileConfig = {}) {
  const runsDir = mkdtempSync(join(tmpdir(), "rg-team-"));
  t.after(() => rmSync(runsDir, { recursive: true, force: true, maxRetries: 3 }));
  const config = buildConfig({ "run-id": "t", "runs-dir": runsDir }, { heartbeatMs: 600_000, stepRetries: 1, pollIntervalMs: 5, sonarTimeoutMs: 80, ...fileConfig });
  const logFile = join(config.runDir, "run.jsonl");
  return {
    config, logFile, runsDir,
    run: (adapter) => runOrchestrator({ config, adapter, log: createLog(logFile, { runId: config.runId }) }),
    events: (type) => readLog(logFile).events.filter((e) => !type || e.type === type),
    done: (id = "F1") => readLog(logFile).events.find((e) => e.type === "finding_done" && e.findingId === id)
  };
}

test("the fake pipeline merges when no teammate is in the way (control)", async (t) => {
  const h = harness(t);
  const a = fullAdapter();
  const result = await h.run(a);
  assert.equal(h.done().outcome, "merged");
  assert.equal(result.counts.merged, 1);
  assert.deepEqual(h.events("team_check").map((e) => [e.phase, e.result, e.code]), [["before_red", "clear", null], ["before_merge", "clear", null]]);
  assert.equal(a.called("updateBranch").length, 0);
  assert.equal(a.called("commentOnce").length, 0);
  assert.equal(a.called("merge").length, 1);
});

test("guard 1: an open human pull request on the file skips the finding before red, no Tirion call", async (t) => {
  const h = harness(t);
  const a = fullAdapter({ team: { async listHumanPrs() { return [{ number: 7, headRefName: "redgreen/old", files: [{ path: "lib/a.mjs" }] }, { number: 41, title: "Priya", url: "https://example.test/pull/41", headRefName: "team/priya/a", files: [{ path: "lib/a.mjs" }] }]; } } });
  const result = await h.run(a);
  const d = h.done();
  assert.equal(d.outcome, "skipped");
  assert.deepEqual(d.codes, ["HUMAN_PR_OVERLAP"]);
  assert.equal(result.counts.skipped, 1);
  for (const never of ["prepare", "writeRed", "writeFix", "pushAndOpenPr", "merge", "readFreezeFile"]) assert.equal(a.called(never).length, 0, never);
  const check = h.events("team_check")[0];
  assert.equal(check.findingId, "F1");
  assert.equal(check.result, "skipped");
  assert.equal(check.code, "HUMAN_PR_OVERLAP");
  assert.equal(check.prNumber, 41);
  assert.match(check.detail, /#41/);
});

test("guard 1: a bot pull request on the same file does not count", async (t) => {
  const h = harness(t);
  const a = fullAdapter({ team: { async listHumanPrs() { return [{ number: 7, headRefName: "redgreen/old", files: [{ path: "lib/a.mjs" }] }]; } } });
  await h.run(a);
  assert.equal(h.done().outcome, "merged");
});

test("guard 1: a path in the freeze file on the fresh base is skipped as FROZEN_PATH", async (t) => {
  const h = harness(t);
  const a = fullAdapter({ team: { async readFreezeFile() { return "# no go\nlib/**\n"; } } });
  await h.run(a);
  const d = h.done();
  assert.equal(d.outcome, "skipped");
  assert.deepEqual(d.codes, ["FROZEN_PATH"]);
  assert.equal(a.called("readFreezeFile")[0].args[0], ".redgreen/freeze.txt");
  assert.equal(a.called("prepare").length, 0);
  assert.equal(a.called("writeRed").length, 0);
  assert.match(h.events("team_check")[0].detail, /lib\/\*\*/);
});

test("guard 2: a hold label refuses the merge, leaves the PR open, comments exactly once", async (t) => {
  const h = harness(t);
  const a = fullAdapter({ team: { async prSignals() { return { labels: ["redgreen:hold"], comments: [] }; } } });
  const result = await h.run(a);
  const d = h.done();
  assert.equal(d.outcome, "held");
  assert.deepEqual(d.codes, ["TEAM_HOLD"]);
  assert.equal(d.pullNumber, 9);
  assert.equal(result.counts.held, 1);
  assert.equal(a.called("merge").length, 0);
  assert.equal(a.called("commentOnce").length, 1);
  assert.equal(a.called("commentOnce")[0].args[0], "hold-comment:F1");
  assert.match(a.called("commentOnce")[0].args[1].body, /not merging/);
  const check = h.events("team_check").find((e) => e.phase === "before_merge");
  assert.deepEqual([check.result, check.code, check.prNumber], ["held", "TEAM_HOLD", 9]);
});

test("guard 2: an unresolved /hold comment holds, a later /unhold releases", async (t) => {
  const held = harness(t);
  const a1 = fullAdapter({ team: { async prSignals() { return { labels: [], comments: [{ body: "/hold wait for review", createdAt: "2026-01-01T00:00:00Z" }] }; } } });
  await held.run(a1);
  assert.equal(held.done().outcome, "held");
  assert.match(held.events("team_check").find((e) => e.phase === "before_merge").detail, /\/hold comment/);

  const free = harness(t);
  const a2 = fullAdapter({ team: { async prSignals() { return { labels: [], comments: [{ body: "/hold wait", createdAt: "2026-01-01T00:00:00Z" }, { body: "/unhold", createdAt: "2026-01-01T00:05:00Z" }] }; } } });
  await free.run(a2);
  assert.equal(free.done().outcome, "merged");
  assert.equal(a2.called("commentOnce").length, 0);
});

test("guard 2: a hold is not looked at when the SonarQube gate is not green", async (t) => {
  const h = harness(t);
  const a = fullAdapter({ team: { async snapshot() { return { headSha: SHA, pullRequest: null, projectStatus: null }; }, async prSignals() { return { labels: ["redgreen:hold"], comments: [] }; } } });
  await h.run(a);
  assert.equal(h.done().outcome, "refused");
  assert.equal(a.called("prSignals").length, 0);
  assert.equal(a.called("commentOnce").length, 0);
});

test("guard 3: a PR behind its base is updated once, SonarQube is asked again on the NEW head, and that head is merged", async (t) => {
  const h = harness(t);
  const asked = [];
  const a = fullAdapter({ team: {
    async prBehind(f, { headSha }) { return { behind: true, headSha }; },
    async updateBranch(f, { expectedHeadSha }) { assert.equal(expectedHeadSha, SHA); return { ok: true, duplicate: false, headSha: NEW_SHA }; },
    async snapshot(f, { headSha, pullNumber }) { asked.push(headSha); return okSnap(headSha, pullNumber); }
  } });
  await h.run(a);
  assert.equal(h.done().outcome, "merged");
  assert.equal(a.called("updateBranch").length, 1);
  assert.deepEqual([...new Set(asked)], [SHA, NEW_SHA], "the gate was asked about the old head, then the new head");
  assert.equal(a.called("merge")[0].args[1].headSha, NEW_SHA);
  const up = h.events("branch_updated")[0];
  assert.deepEqual([up.from, up.to], [SHA, NEW_SHA]);
  assert.ok(h.events("sonar_poll").some((e) => e.repoll === true && e.headSha === NEW_SHA));
  assert.equal(h.events("team_check").find((e) => e.phase === "before_merge").result, "updated");
});

test("guard 3: if the gate on the new head is red, the finding is refused and not merged", async (t) => {
  const h = harness(t);
  const a = fullAdapter({ team: {
    async prBehind(f, { headSha }) { return { behind: true, headSha }; },
    async updateBranch() { return { ok: true, headSha: NEW_SHA }; },
    async snapshot(f, { headSha, pullNumber }) {
      if (headSha === SHA) return okSnap(headSha, pullNumber);
      const s = okSnap(headSha, pullNumber);
      s.pullRequest.status.qualityGateStatus = "ERROR";
      s.projectStatus.projectStatus.status = "ERROR";
      return s;
    }
  } });
  await h.run(a);
  assert.equal(h.done().outcome, "refused");
  assert.deepEqual(h.done().codes, ["SONAR_ERROR"]);
  assert.equal(a.called("merge").length, 0);
});

test("guard 3: update-branch fails or conflicts: refused BASE_CONFLICT, PR left open, not merged", async (t) => {
  const h = harness(t);
  const a = fullAdapter({ team: {
    async prBehind(f, { headSha }) { return { behind: true, headSha }; },
    async updateBranch() { return { ok: false, conflict: true, detail: "merge conflict between base and head" }; }
  } });
  await h.run(a);
  const d = h.done();
  assert.equal(d.outcome, "refused");
  assert.deepEqual(d.codes, ["BASE_CONFLICT"]);
  assert.equal(a.called("merge").length, 0);
  assert.equal(h.events("branch_updated").length, 0);
  assert.equal(h.events("team_check").find((e) => e.phase === "before_merge").result, "refused");
});

test("team.enabled false: no guard is called and nothing is logged", async (t) => {
  const h = harness(t, { team: { enabled: false } });
  const a = fullAdapter({ team: { async listHumanPrs() { return [{ number: 41, headRefName: "x/y", files: ["lib/a.mjs"] }]; }, async prSignals() { return { labels: ["redgreen:hold"], comments: [] }; } } });
  await h.run(a);
  assert.equal(h.done().outcome, "merged");
  for (const n of ["listHumanPrs", "readFreezeFile", "prSignals", "prBehind", "updateBranch", "commentOnce"]) assert.equal(a.called(n).length, 0, n);
  assert.equal(h.events("team_check").length, 0);
});

test("an adapter without team support still works (older adapters, other fakes)", async (t) => {
  const h = harness(t);
  const a = fullAdapter();
  for (const n of ["listHumanPrs", "readFreezeFile", "prSignals", "commentOnce", "prBehind", "branchUpdateStarted", "updateBranch"]) delete a[n];
  await h.run(a);
  assert.equal(h.done().outcome, "merged");
  assert.equal(h.events("team_check").length, 0);
});

test("the team steps are named steps of the workflow and are checkpointed like the others", async (t) => {
  assert.deepEqual(STEPS.filter((s) => s.endsWith("_guard")), ["team_guard", "merge_guard"]);
  assert.equal(STEPS[0], "team_guard");
  assert.ok(STEPS.indexOf("merge_guard") > STEPS.indexOf("poll_sonar") && STEPS.indexOf("merge_guard") < STEPS.indexOf("decide"));
  const h = harness(t);
  await h.run(fullAdapter());
  const finished = h.events("step_finished").filter((e) => e.findingId === "F1").map((e) => e.step);
  assert.deepEqual(finished, STEPS);
  assert.ok(h.events("checkpoint").some((e) => e.completed.includes("team_guard")));
  assert.ok(existsSync(join(h.config.runDir, "ledger", "F1.team_guard.json")));
});

test("morning report: Team signals section, counts and PR links", async (t) => {
  const h = harness(t);
  const finds = [FIND, { id: "F2", ruleKey: "js:S2", file: "lib/b.mjs", line: 4, message: "second" }];
  let n = 0;
  const a = fullAdapter({ findings: finds, team: {
    async listHumanPrs() { return [{ number: 41, url: "https://example.test/pull/41", headRefName: "team/priya/b", files: [{ path: "lib/b.mjs" }] }]; },
    async prSignals() { return { labels: ["redgreen:hold"], comments: [] }; },
    async pushAndOpenPr() { n += 1; return { pullNumber: 8 + n, headSha: SHA, url: `https://example.test/pull/${8 + n}`, duplicate: false }; }
  } });
  await h.run(a);
  const md = buildReport(readLog(h.logFile).events);
  assert.match(md, /## Team signals/);
  assert.match(md, /\| Skipped for a teammate .* \| 1 \|/);
  assert.match(md, /\| Held for a teammate .* \| 1 \|/);
  assert.match(md, /HUMAN_PR_OVERLAP.*\[PR #41\]\(https:\/\/example\.test\/pull\/41\)/);
  assert.match(md, /TEAM_HOLD.*\[PR #9\]\(https:\/\/example\.test\/pull\/9\)/);
  assert.ok(!md.includes("\u2014"));
  // a log without any team event keeps the old report shape
  const old = buildReport(readLog(h.logFile).events.filter((e) => e.type !== "team_check"));
  assert.ok(!old.includes("## Team signals"));
});

// ------------------------------------------------------------------ patrol: reopened

test("patrol logs finding_reopened with the earlier PR number and still processes the finding", async (t) => {
  const h = harness(t, { patrolIntervalMs: 10_000, limits: { wallClockMs: 15_000, maxFindings: 10 } });
  let clock = Date.parse("2026-01-01T00:00:00.000Z");
  let lists = 0;
  const a = fullAdapter({ team: {
    async listFindings() { lists += 1; return lists === 1 ? [FIND] : [FIND, { ...FIND, id: "F1-again", line: 4 }]; },
    async pushAndOpenPr(f) { return { pullNumber: f.id === "F1" ? 31 : 32, headSha: SHA, url: `https://example.test/pull/${f.id === "F1" ? 31 : 32}`, duplicate: false }; }
  } });
  const log = createLog(h.logFile, { runId: h.config.runId, now: () => clock });
  await runOrchestrator({ config: h.config, adapter: a, log, now: () => clock, sleep: async (ms) => { clock += ms; } });
  const re = h.events("finding_reopened");
  assert.equal(re.length, 1);
  assert.deepEqual([re[0].findingId, re[0].earlierFindingId, re[0].earlierPullNumber, re[0].earlierPrUrl], ["F1-again", "F1", 31, "https://example.test/pull/31"]);
  assert.equal(h.done("F1-again")?.outcome, "merged", "the reopened finding is processed, not just reported");
  assert.match(buildReport(readLog(h.logFile).events), /Reopened: .*\[PR #31\]\(https:\/\/example\.test\/pull\/31\)/);
});

// ------------------------------------------------------------------ live adapter, fake gh

const liveCfg = (runDir) => ({ targetRepoPath: "D:/nowhere", baseBranch: "master", branchPrefix: "redgreen/", projectKey: "o_r", runDir, tirion: {}, commands: {}, limits: {} });
const f1 = { id: "X1", ruleKey: "r", file: "a.js", message: "m" };

function liveHarness(t, respond) {
  const runDir = mkdtempSync(join(tmpdir(), "rg-live-team-"));
  t.after(() => rmSync(runDir, { recursive: true, force: true, maxRetries: 3 }));
  const calls = [];
  const exec = (cmd, args) => {
    calls.push([cmd, ...args]);
    const r = respond(args, calls);
    return r ?? { status: 0, stdout: "", stderr: "" };
  };
  const gitCalls = [];
  const gitFn = (cwd, args) => { gitCalls.push(args); return { status: 0, out: "freeze-text", err: "" }; };
  const make = () => createLiveAdapter(liveCfg(runDir), { log: { emit() {} }, exec, sonar: {}, gitFn, wait: async () => {} });
  return { calls, gitCalls, runDir, make, adapter: make() };
}
const out = (v) => ({ status: 0, stdout: typeof v === "string" ? v : JSON.stringify(v), stderr: "" });

test("live: listHumanPrs, readFreezeFile and prSignals use read-only gh and git calls", async (t) => {
  const h = liveHarness(t, (args) => {
    if (args[1] === "list") return out([{ number: 41, headRefName: "team/p/x", files: [{ path: "a.js" }] }]);
    if (args[1] === "view") return out({ labels: [{ name: "redgreen:hold" }], comments: [{ body: "/hold", createdAt: "t", author: { login: "dana" } }] });
    return null;
  });
  assert.equal((await h.adapter.listHumanPrs())[0].number, 41);
  const list = h.calls.find((c) => c[2] === "list");
  assert.deepEqual(list.slice(0, 8), ["gh", "pr", "list", "--state", "open", "--limit", "100", "--json"]);
  assert.match(list[8], /files/);
  assert.equal(await h.adapter.readFreezeFile(".redgreen/freeze.txt"), "freeze-text");
  assert.deepEqual(h.gitCalls.map((g) => g.join(" ")), ["fetch origin master", "show origin/master:.redgreen/freeze.txt"]);
  const sig = await h.adapter.prSignals(f1, { pullNumber: 9 });
  assert.deepEqual(sig, { labels: ["redgreen:hold"], comments: [{ body: "/hold", createdAt: "t", author: "dana" }] });
  assert.ok(h.calls.every((c) => !["comment", "merge", "create"].includes(c[2]) && !c.includes("PUT")));
});

test("live: commentOnce posts once, and finds its own marker on GitHub after a lost local record", async (t) => {
  const posted = [];
  const h = liveHarness(t, (args) => {
    if (args[1] === "view") return out({ comments: posted.map((body) => ({ body })) });
    if (args[1] === "comment") { posted.push(args[args.indexOf("--body") + 1]); return null; }
    return null;
  });
  const body = holdCommentBody({ key: "hold-comment:X1", holdLabel: "redgreen:hold", reason: "label" });
  assert.deepEqual(await h.adapter.commentOnce("hold-comment:X1", { pullNumber: 9, body }), { duplicate: false });
  assert.deepEqual(await h.adapter.commentOnce("hold-comment:X1", { pullNumber: 9, body }), { duplicate: true }, "second call: the local record answers");
  rmSync(join(h.runDir, "effects.jsonl"));
  assert.deepEqual(await h.make().commentOnce("hold-comment:X1", { pullNumber: 9, body }), { duplicate: true }, "record lost: the marker on the PR answers");
  assert.equal(posted.length, 1);
  // a kill after the gh call but before the local record: the next process sees the marker and records, no second post
  const posted2 = [];
  const h2 = liveHarness(t, (args) => (args[1] === "view" ? out({ comments: posted2.map((b) => ({ body: b })) }) : null));
  posted2.push(body); // the comment is already on the PR
  assert.deepEqual(await h2.adapter.commentOnce("hold-comment:X1", { pullNumber: 9, body }), { duplicate: true });
  assert.ok(!h2.calls.some((c) => c[2] === "comment"));
});

test("live: prBehind reads behind_by from compare, updateBranch guards with expected_head_sha and runs once", async (t) => {
  let head = SHA;
  const h = liveHarness(t, (args) => {
    if (args[1] === "view") return out({ headRefOid: head, headRefName: "redgreen/x", baseRefName: "master" });
    if (args[0] === "api" && args.includes("PUT")) { head = NEW_SHA; return out({ message: "Updating pull request branch." }); }
    if (args[0] === "api") return out("2");
    return null;
  });
  const info = await h.adapter.prBehind(f1, { pullNumber: 9 });
  assert.deepEqual(info, { behind: true, behindBy: 2, headSha: SHA });
  assert.ok(h.calls.some((c) => c[1] === "api" && c[2] === `repos/{owner}/{repo}/compare/master...${SHA}`));
  assert.equal(await h.adapter.branchUpdateStarted(f1), false);
  const up = await h.adapter.updateBranch(f1, { pullNumber: 9, expectedHeadSha: SHA });
  assert.deepEqual(up, { ok: true, duplicate: false, headSha: NEW_SHA });
  const put = h.calls.find((c) => c.includes("PUT"));
  assert.deepEqual(put.slice(1), ["api", "-X", "PUT", "repos/{owner}/{repo}/pulls/9/update-branch", "-f", `expected_head_sha=${SHA}`]);
  assert.equal(await h.adapter.branchUpdateStarted(f1), true);
  // a rerun after a kill: the PR head is no longer the one the intent was written for, so the call landed. No second PUT.
  const again = await h.make().updateBranch(f1, { pullNumber: 9, expectedHeadSha: NEW_SHA });
  assert.deepEqual(again, { ok: true, duplicate: true, headSha: NEW_SHA });
  assert.equal(h.calls.filter((c) => c.includes("PUT")).length, 1);
});

test("live: updateBranch reports a conflict and a head that never changes as not ok", async (t) => {
  const c = liveHarness(t, (args) => (args.includes("PUT") ? { status: 1, stdout: "", stderr: "gh: merge conflict between base and head (HTTP 422)" } : null));
  const r = await c.adapter.updateBranch(f1, { pullNumber: 9, expectedHeadSha: SHA });
  assert.equal(r.ok, false);
  assert.equal(r.conflict, true);
  const s = liveHarness(t, (args) => (args[1] === "view" ? out({ headRefOid: SHA, headRefName: "b", baseRefName: "master" }) : null));
  const r2 = await s.adapter.updateBranch(f1, { pullNumber: 9, expectedHeadSha: SHA });
  assert.equal(r2.ok, false);
  assert.match(r2.detail, /did not change/);
});

// ------------------------------------------------------------------ dry adapter effects and a real kill

test("dry adapter: the hold comment and the branch update are keyed, a second call finds the first", async (t) => {
  const runsDir = mkdtempSync(join(tmpdir(), "rg-dry-team-"));
  t.after(() => rmSync(runsDir, { recursive: true, force: true, maxRetries: 3 }));
  const config = buildConfig({ "run-id": "d", "runs-dir": runsDir });
  mkdirSync(config.runDir, { recursive: true });
  const a1 = createDryAdapter(config, { log: { emit() {} } });
  const a2 = createDryAdapter(config, { log: { emit() {} } }); // "the next process"
  assert.deepEqual(await a1.commentOnce("hold-comment:demo-t3", { pullNumber: 5, body: "x" }), { duplicate: false });
  assert.deepEqual(await a2.commentOnce("hold-comment:demo-t3", { pullNumber: 5, body: "x" }), { duplicate: true });
  assert.equal(a1.readEffects().filter((e) => e.key === "hold-comment:demo-t3").length, 1);
  await a1.listFindings();
  const u1 = await a1.updateBranch({ id: "demo-t4" }, { pullNumber: 6, expectedHeadSha: SHA });
  const u2 = await a2.updateBranch({ id: "demo-t4" }, { pullNumber: 6, expectedHeadSha: SHA });
  assert.equal(u1.headSha, u2.headSha);
  assert.deepEqual([u1.duplicate, u2.duplicate], [false, true]);
  assert.equal(a1.readEffects().filter((e) => e.key === "update-branch:demo-t4").length, 1);
});

test("restart: killed between the hold comment effect and the checkpoint, the rerun does not comment twice", { timeout: 180_000 }, async (t) => {
  const runsDir = mkdtempSync(join(tmpdir(), "rg-kill-"));
  t.after(() => rmSync(runsDir, { recursive: true, force: true, maxRetries: 3 }));
  const args = ["src/cli.mjs", "--dry-run", "--run-id", "k", "--runs-dir", runsDir, "--only-rule", "javascript:S5247", "--step-delay-ms", "1500", "--poll-interval-ms", "50", "--sonar-timeout-ms", "400"];
  const runDir = join(runsDir, "k");
  const logFile = join(runDir, "run.jsonl");
  const effectsFile = join(runDir, "effects.jsonl");
  const keys = () => (existsSync(effectsFile) ? readFileSync(effectsFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).key) : []);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const child = spawn(process.execPath, args, { cwd: root, stdio: "ignore", windowsHide: true });
  const exited = new Promise((r) => child.once("exit", r));
  const t0 = Date.now();
  while (!keys().includes("hold-comment:demo-t3")) {
    assert.ok(Date.now() - t0 < 150_000, "the hold comment effect never appeared");
    await sleep(25);
  }
  const before = readLog(logFile).events;
  assert.ok(!before.some((e) => e.type === "step_finished" && e.step === "merge_guard"), "the kill lands inside merge_guard, before its checkpoint");
  child.kill("SIGKILL");
  await exited;
  const second = spawn(process.execPath, args, { cwd: root, stdio: "ignore", windowsHide: true });
  const code = await new Promise((r) => second.once("exit", r));
  assert.equal(code, 0);

  const { events } = readLog(logFile);
  assert.equal(events.filter((e) => e.type === "run_resumed").length, 1);
  const mg = events.filter((e) => e.type === "step_started" && e.findingId === "demo-t3" && e.step === "merge_guard");
  assert.deepEqual(mg.map((e) => e.attempt), [1, 2], "merge_guard ran again after the kill");
  assert.equal(keys().filter((k) => k === "hold-comment:demo-t3").length, 1, "exactly one comment effect");
  assert.equal(events.filter((e) => e.type === "finding_done" && e.findingId === "demo-t3").length, 1);
  assert.equal(events.find((e) => e.type === "finding_done" && e.findingId === "demo-t3").outcome, "held");
  const mgDone = events.find((e) => e.type === "step_finished" && e.findingId === "demo-t3" && e.step === "merge_guard");
  assert.match(mgDone.summary, /explaining comment already there/);
  assert.equal(events.filter((e) => e.type === "team_check" && e.findingId === "demo-t3" && e.phase === "before_merge").length, 1, "the team_check line is not written twice");
  assert.equal(keys().filter((k) => k === "merge:demo-t3").length, 0, "nothing was merged");
});
