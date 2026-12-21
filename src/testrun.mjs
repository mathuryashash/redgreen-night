// Runs a test command in a worktree and turns TAP output into the small run shape the gate uses:
// { status: "pass" | "fail" | "error" | "timeout", tests, pass, fail, failedTests }.
// parseTap is pure. runTests spawns a process with an argument array (no shell, safe with spaces in paths).

import { safeSpawn, safeSpawnSync } from "./safe-exec.mjs";

// runTests only launches a test runner: its command must be one of these tool ids.
const TEST_TOOLS = Object.freeze(["node", "npm"]);

// Lines a runner prints when it gave up (ava: no test finished for the --timeout, or the run timed out).
const HARNESS_FAILURE = /^(?:Exited because no new tests completed|Timed out while running tests|Failed to exit)/i;
const FILE_NAME = /\.(?:[cm]?[jt]sx?)$/i;

// Drops an optional trailing "# directive" (whitespace, then "# ") from a TAP test name. A linear scan, because a
// lazy name followed by an optional directive in one regular expression backtracks super-linearly.
function stripDirective(rest) {
  for (let p = rest.indexOf("# ", 2); p !== -1; p = rest.indexOf("# ", p + 1)) {
    if (/\s/.test(rest[p - 1])) return rest.slice(0, p);
  }
  return rest;
}

export function parseTap(text, exitCode) {
  const failedTests = [];
  let fileLevelFailure = false;
  let harnessFailure = null;
  let tests = null;
  let pass = null;
  let fail = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const m = /^(\s*)not ok \d+ - (.+)$/.exec(raw);
    if (m) {
      const name = stripDirective(m[2]).trim();
      // ava's own watchdog lines are the harness giving up, not a test that failed an assertion.
      if (HARNESS_FAILURE.test(name)) { harnessFailure = name; continue; }
      // Node reports a test FILE that crashed (syntax error, missing import) as a failing "test" named after the file.
      if (FILE_NAME.test(name)) fileLevelFailure = true;
      else failedTests.push(name);
      continue;
    }
    const s = /^# (tests|pass|fail) (\d+)/.exec(raw);
    if (s) {
      const n = Number(s[2]);
      if (s[1] === "tests") tests = n;
      else if (s[1] === "pass") pass = n;
      else fail = n;
    }
  }
  if (harnessFailure) return { status: "error", tests: tests ?? 0, pass: pass ?? 0, fail: fail ?? 0, failedTests, why: `the test harness gave up: ${harnessFailure}` };
  if (tests === null || tests === 0) return { status: "error", tests: tests ?? 0, pass: pass ?? 0, fail: fail ?? 0, failedTests, why: "no test results found" };
  if (fileLevelFailure && failedTests.length === 0) return { status: "error", tests, pass, fail, failedTests, why: "the test file crashed before any test ran" };
  if ((fail ?? 0) > 0 || failedTests.length > 0 || exitCode !== 0) {
    return { status: "fail", tests, pass, fail, failedTests: [...new Set(failedTests)] };
  }
  return { status: "pass", tests, pass, fail: 0, failedTests: [] };
}

export function killTree(pid) {
  if (process.platform === "win32") {
    try { safeSpawnSync("taskkill", ["/F", "/T", "/PID", String(pid)], { stdio: "ignore" }); } catch { /* taskkill missing: nothing more to do */ }
  }
  else { try { process.kill(-pid, "SIGKILL"); } catch { /* already gone */ } }
}

// When this code itself runs under `node --test`, NODE_TEST_CONTEXT is set and a nested `node --test`
// would print machine-readable output instead of TAP. Strip it so the target's tests report normally.
export function cleanEnv(source = process.env) {
  const env = { ...source };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

export function runTests({ command, args = [], cwd, timeoutMs = 120_000, env }) {
  return new Promise((resolve) => {
    let out = "";
    let timedOut = false;
    let child;
    try {
      if (!TEST_TOOLS.includes(command)) throw new TypeError(`test command must be a tool id (${TEST_TOOLS.join(", ")})`);
      child = safeSpawn(command, args, { cwd, env: env ?? cleanEnv(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      return resolve({ status: "error", tests: 0, pass: 0, fail: 0, failedTests: [], why: String(err.message) });
    }
    const timer = setTimeout(() => { timedOut = true; killTree(child.pid); }, timeoutMs);
    const take = (d) => { if (out.length < 2_000_000) out += d; };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("error", (err) => { clearTimeout(timer); resolve({ status: "error", tests: 0, pass: 0, fail: 0, failedTests: [], why: String(err.message) }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) return resolve({ status: "timeout", tests: 0, pass: 0, fail: 0, failedTests: [], why: `killed after ${timeoutMs} ms` });
      resolve({ ...parseTap(out, code), exitCode: code });
    });
  });
}
