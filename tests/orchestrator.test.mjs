// Integration test: a whole dry run against the fixture target, then checks on the log.
// Real git worktrees and real `node --test` runs, about 20 seconds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readLog } from "../src/log.mjs";
import { buildReport } from "../src/report.mjs";

const root = fileURLToPath(new URL("..", import.meta.url)); // decodes %20, so a clone under a folder with a space works

test("dry run: eleven findings (seven gate paths, four team guards), nothing leaves the machine", { timeout: 240_000 }, () => {
  const runsDir = mkdtempSync(join(tmpdir(), "rg-runs-"));
  const r = spawnSync(process.execPath, ["src/cli.mjs", "--dry-run", "--run-id", "it", "--runs-dir", runsDir, "--poll-interval-ms", "20", "--sonar-timeout-ms", "200"], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const { events, torn } = readLog(join(runsDir, "it", "run.jsonl"));
  assert.equal(torn, 0);
  const done = Object.fromEntries(events.filter((e) => e.type === "finding_done").map((e) => [e.findingId, e]));
  assert.equal(Object.keys(done).length, 11);
  assert.equal(done["demo-f1"].outcome, "merged");
  assert.equal(done["demo-f2"].outcome, "merged");
  assert.deepEqual(done["demo-f3"].codes, ["ATTACK_PASSES_ON_BASE"]);
  assert.equal(done["demo-f3"].outcome, "could_not_prove");
  assert.deepEqual(done["demo-f4"].codes, ["OLD_TESTS_FAIL"]);
  assert.deepEqual(done["demo-f5"].codes, ["FORBIDDEN_FILES"]);
  assert.deepEqual(done["demo-f6"].codes, ["SONAR_ERROR"]);
  assert.deepEqual(done["demo-f7"].codes, ["SONAR_STALE"]);
  // refused locally means nothing was "pushed", not even in dry-run notes
  const pushed = events.filter((e) => e.type === "step_finished" && e.step === "push_pr" && !/nothing pushed/.test(e.summary)).map((e) => e.findingId);
  assert.deepEqual(pushed.sort(), ["demo-f1", "demo-f2", "demo-f6", "demo-f7", "demo-t3", "demo-t4"]);
  // team guards: a human PR and a frozen path are skipped before red, a hold is held with its PR open, a moved base is updated and merged
  assert.equal(done["demo-t1"].outcome, "skipped");
  assert.deepEqual(done["demo-t1"].codes, ["HUMAN_PR_OVERLAP"]);
  assert.equal(done["demo-t2"].outcome, "skipped");
  assert.deepEqual(done["demo-t2"].codes, ["FROZEN_PATH"]);
  assert.equal(done["demo-t3"].outcome, "held");
  assert.deepEqual(done["demo-t3"].codes, ["TEAM_HOLD"]);
  assert.equal(done["demo-t4"].outcome, "merged");
  assert.ok(events.some((e) => e.type === "branch_updated" && e.findingId === "demo-t4"));
  assert.equal(events.filter((e) => e.type === "step_finished" && e.step === "red" && /attack test/.test(e.summary ?? "") && ["demo-t1", "demo-t2"].includes(e.findingId)).length, 0, "no red work for a skipped finding");
  assert.ok(events.every((e) => e.type !== "step_finished" || e.attempt === 1));
  const md = buildReport(events);
  assert.match(md, /DRY RUN/);
  assert.ok(!md.includes("\u2014"));
  // a second start on a finished run does nothing
  const again = spawnSync(process.execPath, ["src/cli.mjs", "--dry-run", "--run-id", "it", "--runs-dir", runsDir], { cwd: root, encoding: "utf8" });
  assert.equal(again.status, 0);
  assert.match(again.stdout, /already finished/);
  rmSync(runsDir, { recursive: true, force: true });
});

test("limits: max-findings stops the night early and says so", { timeout: 120_000 }, () => {
  const runsDir = mkdtempSync(join(tmpdir(), "rg-runs-"));
  const r = spawnSync(process.execPath, ["src/cli.mjs", "--dry-run", "--run-id", "lim", "--runs-dir", runsDir, "--max-findings", "1"], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const { events } = readLog(join(runsDir, "lim", "run.jsonl"));
  assert.equal(events.filter((e) => e.type === "finding_done").length, 1);
  assert.ok(events.some((e) => e.type === "limit_reached" && e.limit === "maxFindings"));
  rmSync(runsDir, { recursive: true, force: true });
});

test("limits: max-model-requests stops before the next finding", { timeout: 120_000 }, () => {
  const runsDir = mkdtempSync(join(tmpdir(), "rg-runs-"));
  const r = spawnSync(process.execPath, ["src/cli.mjs", "--dry-run", "--run-id", "mm", "--runs-dir", runsDir, "--max-model-requests", "3"], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const { events } = readLog(join(runsDir, "mm", "run.jsonl"));
  const stop = events.find((e) => e.type === "limit_reached" && e.limit === "maxModelRequests");
  assert.ok(stop, "expected a maxModelRequests stop");
  assert.ok(events.filter((e) => e.type === "finding_done").length < 7);
  rmSync(runsDir, { recursive: true, force: true });
});

test("live mode is refused without the confirm flag", () => {
  const r = spawnSync(process.execPath, ["src/cli.mjs", "--live", "--target", "D:/x"], { cwd: root, encoding: "utf8" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /i-understand-this-pushes/);
});
