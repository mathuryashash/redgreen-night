import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CODES, DEFAULT_POLICY, evaluateFinal, evaluateLocal, evaluateRed, forbiddenTouched, globToRegExp, normalizeRepoPath, plainReason
} from "../src/gate.mjs";

const HEAD = "a".repeat(40);
const pass = { status: "pass" };
const fail = { status: "fail", failedTests: ["attack"] };

const goodSonar = () => ({
  headSha: HEAD,
  pullRequest: { key: "7", commit: { sha: HEAD }, status: { qualityGateStatus: "OK" } },
  projectStatus: { projectStatus: { status: "OK", conditions: [] } },
  timedOut: false
});

const good = (over = {}) => ({
  baseAttack: fail,
  fixedAttack: pass,
  oldSuite: pass,
  changedFiles: ["lib/files.js"],
  baselineFailingTests: [],
  sonar: goodSonar(),
  ...over
});

test("happy path: everything green merges", () => {
  const v = evaluateFinal(good());
  assert.equal(v.decision, "merge");
  assert.equal(v.merge, true);
  assert.deepEqual(v.codes, []);
});

// ---- RED stage
test("red: attack test passes on base -> could not prove", () => {
  const v = evaluateRed({ baseAttack: pass });
  assert.equal(v.decision, "could_not_prove");
  assert.deepEqual(v.codes, [CODES.ATTACK_PASSES_ON_BASE]);
});
test("red: attack test crashes on base -> could not prove, not proof", () => {
  const v = evaluateRed({ baseAttack: { status: "error" } });
  assert.deepEqual(v.codes, [CODES.ATTACK_ERRORED_ON_BASE]);
  assert.equal(v.decision, "could_not_prove");
});
test("red: attack test times out on base -> could not prove", () => {
  assert.deepEqual(evaluateRed({ baseAttack: { status: "timeout" } }).codes, [CODES.ATTACK_TIMEOUT_ON_BASE]);
});
test("red: a real assertion failure is proof", () => {
  assert.equal(evaluateRed({ baseAttack: fail }).decision, "proved");
});
test("red: missing run is a refusal, never proof", () => {
  assert.equal(evaluateRed({}).decision, "refuse");
  assert.equal(evaluateRed().decision, "refuse");
  assert.equal(evaluateRed({ baseAttack: { status: "banana" } }).decision, "refuse");
});

// ---- refusal paths of the full gate
test("attack test passes on base blocks the merge even if everything else is green", () => {
  const v = evaluateFinal(good({ baseAttack: pass }));
  assert.equal(v.merge, false);
  assert.equal(v.decision, "could_not_prove");
  assert.ok(v.codes.includes(CODES.ATTACK_PASSES_ON_BASE));
});
test("attack test still fails after the fix", () => {
  const v = evaluateFinal(good({ fixedAttack: fail }));
  assert.equal(v.decision, "refuse");
  assert.deepEqual(v.codes, [CODES.ATTACK_STILL_FAILS]);
});
test("attack test errors after the fix counts as still failing", () => {
  assert.deepEqual(evaluateFinal(good({ fixedAttack: { status: "error" } })).codes, [CODES.ATTACK_STILL_FAILS]);
});
test("attack test not run after the fix", () => {
  assert.deepEqual(evaluateFinal(good({ fixedAttack: undefined })).codes, [CODES.ATTACK_NOT_RUN_AFTER_FIX]);
});
test("old tests fail after the fix", () => {
  const v = evaluateFinal(good({ oldSuite: { status: "fail", failedTests: ["reads a file"] } }));
  assert.deepEqual(v.codes, [CODES.OLD_TESTS_FAIL]);
  assert.deepEqual(v.reasons[0].detail.newlyFailing, ["reads a file"]);
});
test("old tests not run, errored or timed out are refusals", () => {
  assert.deepEqual(evaluateFinal(good({ oldSuite: undefined })).codes, [CODES.OLD_TESTS_NOT_RUN]);
  assert.deepEqual(evaluateFinal(good({ oldSuite: { status: "error" } })).codes, [CODES.OLD_TESTS_NOT_RUN]);
  assert.deepEqual(evaluateFinal(good({ oldSuite: { status: "timeout" } })).codes, [CODES.OLD_TESTS_TIMEOUT]);
});
test("old tests that already failed on base are tolerated, new failures are not", () => {
  const baseline = ["flaky A", "flaky B"];
  const ok = evaluateFinal(good({ oldSuite: { status: "fail", failedTests: ["flaky A"] }, baselineFailingTests: baseline }));
  assert.equal(ok.merge, true);
  const bad = evaluateFinal(good({ oldSuite: { status: "fail", failedTests: ["flaky A", "new one"] }, baselineFailingTests: baseline }));
  assert.deepEqual(bad.codes, [CODES.OLD_TESTS_FAIL]);
  assert.deepEqual(bad.reasons[0].detail.newlyFailing, ["new one"]);
});
test("a failing suite with no named failures is not excused by the baseline", () => {
  const v = evaluateFinal(good({ oldSuite: { status: "fail", failedTests: [] }, baselineFailingTests: ["x"] }));
  assert.deepEqual(v.codes, [CODES.OLD_TESTS_FAIL]);
});
test("forbidden files: tests, workflows, sonar config, manifests", () => {
  for (const file of ["tests/old.test.mjs", "test/a/b.js", "src/x.test.js", "src/x.spec.ts", ".github/workflows/ci.yml", "sonar-project.properties", "package.json", "lib/__tests__/a.js", "package-lock.json"]) {
    const v = evaluateFinal(good({ changedFiles: ["lib/files.js", file] }));
    assert.deepEqual(v.codes, [CODES.FORBIDDEN_FILES], file);
    assert.deepEqual(v.reasons[0].detail.files, [file]);
  }
});
test("forbidden: paths that climb out or are absolute are refused", () => {
  for (const file of ["../outside.js", "lib/../../x.js", "/etc/passwd", "C:\\Windows\\x.dll", "C:/x.js"]) {
    assert.deepEqual(evaluateFinal(good({ changedFiles: [file] })).codes, [CODES.FORBIDDEN_FILES], file);
  }
});
test("forbidden: windows separators and case do not dodge the policy", () => {
  assert.deepEqual(evaluateFinal(good({ changedFiles: ["Tests\\Old.test.mjs"] })).codes, [CODES.FORBIDDEN_FILES]);
  assert.deepEqual(evaluateFinal(good({ changedFiles: [".GitHub/Workflows/a.yml"] })).codes, [CODES.FORBIDDEN_FILES]);
});
test("a normal source path is allowed", () => {
  assert.equal(evaluateFinal(good({ changedFiles: ["lib/files.js", "src/deep/a/b.mjs"] })).merge, true);
});
test("empty change is refused", () => {
  assert.deepEqual(evaluateFinal(good({ changedFiles: [] })).codes, [CODES.NO_CHANGES]);
});
test("missing changed file list is refused", () => {
  assert.deepEqual(evaluateFinal(good({ changedFiles: undefined })).codes, [CODES.INVALID_INPUT]);
});
test("too many files", () => {
  const files = Array.from({ length: DEFAULT_POLICY.maxChangedFiles + 1 }, (_, i) => `lib/f${i}.js`);
  assert.deepEqual(evaluateFinal(good({ changedFiles: files })).codes, [CODES.TOO_MANY_FILES]);
  assert.equal(evaluateFinal(good({ changedFiles: files, policy: { maxChangedFiles: 10 } })).merge, true);
});

// ---- Sonar paths
test("sonar status ERROR", () => {
  const s = goodSonar();
  s.projectStatus = { projectStatus: { status: "ERROR", conditions: [{ metricKey: "new_security_rating", status: "ERROR" }] } };
  s.pullRequest.status.qualityGateStatus = "ERROR";
  const v = evaluateFinal(good({ sonar: s }));
  assert.deepEqual(v.codes, [CODES.SONAR_ERROR]);
  assert.match(v.sonar.detail, /new_security_rating/);
});
test("sonar analysis missing after timeout", () => {
  const v = evaluateFinal(good({ sonar: { headSha: HEAD, pullRequest: null, projectStatus: null, timedOut: true } }));
  assert.deepEqual(v.codes, [CODES.SONAR_MISSING]);
});
test("sonar analysis for an older commit is stale", () => {
  const s = goodSonar();
  s.pullRequest.commit.sha = "b".repeat(40);
  s.timedOut = true;
  assert.deepEqual(evaluateFinal(good({ sonar: s })).codes, [CODES.SONAR_STALE]);
});
test("stale analysis with OK status is still not a pass, even before the timeout", () => {
  const s = goodSonar();
  s.pullRequest.commit.sha = "b".repeat(40);
  const v = evaluateFinal(good({ sonar: s }));
  assert.equal(v.merge, false);
  assert.deepEqual(v.codes, [CODES.SONAR_PENDING]);
});
test("sonar timeout: entry for this commit but no verdict", () => {
  const s = goodSonar();
  s.projectStatus = null;
  s.timedOut = true;
  assert.deepEqual(evaluateFinal(good({ sonar: s })).codes, [CODES.SONAR_TIMEOUT]);
});
test("sonar API error body counts as no verdict", () => {
  const s = goodSonar();
  s.projectStatus = { errors: [{ msg: "Component not found" }] };
  s.timedOut = true;
  assert.deepEqual(evaluateFinal(good({ sonar: s })).codes, [CODES.SONAR_TIMEOUT]);
});
test("sonar still pending is not a pass", () => {
  const v = evaluateFinal(good({ sonar: { headSha: HEAD, pullRequest: null, projectStatus: null, timedOut: false } }));
  assert.deepEqual(v.codes, [CODES.SONAR_PENDING]);
});
test("sonar never consulted is not a pass", () => {
  assert.deepEqual(evaluateFinal(good({ sonar: undefined })).codes, [CODES.SONAR_NOT_CHECKED]);
  assert.deepEqual(evaluateFinal(good({ sonar: null })).codes, [CODES.SONAR_NOT_CHECKED]);
});
test("sonar with no head sha is not a pass", () => {
  assert.equal(evaluateFinal(good({ sonar: { ...goodSonar(), headSha: "" } })).merge, false);
});
test("sonar list entry disagreeing with the status endpoint is not trusted", () => {
  const s = goodSonar();
  s.pullRequest.status.qualityGateStatus = "ERROR";
  assert.deepEqual(evaluateFinal(good({ sonar: s })).codes, [CODES.SONAR_ERROR]);
});
test("sonar unknown status like NONE is not a pass", () => {
  const s = goodSonar();
  s.projectStatus = { projectStatus: { status: "NONE" } };
  assert.equal(evaluateFinal(good({ sonar: s })).merge, false);
});
test("sha comparison ignores case", () => {
  const s = goodSonar();
  s.pullRequest.commit.sha = HEAD.toUpperCase();
  assert.equal(evaluateFinal(good({ sonar: s })).merge, true);
});

// ---- combos and invariants
test("all reasons are reported, not just the first", () => {
  const v = evaluateFinal(good({ fixedAttack: fail, oldSuite: { status: "fail", failedTests: ["x"] }, changedFiles: ["tests/a.test.js"], sonar: null }));
  assert.deepEqual(v.codes.sort(), [CODES.ATTACK_STILL_FAILS, CODES.FORBIDDEN_FILES, CODES.OLD_TESTS_FAIL, CODES.SONAR_NOT_CHECKED].sort());
});
test("evaluateFinal with no input refuses", () => {
  assert.equal(evaluateFinal().merge, false);
  assert.equal(evaluateFinal({}).merge, false);
  assert.equal(evaluateLocal().merge, false);
});
test("every code has plain words", () => {
  for (const code of Object.values(CODES)) assert.ok(!plainReason(code).startsWith("Refused for an unknown"), code);
});
test("only an all-clear verdict can merge: sweep of single failures", () => {
  const breakers = [
    { baseAttack: pass }, { baseAttack: { status: "error" } }, { fixedAttack: fail }, { oldSuite: fail },
    { changedFiles: [] }, { changedFiles: ["tests/x.js"] }, { sonar: null }
  ];
  for (const b of breakers) assert.equal(evaluateFinal(good(b)).merge, false, JSON.stringify(b));
});
test("the gate does not mutate its input", () => {
  const input = good();
  const copy = structuredClone(input);
  evaluateFinal(input);
  assert.deepEqual(input, copy);
});

// ---- helpers
test("normalizeRepoPath", () => {
  assert.equal(normalizeRepoPath("a\\b/./c"), "a/b/c");
  assert.equal(normalizeRepoPath("../a"), null);
  assert.equal(normalizeRepoPath(""), null);
  assert.equal(normalizeRepoPath(5), null);
});
test("globToRegExp", () => {
  assert.ok(globToRegExp("tests/**").test("tests/a/b.js"));
  assert.ok(!globToRegExp("tests/**").test("src/tests/a.js"));
  assert.ok(globToRegExp("**/*.test.*").test("src/a/b.test.mjs"));
  assert.ok(globToRegExp("**/*.test.*").test("b.test.mjs"));
  assert.ok(!globToRegExp("*.js").test("a/b.js"));
  assert.deepEqual(forbiddenTouched(["a.js", "tests/b.js"], ["tests/**"]), ["tests/b.js"]);
});
