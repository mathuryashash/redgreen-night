import { test } from "node:test";
import assert from "node:assert/strict";
import { buildConfig, parseArgs } from "../src/config.mjs";
import { attackTestPath, createLiveAdapter } from "../src/adapters/live.mjs";
import { buildTirionArgs, fixPrompt, redPrompt } from "../src/tirion.mjs";

const f = { id: "X1", ruleKey: "r:S1", file: "a.js", line: 3, message: "m" };

test("--live-local needs a target, never needs the push confirmation, and cannot be mixed with --live", () => {
  assert.throws(() => buildConfig(parseArgs(["--live-local"])), /--target/);
  const cfg = buildConfig(parseArgs(["--live-local", "--target", "D:/x", "--only-rule", "a:S1,b:S2"]));
  assert.equal(cfg.liveLocal, true);
  assert.equal(cfg.dryRun, false);
  assert.deepEqual(cfg.findingRules, ["a:S1", "b:S2"]);
  assert.throws(() => buildConfig(parseArgs(["--live-local", "--live", "--i-understand-this-pushes", "--target", "D:/x"])), /either/);
  assert.equal(buildConfig(parseArgs(["--dry-run", "--live-local", "--target", "D:/x"])).liveLocal, false, "--dry-run wins");
});

test("live-local adapter never pushes, never asks SonarQube, never merges", async () => {
  const calls = [];
  const exec = (...a) => { calls.push(a); return { status: 0, stdout: "", stderr: "" }; };
  const cfg = { targetRepoPath: "D:/nowhere", liveLocal: true, baseBranch: "master", branchPrefix: "redgreen/", projectKey: "o_r", runDir: "D:/nowhere/run", tirion: {}, commands: {}, limits: {} };
  const a = createLiveAdapter(cfg, { log: { emit() {} }, exec, sonar: {} });
  const pr = await a.pushAndOpenPr(f, { branch: "b", headSha: "abcdef1" });
  assert.equal(pr.skipped, true);
  await assert.rejects(a.snapshot(f, { headSha: "abcdef1", pullNumber: 0 }), /never asks SonarQube/);
  await assert.rejects(a.merge(f, { pullNumber: 0, headSha: "abcdef1" }), /never merges/);
  assert.equal(calls.length, 0, "no gh or git push call was made");
});

test("attack test path follows the target config and prompts carry the hint", () => {
  const p = attackTestPath({ attackTest: { dir: "test/specs", prefix: "redgreen_", suffix: ".js" } }, "X1");
  assert.match(p, /^test\/specs\/redgreen_[0-9a-f]{8}\.js$/);
  assert.match(attackTestPath({}, "X1"), /^tests\/redgreen\/[0-9a-f]{8}\.test\.mjs$/);
  assert.ok(redPrompt(f, p, "HINT-TEXT").includes("HINT-TEXT"));
  assert.ok(fixPrompt(f, p, "HINT-TEXT").includes("HINT-TEXT"));
  assert.ok(!redPrompt(f, p).includes("HINT-TEXT"));
});

test("tirion permission mode is configurable and defaults to fail-on-ask", () => {
  const base = { prompt: "p", cwd: "D:/x", sessionId: "s", resultFile: "r.json" };
  assert.equal(buildTirionArgs(base)[buildTirionArgs(base).indexOf("--prompt-permission-mode") + 1], "fail-on-ask");
  const a = buildTirionArgs({ ...base, permissionMode: "allow-and-record" });
  assert.equal(a[a.indexOf("--prompt-permission-mode") + 1], "allow-and-record");
});

import { parseTap } from "../src/testrun.mjs";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { unlinkModulesLink } from "../src/git.mjs";

test("a runner watchdog line is a harness error, never proof that the attack test fails", () => {
  const tap = "TAP version 13\n# Exited because no new tests completed within the last 60000ms of inactivity\nnot ok 1 - Exited because no new tests completed within the last 60000ms of inactivity\n\n1..1\n# tests 1\n# pass 0\n# fail 2\n";
  const r = parseTap(tap, 1);
  assert.equal(r.status, "error");
  assert.match(r.why, /harness gave up/);
  assert.equal(parseTap("not ok 1 - Timed out while running tests\n# tests 1\n# pass 0\n# fail 1\n", 1).status, "error");
  assert.equal(parseTap("not ok 1 - real assertion\n# tests 1\n# pass 0\n# fail 1\n", 1).status, "fail");
});

test("unlinkModulesLink removes a node_modules junction and leaves the real packages alone", () => {
  const root = mkdtempSync(join(tmpdir(), "rg-link-"));
  const real = join(root, "real");
  mkdirSync(join(real, "pkg"), { recursive: true });
  writeFileSync(join(real, "pkg", "a.txt"), "x");
  const wt = join(root, "wt");
  mkdirSync(wt);
  symlinkSync(real, join(wt, "node_modules"), "junction");
  assert.equal(unlinkModulesLink(wt), true);
  assert.equal(existsSync(join(wt, "node_modules")), false);
  assert.equal(existsSync(join(real, "pkg", "a.txt")), true, "the real packages survive");
  assert.equal(unlinkModulesLink(wt), false, "second call is a no-op");
});
