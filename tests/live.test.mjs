import { test } from "node:test";
import assert from "node:assert/strict";
import { createLiveAdapter } from "../src/adapters/live.mjs";
import { readTirionResult } from "../src/tirion.mjs";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
  const a = createLiveAdapter(cfg, { log, exec, sonar: {} });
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

test("readTirionResult uses model_steps and keeps the outcome without trusting the exit code", () => {
  const file = join(mkdtempSync(join(tmpdir(), "rg-t-")), "r.json");
  writeFileSync(file, JSON.stringify({ model_steps: 5, exit_code: 1, outcome: { status: "incomplete", reason: "recovery_exhausted" } }));
  const r = readTirionResult(file);
  assert.equal(r.modelRequests, 5);
  assert.equal(r.outcome, "incomplete/recovery_exhausted");
});
