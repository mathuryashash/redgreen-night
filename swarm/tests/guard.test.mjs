import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateAction, validateBranch, validatePath, assertSafeCommand, changedLines, applyEdits, branchPrefix, mark } from "../lib/guard.mjs";
import { formatComment } from "../lib/executor.mjs";
import { hasSecret, redact } from "../lib/env.mjs";

const cfg = JSON.parse(readFileSync(new URL("../personas.json", import.meta.url), "utf8"));
const FILE = "'use strict';\nconst a = 1;\nconst b = 2;\nmodule.exports = { a, b };\n";
const prs = new Map([
  [10, { number: 10, state: "OPEN", head: "redgreen/abc", title: "RedGreen Night: x" }],
  [11, { number: 11, state: "OPEN", head: "team/priya/feat-1", title: "[sim:Priya] x" }],
  [12, { number: 12, state: "OPEN", head: "team/leo/other", title: "[sim:Leo] x" }],
  [13, { number: 13, state: "MERGED", head: "redgreen/old", title: "old" }]
]);
const commits = {
  bot1: { sha: "b".repeat(40), subject: "RedGreen Night: javascript:S4502 in routes/admin.js (#5)", isBotFix: true },
  human: { sha: "c".repeat(40), subject: "Add a thing", isBotFix: false },
  rev: { sha: "d".repeat(40), subject: 'Revert "RedGreen Night: x"', isBotFix: true }
};
const backend = {
  getPR: async (n) => prs.get(n) ?? null,
  getCommit: async (s) => Object.values(commits).find((c) => c.sha.startsWith(s)) ?? null,
  readFile: async (p) => (p === "routes/admin.js" || p === "README.md" ? FILE : null)
};
const v = (name, action, extra = {}) => validateAction(action, { personaName: name, persona: cfg.personas[name], limits: cfg.limits, backend, source: "llm", allowed: null, effectsSoFar: 0, branchSuffix: "t1", ...extra });
const create = (path, content = "'use strict';\nmodule.exports = 1;\n") => ({ path, mode: "create", content });
const pr = (files, extra = {}) => ({ type: "open_pr", branch: "x-feature", title: "Add stuff", commit_message: "Add stuff", files, ...extra });

test("persona may only do its allowed action types", async () => {
  assert.equal((await v("Marcus", pr([create("lib/a.js")]))).ok, false);
  assert.match((await v("Marcus", pr([create("lib/a.js")]))).errors[0], /may not do open_pr/);
  assert.equal((await v("Priya", { type: "push_master", commit_message: "x", files: [create("lib/a.js")] })).ok, false);
  assert.equal((await v("Priya", { type: "revert_commit", sha: commits.bot1.sha })).ok, false);
  assert.equal((await v("Leo", { type: "freeze", patterns: ["lib/**"] })).ok, false);
});

test("wrong repo and unknown types are rejected", async () => {
  assert.match((await v("Priya", { type: "noop", repo: "someone/else" })).errors[0], /repo must be/);
  assert.match((await v("Priya", { type: "delete_repo" })).errors[0], /unknown action type/);
  assert.equal((await v("Priya", null)).ok, false);
});

test("oncall_restart is script-only", async () => {
  assert.match((await v("Sam", { type: "oncall_restart" }, { source: "llm" })).errors.join(), /script-only/);
  assert.equal((await v("Sam", { type: "oncall_restart" }, { source: "script" })).ok, true);
  assert.equal((await v("Priya", { type: "oncall_restart" }, { source: "script" })).ok, false);
});

test("open_pr: normalizes title and branch, checks files", async () => {
  const r = await v("Priya", pr([create("lib/a.js")]));
  assert.equal(r.ok, true, r.errors?.join());
  assert.equal(r.action.plan.title, "[sim:Priya] Add stuff");
  assert.equal(r.action.plan.branch, "team/priya/x-feature-t1");
  const r2 = await v("Priya", pr([create("lib/a.js")], { title: "[sim:Dana] pretend" }));
  assert.equal(r2.action.plan.title, "[sim:Priya] pretend");
  assert.equal((await v("Priya", pr([create("lib/a.js")], { branch: "redgreen/steal" }))).action.plan.branch.startsWith("team/priya/"), true);
});

test("branch rules: team/<name>/ only, never redgreen/", () => {
  assert.equal(validateBranch("Priya", "team/priya/ok-1"), null);
  assert.match(validateBranch("Priya", "redgreen/abc"), /team\/priya\//);
  assert.match(validateBranch("Priya", "team/leo/x"), /team\/priya\//);
  assert.match(validateBranch("Priya", "team/priya/a..b"), /bad branch/);
  assert.match(validateBranch("Priya", "team/priya/x.lock"), /bad branch/);
  assert.equal(branchPrefix("Dana"), "team/dana/");
});

test("path rules", () => {
  for (const bad of ["../x.js", "/etc/passwd", "C:/x.js", "a\\b.js", "a//b.js", "./x.js", "", ".git/config", ".github/workflows/ci.yml", "node_modules/x/index.js", "package.json", "test/specs/redgreen_abc.js", "test/specs/sub/redgreen_x.js", ".redgreen/freeze.txt", "Dockerfile", "sonar-project.properties"]) assert.notEqual(validatePath(bad), null, bad);
  for (const ok of ["lib/a.js", "routes/sim-download.js", "README.md", "test/specs/priya_feature.js"]) assert.equal(validatePath(ok), null, ok);
});

test("max 3 files and 150 changed lines", async () => {
  const four = [1, 2, 3, 4].map((i) => create(`lib/f${i}.js`));
  assert.match((await v("Priya", pr(four))).errors[0], /at most 3 files/);
  assert.equal((await v("Priya", pr(four.slice(0, 3)))).ok, true);
  const big = "'use strict';\n" + Array.from({ length: 151 }, (_, i) => `const v${i} = ${i};`).join("\n") + "\n";
  assert.match((await v("Priya", pr([create("lib/big.js", big)]))).errors.join(), /exceeds the limit of 150/);
  const ok = "'use strict';\n" + Array.from({ length: 100 }, (_, i) => `const v${i} = ${i};`).join("\n") + "\n";
  assert.equal((await v("Priya", pr([create("lib/ok.js", ok)]))).ok, true);
  // total across files counts
  assert.equal((await v("Priya", pr([create("lib/o1.js", ok), create("lib/o2.js", ok)]))).ok, false);
});

test("JS must pass node --check, JSON must parse", async () => {
  const r = await v("Priya", pr([create("lib/bad.js", "const = ;\n")]));
  assert.match(r.errors.join(), /node --check failed/);
  assert.match((await v("Priya", pr([create("lib/bad.json", "{oops")]))).errors.join(), /invalid JSON/);
  assert.equal((await v("Priya", pr([create("lib/fine.js", "const x = 1;\n")]))).ok, true);
  const e = await v("Priya", pr([{ path: "routes/admin.js", mode: "edit", edits: [{ find: "const b = 2;", replace: "const b = ;" }] }]));
  assert.match(e.errors.join(), /node --check failed/);
});

test("edits must match exactly once; create must not overwrite", async () => {
  assert.match((await v("Priya", pr([{ path: "routes/admin.js", mode: "edit", edits: [{ find: "nope", replace: "x" }] }]))).errors[0], /not found/);
  assert.match((await v("Priya", pr([{ path: "routes/admin.js", mode: "edit", edits: [{ find: "const", replace: "let" }] }]))).errors[0], /not unique/);
  assert.match((await v("Priya", pr([create("routes/admin.js")]))).errors[0], /already exists/);
  assert.match((await v("Priya", pr([{ path: "lib/none.js", mode: "edit", edits: [{ insert_after_line: 1, text: "//x" }] }]))).errors[0], /does not exist/);
  assert.equal((await v("Priya", pr([{ path: "routes/admin.js", mode: "edit", edits: [{ insert_after_line: 1, text: "// note" }] }]))).ok, true);
  assert.equal((await v("Priya", pr([{ path: "routes/admin.js", mode: "edit", edits: [{ insert_after_line: 99, text: "// note" }] }]))).ok, false);
});

test("secrets in content or comments are rejected", async () => {
  const P = "nvapi" + "-";
  assert.equal(hasSecret("key " + P + "AbCdEfGhIjKlMnOp123"), true);
  assert.equal((await v("Priya", pr([create("lib/s.js", "const k = '" + P + "AbCdEfGhIjKlMnOp1234567890';\n")]))).ok, false);
  assert.equal((await v("Marcus", { type: "comment", pr: 10, body: "token gh" + "p_" + "a".repeat(30) })).ok, false);
  assert.ok(!redact("x " + P + "AbCdEfGhIjKlMnOp123456 y").includes(P));
});

test("comment, hold, unhold targets", async () => {
  assert.equal((await v("Marcus", { type: "comment", pr: 10, body: "looks fine" })).ok, true);
  assert.match((await v("Marcus", { type: "comment", pr: 999, body: "x" })).errors[0], /does not exist/);
  assert.match((await v("Marcus", { type: "comment", pr: 13, body: "x" })).errors[0], /not open/);
  assert.equal((await v("Marcus", { type: "comment", pr: 10, body: "" })).ok, false);
  assert.equal((await v("Marcus", { type: "hold", pr: 10, reason: "needs a second look" })).ok, true);
  assert.match((await v("Marcus", { type: "hold", pr: 11, reason: "x" })).errors.join(), /not a bot PR/);
  assert.match((await v("Marcus", { type: "hold", pr: 10, reason: "a\nb" })).errors.join(), /one line/);
  assert.equal((await v("Marcus", { type: "unhold", pr: 13 })).ok, true, "unhold on a merged bot PR is fine");
  assert.equal((await v("Priya", { type: "hold", pr: 10, reason: "x" })).ok, false);
});

test("merge_own_pr only for the persona's own team/<name>/ PRs", async () => {
  assert.equal((await v("Priya", { type: "merge_own_pr", pr: 11 })).ok, true);
  assert.match((await v("Priya", { type: "merge_own_pr", pr: 10 })).errors.join(), /not Priya's own/);
  assert.match((await v("Priya", { type: "merge_own_pr", pr: 12 })).errors.join(), /not Priya's own/);
  assert.equal((await v("Marcus", { type: "merge_own_pr", pr: 10 })).ok, false);
});

test("revert only merged bot fix commits, never a revert", async () => {
  assert.equal((await v("Leo", { type: "revert_commit", sha: commits.bot1.sha })).ok, true);
  assert.match((await v("Leo", { type: "revert_commit", sha: commits.human.sha })).errors.join(), /bot fix/);
  assert.match((await v("Leo", { type: "revert_commit", sha: commits.rev.sha })).errors.join(), /revert a revert/);
  assert.equal((await v("Leo", { type: "revert_commit", sha: "zzz" })).ok, false);
});

test("push_master: Leo only, plan carries files", async () => {
  const r = await v("Leo", { type: "push_master", commit_message: "tweak", files: [{ path: "README.md", mode: "edit", edits: [{ insert_after_line: 1, text: "<!-- x -->" }] }] });
  assert.equal(r.ok, true, r.errors?.join());
  assert.equal(r.action.plan.files[0].changed, 1);
});

test("freeze: patterns constrained, never too broad, appends to existing file", async () => {
  const r = await v("Dana", { type: "freeze", patterns: ["lib/payments/**"], reason: "rework" });
  assert.equal(r.ok, true, r.errors?.join());
  assert.match(r.action.plan.files[0].content, /^# rework \(Dana, simulated\)\nlib\/payments\/\*\*\n$/);
  for (const bad of ["**", "*", "**/*", "../x", "/abs", "a b", "lib/;rm"]) assert.equal((await v("Dana", { type: "freeze", patterns: [bad] })).ok, false, bad);
  assert.equal((await v("Dana", { type: "freeze", patterns: [] })).ok, false);
});

test("per-persona effect cap", async () => {
  const r = await v("Dana", { type: "comment_commit", sha: "a".repeat(40), body: "note" }, { effectsSoFar: cfg.limits.maxEffectsPerPersona.Dana });
  assert.match(r.errors.join(), /effect cap/);
  assert.equal((await v("Dana", { type: "noop" }, { effectsSoFar: 99 })).ok, true);
});

test("task-level allowed list narrows the persona list", async () => {
  assert.equal((await v("Marcus", { type: "comment", pr: 10, body: "x" }, { allowed: ["hold"] })).ok, false);
});

test("assertSafeCommand blocks force pushes, redgreen/ pushes, other repos, destructive gh", () => {
  assert.throws(() => assertSafeCommand("git", ["push", "--force", "origin", "master"]), /force/);
  assert.throws(() => assertSafeCommand("git", ["push", "-f", "origin", "master"]), /force/);
  assert.throws(() => assertSafeCommand("git", ["push", "--force-with-lease", "origin", "master"]), /force/);
  assert.throws(() => assertSafeCommand("git", ["push", "origin", "+master"]), /force/);
  assert.throws(() => assertSafeCommand("git", ["push", "origin", "--delete", "team/x/y"]), /destructive/);
  assert.throws(() => assertSafeCommand("git", ["push", "-u", "origin", "redgreen/abc"]), /redgreen/);
  assert.throws(() => assertSafeCommand("git", ["push", "origin", "HEAD:redgreen/abc"]), /redgreen/);
  assert.throws(() => assertSafeCommand("git", ["push", "origin", "feature"]), /not allowed/);
  assert.doesNotThrow(() => assertSafeCommand("git", ["push", "--quiet", "-u", "origin", "team/priya/x-1"]));
  assert.doesNotThrow(() => assertSafeCommand("git", ["push", "--quiet", "origin", "HEAD:master"]));
  assert.throws(() => assertSafeCommand("gh", ["pr", "comment", "1", "-R", "other/repo", "--body", "x"]), /wrong repo/);
  assert.throws(() => assertSafeCommand("gh", ["pr", "close", "1", "-R", "mathuryashash/expressCart"]), /allowlist/);
  assert.throws(() => assertSafeCommand("gh", ["repo", "delete", "mathuryashash/expressCart"]), /allowlist/);
  assert.throws(() => assertSafeCommand("gh", ["api", "repos/other/repo/issues"]), /endpoint/);
  assert.throws(() => assertSafeCommand("gh", ["api", "-X", "DELETE", "repos/mathuryashash/expressCart/git/refs/heads/x"]), /DELETE/);
  assert.doesNotThrow(() => assertSafeCommand("gh", ["pr", "comment", "1", "-R", "mathuryashash/expressCart", "--body", "we should close this and delete the repo of bad ideas"]));
  assert.doesNotThrow(() => assertSafeCommand("gh", ["api", "repos/mathuryashash/expressCart/commits?sha=master"]));
});

test("changedLines and applyEdits", () => {
  assert.equal(changedLines(null, "a\nb\nc"), 3);
  assert.equal(changedLines("a\nb\nc", "a\nB\nc"), 2);
  assert.equal(changedLines("a\nb", "a\nb"), 0);
  assert.equal(applyEdits("one\ntwo", [{ find: "two", replace: "2" }]), "one\n2");
  assert.throws(() => applyEdits("x", []), /non-empty/);
});

test("comments carry the simulated-teammate mark exactly once", () => {
  assert.equal(formatComment("Marcus", "hello"), "**Marcus (simulated teammate):** hello");
  assert.equal(formatComment("Marcus", mark("Marcus") + " hi"), "**Marcus (simulated teammate):** hi");
});
