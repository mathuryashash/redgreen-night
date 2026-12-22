// Fresh base per finding. The git side uses throwaway local repos (an "origin" and a clone), never a network.
// The orchestrator side uses a fake adapter. Nothing is pushed anywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLiveAdapter } from "../src/adapters/live.mjs";
import { ensureWorktree, git, revParse } from "../src/git.mjs";
import { buildConfig } from "../src/config.mjs";
import { createLog, readLog } from "../src/log.mjs";
import { runOrchestrator } from "../src/orchestrator.mjs";

const norm = (p) => p.replace(/\\/g, "/");
const F = { id: "F1", ruleKey: "js:S1", file: "a.js", message: "m" };

function repos(t) {
  const root = mkdtempSync(join(tmpdir(), "rg-fresh-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = norm(join(root, "origin"));
  const clone = norm(join(root, "clone"));
  git(root, ["init", "-q", "-b", "main", origin]);
  writeFileSync(join(origin, "a.js"), "vulnerable\n");
  git(origin, ["add", "-A"]); git(origin, ["commit", "-q", "-m", "c0"]);
  git(root, ["clone", "-q", origin, clone]);
  const advance = (file, text, msg = "merged fix") => {
    writeFileSync(join(origin, file), text);
    git(origin, ["add", "-A"]); git(origin, ["commit", "-q", "-m", msg]);
    return revParse(origin, "HEAD");
  };
  const config = { targetRepoPath: clone, baseBranch: "main", branchPrefix: "rg/", projectKey: "o_r", runDir: norm(join(root, "run")), tirion: {}, commands: {}, limits: {} };
  // The clone's remote is the local origin, so `git fetch origin main` works offline.
  const adapter = createLiveAdapter(config, { log: { emit() {} }, sonar: {} });
  return { root, origin, clone, advance, config, adapter };
}

test("fresh base: each finding branches from the current origin base, not the run-start base", async (t) => {
  const r = repos(t);
  const c0 = revParse(r.origin, "HEAD");
  const a = await r.adapter.prepare({ ...F, id: "A" });
  assert.equal(a.baseSha, c0);
  const c1 = r.advance("fixed.js", "already fixed\n");
  const b = await r.adapter.prepare({ ...F, id: "B" });
  assert.equal(b.baseSha, c1);
  assert.equal(readFileSync(join(b.worktree, "fixed.js"), "utf8"), "already fixed\n");
  assert.equal(existsSync(join(a.worktree, "fixed.js")), false, "finding A was started earlier and keeps its base");
});

test("resume keeps baseSha: a started finding is not re-based when prepare runs again", async (t) => {
  const r = repos(t);
  const c0 = revParse(r.origin, "HEAD");
  const first = await r.adapter.prepare(F);
  writeFileSync(join(first.worktree, "red.test.js"), "x\n");
  git(first.worktree, ["add", "-A"]); git(first.worktree, ["commit", "-q", "-m", "red"]);
  r.advance("fixed.js", "later\n");
  const again = await r.adapter.prepare(F);
  assert.equal(again.baseSha, c0);
  assert.equal(again.worktree, first.worktree);
  assert.equal(existsSync(join(again.worktree, "fixed.js")), false);
});

test("rebase before push: base moved, branch is rebased and the new head is returned", async (t) => {
  const r = repos(t);
  const p = await r.adapter.prepare(F);
  writeFileSync(join(p.worktree, "fix.js"), "my fix\n");
  git(p.worktree, ["add", "-A"]); git(p.worktree, ["commit", "-q", "-m", "fix"]);
  const before = revParse(p.worktree, "HEAD");
  const c1 = r.advance("other.js", "someone else\n");
  const s = await r.adapter.syncBase(F, { worktree: p.worktree, baseSha: p.baseSha });
  assert.deepEqual([s.moved, s.rebased, s.conflict, s.baseSha], [true, true, false, c1]);
  assert.notEqual(s.headSha, before);
  assert.equal(git(p.worktree, ["merge-base", "--is-ancestor", c1, "HEAD"], { allowFail: true }).status, 0);
  // base did not move again: nothing to do the second time
  const again = await r.adapter.syncBase(F, { worktree: p.worktree, baseSha: c1 });
  assert.deepEqual([again.moved, again.rebased, again.conflict], [false, false, false]);
});

test("rebase conflict: aborted, branch left as it was, conflict reported", async (t) => {
  const r = repos(t);
  const p = await r.adapter.prepare(F);
  writeFileSync(join(p.worktree, "a.js"), "my version\n");
  git(p.worktree, ["add", "-A"]); git(p.worktree, ["commit", "-q", "-m", "fix"]);
  const before = revParse(p.worktree, "HEAD");
  r.advance("a.js", "their version\n");
  const s = await r.adapter.syncBase(F, { worktree: p.worktree, baseSha: p.baseSha });
  assert.deepEqual([s.moved, s.rebased, s.conflict], [true, false, true]);
  assert.equal(revParse(p.worktree, "HEAD"), before);
  assert.equal(git(p.worktree, ["status", "--porcelain"]).out, "");
  const rb = norm(git(p.worktree, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]).out);
  assert.equal(existsSync(rb), false, "no rebase left in progress");
});

test("stale branch: a leftover branch is reset to the base, a branch checked out elsewhere is never touched", (t) => {
  const r = repos(t);
  const c0 = revParse(r.clone, "HEAD");
  // stale branch from an earlier run, not checked out anywhere
  git(r.clone, ["branch", "rg/stale", c0]);
  const dirty = join(r.root, "tmp-stale");
  git(r.clone, ["worktree", "add", "-q", dirty, "rg/stale"]);
  writeFileSync(join(dirty, "old.js"), "old\n");
  git(dirty, ["add", "-A"]); git(dirty, ["commit", "-q", "-m", "old run"]);
  git(r.clone, ["worktree", "remove", "--force", dirty]);
  const newBase = r.advance("fixed.js", "x\n");
  git(r.clone, ["fetch", "-q", "origin", "main"]);
  const res = ensureWorktree({ repo: r.clone, dir: join(r.root, "wt-new"), branch: "rg/stale", base: newBase });
  assert.deepEqual([res.created, res.reset], [true, true]);
  assert.equal(revParse(r.clone, "rg/stale"), newBase);

  // checked out in another worktree: left alone, and the second add fails instead of moving the branch
  git(r.clone, ["branch", "rg/busy", c0]);
  git(r.clone, ["worktree", "add", "-q", join(r.root, "wt-busy"), "rg/busy"]);
  assert.throws(() => ensureWorktree({ repo: r.clone, dir: join(r.root, "wt-other"), branch: "rg/busy", base: newBase }));
  assert.equal(revParse(r.clone, "rg/busy"), c0);
});

// ------------------------------------------------------------------ orchestrator with a fake adapter

function orch(t, { sync, adapterExtra = {} }) {
  const runsDir = mkdtempSync(join(tmpdir(), "rg-fresh-orch-"));
  t.after(() => rmSync(runsDir, { recursive: true, force: true }));
  const config = buildConfig({ "run-id": "fb", "runs-dir": runsDir }, { heartbeatMs: 600_000, stepRetries: 1, sonarTimeoutMs: 1000, pollIntervalMs: 1 });
  const logFile = join(config.runDir, "run.jsonl");
  const calls = [];
  const adapter = {
    kind: "fake", calls,
    async listFindings() { return [{ id: "F1", ruleKey: "js:S1", file: "lib/a.mjs", line: 1, message: "m" }]; },
    async baselineOldSuite() { return { status: "pass", tests: 1, pass: 1, failedTests: [], baseSha: "base0" }; },
    async prepare() { calls.push("prepare"); return { worktree: "wt", branch: "b", baseSha: "base0" }; },
    async writeRed() { return { testPath: "t.test.mjs", redSha: "red", modelRequests: 1 }; },
    async writeFix() { return { fixSha: "fix1aaaaaaa", modelRequests: 1 }; },
    changedFiles(wt, base) { calls.push(`changed@${base}`); return ["lib/a.mjs"]; },
    async runAttack(wt) { calls.push("attack"); return attackResults.shift() ?? { status: "pass", tests: 1, pass: 1, failedTests: [] }; },
    async runOldSuite() { calls.push("old"); return { status: "pass", tests: 2, pass: 2, failedTests: [] }; },
    async syncBase() { calls.push("sync"); return sync; },
    async baselineAt(sha) { calls.push(`baselineAt@${sha}`); return { failedTests: [] }; },
    async pushAndOpenPr(f, a) { calls.push(`push@${a.headSha}`); return { pullNumber: 7, headSha: a.headSha, url: "u", duplicate: false }; },
    async snapshot(f, { headSha, pullNumber }) {
      return { headSha, pullRequest: { key: String(pullNumber), commit: { sha: headSha }, status: { qualityGateStatus: "OK" } }, projectStatus: { projectStatus: { status: "OK", conditions: [] } } };
    },
    async merge() { calls.push("merge"); return { merged: true }; },
    ...adapterExtra
  };
  // first attack (red) must fail on the base; later ones pass
  const attackResults = [{ status: "fail", tests: 1, pass: 0, failedTests: ["attack"] }];
  const run = () => runOrchestrator({ config, adapter, log: createLog(logFile, { runId: config.runId }) });
  return { run, calls, events: (type) => readLog(logFile).events.filter((e) => e.type === type) };
}

test("orchestrator: rebase conflict refuses with BASE_MOVED_CONFLICT and pushes nothing", async (t) => {
  const o = orch(t, { sync: { moved: true, rebased: false, conflict: true, baseSha: "base1", headSha: "fix1aaaaaaa" } });
  await o.run();
  const done = o.events("finding_done");
  assert.equal(done.length, 1);
  assert.equal(done[0].outcome, "refused");
  assert.deepEqual(done[0].codes, ["BASE_MOVED_CONFLICT"]);
  assert.ok(!o.calls.some((c) => c.startsWith("push@") || c === "merge"));
});

test("orchestrator: successful rebase re-runs the local gate on the fresh base and pushes the rebased head", async (t) => {
  const o = orch(t, { sync: { moved: true, rebased: true, conflict: false, baseSha: "base1", headSha: "fix2bbbbbbb" } });
  await o.run();
  assert.equal(o.events("finding_done")[0].outcome, "merged", JSON.stringify(o.events("finding_done")[0]));
  assert.ok(o.calls.includes("push@fix2bbbbbbb") && !o.calls.includes("push@fix1aaaaaaa"));
  assert.ok(o.calls.includes("baselineAt@base1"), "baseline recomputed for the moved base");
  assert.ok(o.calls.includes("changed@base1"));
  assert.equal(o.calls.filter((c) => c === "attack").length, 3, "red, local gate, and again after the rebase");
});

test("orchestrator: no move means no extra gate run and the original head is pushed", async (t) => {
  const o = orch(t, { sync: { moved: false, rebased: false, conflict: false, baseSha: "base0", headSha: "fix1aaaaaaa" } });
  await o.run();
  assert.equal(o.events("finding_done")[0].outcome, "merged", JSON.stringify(o.events("finding_done")[0]));
  assert.ok(o.calls.includes("push@fix1aaaaaaa"));
  assert.equal(o.calls.filter((c) => c === "attack").length, 2);
});

test("orchestrator: a rebase that breaks the gate is refused and not pushed", async (t) => {
  let n = 0;
  const o2 = orch(t, {
    sync: { moved: true, rebased: true, conflict: false, baseSha: "base1", headSha: "fix2bbbbbbb" },
    adapterExtra: { async runAttack() { n += 1; return n === 1 ? { status: "fail", tests: 1, pass: 0, failedTests: ["attack"] } : n === 2 ? { status: "pass", tests: 1, pass: 1, failedTests: [] } : { status: "fail", tests: 1, pass: 0, failedTests: ["attack"] }; } }
  });
  await o2.run();
  const done = o2.events("finding_done")[0];
  assert.equal(done.outcome, "refused");
  assert.ok(done.codes.includes("ATTACK_STILL_FAILS"));
  assert.ok(!o2.calls.some((c) => c.startsWith("push@")));
});

test("orchestrator: after a rebase our own attack test is not counted as a changed file (team-2 bug)", async (t) => {
  const o = orch(t, {
    sync: { moved: true, rebased: true, conflict: false, baseSha: "base1", headSha: "fix2bbbbbbb" },
    adapterExtra: {
      async writeRed() { return { testPath: "test/specs/redgreen_x.js", redSha: "red", modelRequests: 1 }; },
      changedFiles(wt, base) { return base === "base1" ? ["test/specs/redgreen_x.js", "lib/a.mjs"] : ["lib/a.mjs"]; }
    }
  });
  await o.run();
  const done = o.events("finding_done")[0];
  assert.equal(done.outcome, "merged", JSON.stringify(done));
});
