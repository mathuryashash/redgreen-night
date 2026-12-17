// Tirion hand-off. Argument building and exit-code reading are pure. The runner uses spawn with an
// argument array and an allowlisted environment (never a shell string; the home path has a space).

import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOT_FOUND, TIRION_EXE, safeSpawn } from "./safe-exec.mjs";
import { killTree } from "./testrun.mjs";

export const DEFAULT_TIRION = TIRION_EXE;

// Every Tirion --result-file lives here, named after a run id.
export const RUNS_DIR = join(tmpdir(), "redgreen-tirion-runs");
const RUN_ID = /^([A-Za-z0-9_-]{1,64})$/;

function runIdFile(runId) {
  const m = typeof runId === "string" ? RUN_ID.exec(runId) : null;
  if (!m) throw new TypeError("run id must match /^[A-Za-z0-9_-]{1,64}$/");
  return join(RUNS_DIR, `${m[1]}.json`);
}

// The result file path for a run id. Creates RUNS_DIR. Pass the same run id to readTirionResult.
export function resultFilePath(runId) {
  const file = runIdFile(runId);
  mkdirSync(RUNS_DIR, { recursive: true });
  return file;
}

export function buildTirionArgs({ prompt, cwd, sessionId, resume = false, resultFile, timeoutSec = 900, maxModelRequests = 40, model, permissionMode = "fail-on-ask" }) {
  if (!prompt || !cwd || !sessionId || !resultFile) throw new Error("buildTirionArgs needs prompt, cwd, sessionId and resultFile");
  const args = ["--prompt", prompt, "-C", cwd, "--access", "workspace", "--prompt-permission-mode", permissionMode,
    resume ? "--resume" : "--session-id", sessionId,
    "--result-file", resultFile, "--timeout", String(timeoutSec), "--max-model-requests", String(maxModelRequests)];
  if (model) args.push("--build-base-model", model);
  return args;
}

// From `tirion --help`: 0 ok, 1 failed, 2 usage, 3 not found, 75 provider unreachable (safe to rerun), 130 Ctrl+C, 143 timeout.
export function interpretTirionExit(code) {
  const table = {
    0: { ok: true, retry: false, why: "ok" },
    1: { ok: false, retry: false, why: "Tirion reported failure" },
    2: { ok: false, retry: false, why: "bad Tirion arguments" },
    3: { ok: false, retry: false, why: "Tirion not found" },
    75: { ok: false, retry: true, why: "model provider unreachable" },
    130: { ok: false, retry: false, why: "interrupted" },
    143: { ok: false, retry: false, why: "Tirion timeout" }
  };
  return table[code] ?? { ok: false, retry: false, why: `unknown exit code ${code}` };
}

export function redPrompt(finding, testPath, hint = "") {
  return [
    "ROLE: attack-test writer. You are not allowed to fix anything.",
    `SonarQube found this security issue: rule ${finding.ruleKey} in ${finding.file}${finding.line ? ` line ${finding.line}` : ""}: ${finding.message}`,
    `Write ONE test file at ${testPath} that demonstrates the problem by FAILING on the current code.`,
    "Use the project's own test framework. Do not edit any other file. Do not change the code under test.",
    "If you cannot make a real failing test, say so plainly and write nothing.",
    ...(hint ? [hint] : [])
  ].join("\n");
}

export function fixPrompt(finding, testPath, hint = "") {
  return [
    "ROLE: fixer.",
    `Fix this SonarQube security issue: rule ${finding.ruleKey} in ${finding.file}${finding.line ? ` line ${finding.line}` : ""}: ${finding.message}`,
    `The attack test ${testPath} currently fails and must pass after your change.`,
    "Keep the change small. Do not edit tests, CI files, package manifests or Sonar settings. Existing tests must keep passing.",
    ...(hint ? [hint] : [])
  ].join("\n");
}

const ENV_ALLOW = ["PATH", "SystemRoot", "SYSTEMROOT", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "TEMP", "TMP", "HOME", "ComSpec", "PATHEXT"];

export function tirionEnv(source = process.env) {
  const env = {};
  for (const k of ENV_ALLOW) if (source[k] !== undefined) env[k] = source[k];
  env.TIRION_DISABLE_TELEMETRY = "1";
  env.TIRION_DISABLE_TRACE_UPLOADS = "1";
  return env;
}

// Reads Tirion's --result-file JSON. Fields seen in a real run (Tirion 0.4.0.980): outcome {status, reason},
// exit_code, exit_classification, model_steps, usage, tools {calls, errors}, final_text. A run exited 1 with
// outcome "incomplete / recovery_exhausted" after it had written a perfectly good test, so the exit code is
// recorded but never used as the verdict. The gate judges the files.
export function readTirionResult(runId) {
  const file = runIdFile(runId);
  if (!existsSync(file)) return null;
  try {
    const j = JSON.parse(readFileSync(file, "utf8"));
    return { raw: j, modelRequests: j.model_steps ?? j.model_requests ?? null, outcome: j.outcome ? `${j.outcome.status}${j.outcome.reason ? `/${j.outcome.reason}` : ""}` : null, vortex: j.vortex ?? null };
  } catch { return null; }
}

export function runTirion({ args, cwd, timeoutMs, toolId = "tirion" }) {
  return new Promise((resolve) => {
    let child;
    try {
      child = safeSpawn(toolId, args, { cwd, env: tirionEnv(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      // 3 = Tirion not found, 2 = arguments or working directory refused by safe-exec
      return resolve({ code: e?.code === NOT_FOUND ? 3 : 2, tail: String(e.message) });
    }
    let tail = "";
    const keep = (d) => { tail = (tail + d).slice(-4000); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => killTree(child.pid), timeoutMs);
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: 3, tail: String(e.message) }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, tail }); });
  });
}
