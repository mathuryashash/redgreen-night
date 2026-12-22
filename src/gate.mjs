// The gate. Pure functions only: no file access, no network, no clock, no model.
// Every function takes plain data and returns plain data, so every refusal path can be unit tested.
//
// Rule for the whole module: anything missing, malformed or unknown is a refusal, never a pass.

import { classifySonar } from "./sonar.mjs";

export const CODES = Object.freeze({
  INVALID_INPUT: "INVALID_INPUT",
  ATTACK_PASSES_ON_BASE: "ATTACK_PASSES_ON_BASE",
  ATTACK_ERRORED_ON_BASE: "ATTACK_ERRORED_ON_BASE",
  ATTACK_TIMEOUT_ON_BASE: "ATTACK_TIMEOUT_ON_BASE",
  ATTACK_STILL_FAILS: "ATTACK_STILL_FAILS",
  ATTACK_NOT_RUN_AFTER_FIX: "ATTACK_NOT_RUN_AFTER_FIX",
  OLD_TESTS_FAIL: "OLD_TESTS_FAIL",
  OLD_TESTS_NOT_RUN: "OLD_TESTS_NOT_RUN",
  OLD_TESTS_TIMEOUT: "OLD_TESTS_TIMEOUT",
  NO_CHANGES: "NO_CHANGES",
  FORBIDDEN_FILES: "FORBIDDEN_FILES",
  TOO_MANY_FILES: "TOO_MANY_FILES",
  SONAR_NOT_CHECKED: "SONAR_NOT_CHECKED",
  SONAR_ERROR: "SONAR_ERROR",
  SONAR_MISSING: "SONAR_MISSING",
  SONAR_STALE: "SONAR_STALE",
  SONAR_PENDING: "SONAR_PENDING",
  SONAR_TIMEOUT: "SONAR_TIMEOUT",
  BASE_MOVED_CONFLICT: "BASE_MOVED_CONFLICT",
  // Team guards (see team.mjs). The first three are not gate verdicts on the fix, they are "a person comes first".
  HUMAN_PR_OVERLAP: "HUMAN_PR_OVERLAP",
  FROZEN_PATH: "FROZEN_PATH",
  TEAM_HOLD: "TEAM_HOLD",
  BASE_CONFLICT: "BASE_CONFLICT"
});

// Codes that mean "we never had a failing attack test", which is a different story in the report
// from "we had a proof and the fix was not good enough".
export const COULD_NOT_PROVE_CODES = new Set([
  CODES.ATTACK_PASSES_ON_BASE,
  CODES.ATTACK_ERRORED_ON_BASE,
  CODES.ATTACK_TIMEOUT_ON_BASE
]);

export const DEFAULT_POLICY = Object.freeze({
  forbiddenGlobs: Object.freeze([
    "test/**", "tests/**", "**/*.test.*", "**/*.spec.*", "**/__tests__/**",
    ".github/**", "sonar-project.properties", ".sonarcloud.properties",
    "package.json", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml",
    "requirements*.txt", "pytest.ini", "tox.ini", ".gitattributes"
  ]),
  maxChangedFiles: 5
});

const PLAIN_REASONS = {
  INVALID_INPUT: "The gate was given incomplete or malformed data, so it refused.",
  ATTACK_PASSES_ON_BASE: "The attack test passed on the unchanged code, so it does not prove the problem.",
  ATTACK_ERRORED_ON_BASE: "The attack test crashed on the unchanged code instead of failing an assertion, so it proves nothing.",
  ATTACK_TIMEOUT_ON_BASE: "The attack test timed out on the unchanged code.",
  ATTACK_STILL_FAILS: "The attack test still fails after the fix.",
  ATTACK_NOT_RUN_AFTER_FIX: "The attack test was not run on the fixed code.",
  OLD_TESTS_FAIL: "The existing test suite fails after the fix.",
  OLD_TESTS_NOT_RUN: "The existing test suite was not run on the fixed code.",
  OLD_TESTS_TIMEOUT: "The existing test suite timed out after the fix.",
  NO_CHANGES: "The fix changed no files.",
  FORBIDDEN_FILES: "The fix touched files it is not allowed to touch.",
  TOO_MANY_FILES: "The fix changed more files than the limit allows.",
  BASE_MOVED_CONFLICT: "The base branch moved while this fix was being made and the fix no longer rebases onto it cleanly, so nothing was pushed.",
  SONAR_NOT_CHECKED: "SonarQube Cloud has not judged this change yet.",
  SONAR_ERROR: "SonarQube Cloud quality gate failed for this change.",
  SONAR_MISSING: "SonarQube Cloud has no analysis for this change.",
  SONAR_STALE: "SonarQube Cloud analysed a different commit than the one we would merge.",
  SONAR_PENDING: "SonarQube Cloud analysis was still pending.",
  SONAR_TIMEOUT: "SonarQube Cloud did not answer before the time limit.",
  HUMAN_PR_OVERLAP: "A teammate has an open pull request that touches the same file, so I left this finding alone.",
  FROZEN_PATH: "The file is listed in the team's freeze file, so I left this finding alone.",
  TEAM_HOLD: "A teammate put a hold on this pull request, so it was not merged. It stays open.",
  BASE_CONFLICT: "The base branch moved and the pull request could not be brought up to date without a conflict, so it was not merged."
};

export const plainReason = (code) => PLAIN_REASONS[code] ?? "Refused for an unknown reason.";

const reason = (code, detail) => ({ code, plain: plainReason(code), ...(detail === undefined ? {} : { detail }) });

// ---------------------------------------------------------------- path policy

export function normalizeRepoPath(p) {
  if (typeof p !== "string" || p.length === 0) return null;
  const slashed = p.replaceAll("\\", "/");
  if (slashed.startsWith("/") || /^[a-zA-Z]:/.test(slashed)) return null;
  const out = [];
  for (const part of slashed.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") return null;
    out.push(part);
  }
  return out.length ? out.join("/") : null;
}

export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") { re += "(?:.*/)?"; i += 2; } else { re += ".*"; i += 1; }
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "i");
}

export function forbiddenTouched(changedFiles, globs) {
  const compiled = globs.map(globToRegExp);
  const bad = [];
  for (const file of changedFiles) {
    const norm = normalizeRepoPath(file);
    // A path we cannot normalise (absolute, or climbing out with "..") is treated as forbidden.
    if (norm === null || compiled.some((rx) => rx.test(norm))) bad.push(file);
  }
  return bad;
}

// ---------------------------------------------------------------- test run shape
// A run is { status: "pass" | "fail" | "error" | "timeout", failedTests?: string[] }.
// "fail" means assertions failed. "error" means the run itself broke (syntax error, no tests found).

const RUN_STATUSES = new Set(["pass", "fail", "error", "timeout"]);
const isRun = (r) => r !== null && typeof r === "object" && RUN_STATUSES.has(r.status);

// Step 1 of the product: RED. The attack test must FAIL on the unchanged code.
export function evaluateRed({ baseAttack } = {}) {
  if (!isRun(baseAttack)) return verdict("refuse", [reason(CODES.INVALID_INPUT, "baseAttack run missing")]);
  switch (baseAttack.status) {
    case "fail": return verdict("proved", []);
    case "pass": return verdict("could_not_prove", [reason(CODES.ATTACK_PASSES_ON_BASE)]);
    case "timeout": return verdict("could_not_prove", [reason(CODES.ATTACK_TIMEOUT_ON_BASE)]);
    default: return verdict("could_not_prove", [reason(CODES.ATTACK_ERRORED_ON_BASE)]);
  }
}

// Old tests that already failed on the base commit are tolerated, but only those exact ones.
export function newlyFailingTests(oldSuite, baselineFailing = []) {
  const known = new Set(baselineFailing);
  return (oldSuite.failedTests ?? []).filter((name) => !known.has(name));
}

// Everything that can be judged without SonarQube. Used before anything is pushed.
export function evaluateLocal(input = {}) {
  const { baseAttack, fixedAttack, oldSuite, changedFiles, baselineFailingTests = [] } = input;
  const policy = { ...DEFAULT_POLICY, ...(input.policy ?? {}) };
  const reasons = [];

  const red = evaluateRed({ baseAttack });
  reasons.push(...red.reasons);

  if (!isRun(fixedAttack)) reasons.push(reason(CODES.ATTACK_NOT_RUN_AFTER_FIX));
  else if (fixedAttack.status !== "pass") reasons.push(reason(CODES.ATTACK_STILL_FAILS, { status: fixedAttack.status }));

  if (!isRun(oldSuite)) reasons.push(reason(CODES.OLD_TESTS_NOT_RUN));
  else if (oldSuite.status === "timeout") reasons.push(reason(CODES.OLD_TESTS_TIMEOUT));
  else if (oldSuite.status === "error") reasons.push(reason(CODES.OLD_TESTS_NOT_RUN, { why: "suite errored" }));
  else if (oldSuite.status === "fail") {
    const fresh = newlyFailingTests(oldSuite, baselineFailingTests);
    // A failing suite with no named failures is not explained by the baseline, so it still refuses.
    if (fresh.length > 0 || (oldSuite.failedTests ?? []).length === 0) {
      reasons.push(reason(CODES.OLD_TESTS_FAIL, { newlyFailing: fresh }));
    }
  }

  if (!Array.isArray(changedFiles)) reasons.push(reason(CODES.INVALID_INPUT, "changedFiles missing"));
  else if (changedFiles.length === 0) reasons.push(reason(CODES.NO_CHANGES));
  else {
    const bad = forbiddenTouched(changedFiles, policy.forbiddenGlobs);
    if (bad.length) reasons.push(reason(CODES.FORBIDDEN_FILES, { files: bad }));
    if (changedFiles.length > policy.maxChangedFiles) {
      reasons.push(reason(CODES.TOO_MANY_FILES, { count: changedFiles.length, max: policy.maxChangedFiles }));
    }
  }
  return finish(reasons);
}

// The merge decision. Local checks plus the SonarQube verdict for the exact head SHA.
// input.sonar = { headSha, pullRequest, projectStatus, timedOut } (raw API data, see sonar.mjs)
export function evaluateFinal(input = {}) {
  const local = evaluateLocal(input);
  const reasons = [...local.reasons];
  const sonar = input.sonar === undefined || input.sonar === null
    ? { state: "not_checked" }
    : classifySonar(input.sonar);
  const sonarCodes = {
    ok: null,
    not_checked: CODES.SONAR_NOT_CHECKED,
    error: CODES.SONAR_ERROR,
    missing: CODES.SONAR_MISSING,
    stale: CODES.SONAR_STALE,
    pending: CODES.SONAR_PENDING,
    timeout: CODES.SONAR_TIMEOUT
  };
  const sonarCode = Object.hasOwn(sonarCodes, sonar.state) ? sonarCodes[sonar.state] : CODES.INVALID_INPUT;
  if (sonarCode) reasons.push(reason(sonarCode, sonar.detail));
  const result = finish(reasons);
  return { ...result, sonar };
}

function finish(reasons) {
  if (reasons.length === 0) return verdict("merge", []);
  const unprovable = reasons.some((r) => COULD_NOT_PROVE_CODES.has(r.code));
  return verdict(unprovable ? "could_not_prove" : "refuse", reasons);
}

function verdict(decision, reasons) {
  return { decision, merge: decision === "merge", reasons, codes: reasons.map((r) => r.code) };
}
