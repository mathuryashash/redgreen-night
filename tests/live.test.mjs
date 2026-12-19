import { test } from "node:test";
import assert from "node:assert/strict";
import { createLiveAdapter } from "../src/adapters/live.mjs";
import { RUNS_DIR, readTirionResult, resultFilePath } from "../src/tirion.mjs";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// The live adapter is only tested here with a fake command runner. Nothing real is pushed.
const cfg = { targetRepoPath: "D:/nowhere", baseBranch: "main", branchPrefix: "redgreen/", projectKey: "o_r", runDir: "D:/nowhere/run", tirion: {}, commands: {}, limits: {} };
const log = { emit() {} };
const f = { id: "X1", ruleKey: "r", file: "a.js", message: "m" };

test("live merge: already merged is a no-op, moved head is refused, match-head-commit is passed", async () => {
  const calls = [];
  const exec = (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === "pr" && args[1] === "view") return { status: 0, stdout: JSON.stringify(exec.view), stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };
  const a = createLiveAdapter(cfg, { log, exec, sonar: {}, removeWt: () => {}, gitFn: () => ({ status: 0, out: "", err: "" }) });
  exec.view = { state: "MERGED", headRefOid: "aaa" };
  assert.deepEqual(await a.merge(f, { pullNumber: 5, headSha: "aaa" }), { merged: true, duplicate: true });
  assert.ok(!calls.some((c) => c[2] === "merge"));
  exec.view = { state: "OPEN", headRefOid: "bbb" };
  await assert.rejects(a.merge(f, { pullNumber: 5, headSha: "aaa" }), /head moved/);
  exec.view = { state: "OPEN", headRefOid: "aaa" };
  await a.merge(f, { pullNumber: 5, headSha: "aaa" });
  const m = calls.find((c) => c[2] === "merge");
  assert.ok(m.includes("--match-head-commit") && m.includes("aaa"));
});

// One adapter whose worktree removal, git and gh calls are all recorded in one array, in call order.
function mergeHarness({ view = { state: "OPEN", headRefOid: "aaa" }, mergeResult, deleteResult } = {}) {
  const calls = [];
  const events = [];
  const ok = { status: 0, stdout: "", stderr: "" };
  const exec = (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === "pr" && args[1] === "view") return { status: 0, stdout: JSON.stringify(view), stderr: "" };
    if (args[0] === "pr" && args[1] === "merge") return mergeResult ?? ok;
    if (args[0] === "api") return deleteResult ?? ok;
    return ok;
  };
  const removeWt = (repo, dir) => calls.push(["removeWt", repo, dir]);
  const gitFn = (cwd, args) => {
    calls.push(["git", ...args]);
    return { status: 0, out: "", err: "" };
  };
  const adapter = createLiveAdapter(cfg, { log: { emit: (type, fields) => events.push({ type, ...fields }) }, exec, sonar: {}, removeWt, gitFn });
  const find = (...head) => calls.findIndex((c) => head.every((part, i) => c[i] === part));
  return { calls, events, find, merge: () => adapter.merge(f, { pullNumber: 5, headSha: "aaa" }) };
}

test("live merge: worktree goes first, then merge, then the remote and local branch", async () => {
  const h = mergeHarness();
  assert.deepEqual(await h.merge(), { merged: true, duplicate: false });
  const order = [h.find("gh", "pr", "view"), h.find("removeWt"), h.find("gh", "pr", "merge"), h.find("gh", "api", "-X", "DELETE"), h.find("git", "branch", "-D")];
  assert.ok(order.every((i) => i >= 0), JSON.stringify(h.calls));
  assert.deepEqual(order, [...order].sort((x, y) => x - y), JSON.stringify(h.calls));
  // The removed folder and the deleted branches carry the same short id.
  const branch = h.calls[h.find("git", "branch", "-D")][3];
  assert.match(branch, /^redgreen\/[0-9a-f]{8}$/);
  assert.equal(h.calls[h.find("removeWt")][2], join(cfg.runDir, "wt", branch.slice(cfg.branchPrefix.length)));
  assert.equal(h.calls[h.find("gh", "api")][4], `repos/{owner}/{repo}/git/refs/heads/${branch}`);
  assert.equal(h.events.find((e) => e.type === "merge_cleanup").findingId, "X1");
});

test("live merge: no --delete-branch, --match-head-commit is kept", async () => {
  const h = mergeHarness();
  await h.merge();
  const m = h.calls[h.find("gh", "pr", "merge")];
  assert.ok(!m.includes("--delete-branch"));
  assert.equal(m[m.indexOf("--match-head-commit") + 1], "aaa");
});

test("live merge: a moved head is refused before the worktree is touched", async () => {
  const h = mergeHarness({ view: { state: "OPEN", headRefOid: "bbb" } });
  await assert.rejects(h.merge(), /head moved/);
  assert.equal(h.find("removeWt"), -1);
  assert.equal(h.find("git"), -1);
});

test("live merge: an already merged PR still gets the cleanup, without a merge call", async () => {
  const h = mergeHarness({ view: { state: "MERGED", headRefOid: "aaa" } });
  assert.deepEqual(await h.merge(), { merged: true, duplicate: true });
  assert.equal(h.find("gh", "pr", "merge"), -1);
  assert.ok(h.find("removeWt") >= 0);
  assert.ok(h.find("gh", "api", "-X", "DELETE") >= 0);
  assert.ok(h.find("git", "branch", "-D") >= 0);
});

test("live merge: a remote branch that is already gone is fine, any other delete failure is only a warning", async () => {
  for (const stderr of ["gh: Not Found (HTTP 404)", "gh: Reference does not exist (HTTP 422)"]) {
    const h = mergeHarness({ deleteResult: { status: 1, stdout: "", stderr } });
    assert.deepEqual(await h.merge(), { merged: true, duplicate: false }, stderr);
    assert.ok(!h.events.some((e) => e.type === "merge_cleanup_warning"), stderr);
  }
  const h = mergeHarness({ deleteResult: { status: 1, stdout: "", stderr: "gh: Forbidden (HTTP 403)" } });
  assert.deepEqual(await h.merge(), { merged: true, duplicate: false });
  const warning = h.events.find((e) => e.type === "merge_cleanup_warning");
  assert.equal(warning.findingId, "X1");
  assert.equal(warning.step, "delete_remote_branch");
  assert.match(warning.detail, /403/);
  assert.ok(h.find("git", "branch", "-D") >= 0, "the local cleanup still runs");
});

test("live merge: a failed pr merge throws and deletes no branch", async () => {
  const h = mergeHarness({ mergeResult: { status: 1, stdout: "", stderr: "not mergeable" } });
  await assert.rejects(h.merge(), /gh pr merge 5 failed: not mergeable/);
  assert.equal(h.find("gh", "api"), -1);
  assert.equal(h.find("git", "branch"), -1);
});

test("readTirionResult reads RUNS_DIR/<run id>.json, uses model_steps and keeps the outcome without trusting the exit code", () => {
  const runId = `test-${process.pid}-${Date.now()}`;
  const file = resultFilePath(runId);
  try {
    assert.equal(dirname(file), RUNS_DIR);
    assert.equal(file, join(RUNS_DIR, `${runId}.json`));
    assert.ok(RUNS_DIR.startsWith(tmpdir()));
    assert.equal(readTirionResult(runId), null, "no file yet");
    writeFileSync(file, JSON.stringify({ model_steps: 5, exit_code: 1, outcome: { status: "incomplete", reason: "recovery_exhausted" } }));
    const r = readTirionResult(runId);
    assert.equal(r.modelRequests, 5);
    assert.equal(r.outcome, "incomplete/recovery_exhausted");
  } finally { rmSync(file, { force: true }); }
});

test("readTirionResult / resultFilePath: run ids that are not /^[A-Za-z0-9_-]{1,64}$/ are rejected", () => {
  const bad = ["", "../x", "..\\x", "a/b", "a.b", "a b", "a\0b", "a\n", "x".repeat(65), join(RUNS_DIR, "r"), 5, null, undefined, ["ok"]];
  for (const id of bad) {
    assert.throws(() => readTirionResult(id), TypeError, JSON.stringify(id));
    assert.throws(() => resultFilePath(id), TypeError, JSON.stringify(id));
  }
  assert.equal(resultFilePath("x".repeat(64)), join(RUNS_DIR, `${"x".repeat(64)}.json`));
});
