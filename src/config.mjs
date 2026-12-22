// Configuration: defaults, then an optional JSON file, then command line flags. Dry run is the default.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const DEFAULTS = {
  runId: null, // set at start-up when not given
  runsDir: "runs",
  dryRun: true,
  liveLocal: false, // real Tirion and real local gate, but no push, no PR, no merge, SonarQube step SKIPPED
  findingRules: null, // optional list of rule keys to attempt, in this order, e.g. ["jssecurity:S2083"]
  attackTest: { dir: "tests/redgreen", prefix: "", suffix: ".test.mjs" }, // where the red writer must put its test
  testHint: "", // extra target-specific text for the red writer and fixer prompts
  targetRepoPath: null, // live mode only: the fork that Hermes imported into SonarQube Cloud
  baseBranch: "main",
  branchPrefix: "redgreen/",
  projectKey: "mathuryashash_redgreen-night",
  sonarBase: "https://sonarcloud.io",
  limits: {
    maxFindings: 12,
    maxModelRequests: 200,
    wallClockMs: 8 * 3600 * 1000,
    testTimeoutMs: 120_000
  },
  policy: {}, // overrides for forbiddenGlobs and maxChangedFiles, see gate.mjs
  pollIntervalMs: 15_000,
  sonarTimeoutMs: 20 * 60_000,
  heartbeatMs: 60_000,
  stepRetries: 2,
  patrolIntervalMs: 0, // 0 = off. Above 0, a drained queue is refetched at this interval until a limit is hit
  tirion: { model: null, timeoutSec: 900, maxModelRequests: 40, permissionMode: "fail-on-ask" },
  commands: {
    attack: { command: "node", args: ["--test", "{file}"] },
    oldSuite: { command: "node", args: ["--test", "tests/*.test.mjs"] }
  },
  dry: { stepDelayMs: 0 },
  // Team guards: respect open human pull requests, frozen paths, holds, and a base that moved (see team.mjs).
  team: { enabled: true, holdLabel: "redgreen:hold", freezeFile: ".redgreen/freeze.txt" }
};

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
export function merge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over ?? {})) out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  return out;
}

export function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`unexpected argument ${a}`);
    const [k, inline] = a.slice(2).split("=");
    const needsValue = !["dry-run", "live", "live-local", "i-understand-this-pushes", "no-team"].includes(k);
    flags[k] = needsValue ? (inline ?? argv[++i]) : true;
    if (needsValue && flags[k] === undefined) throw new Error(`--${k} needs a value`);
  }
  return flags;
}

export function buildConfig(flags = {}, fileConfig = {}) {
  let cfg = merge(DEFAULTS, fileConfig);
  const num = (v) => (v === undefined ? undefined : Number(v));
  if (flags.live) {
    if (!flags["i-understand-this-pushes"]) throw new Error("--live pushes branches and opens pull requests. Add --i-understand-this-pushes to confirm. Not enabled in stage 1.");
    cfg.dryRun = false;
  }
  if (flags["live-local"]) {
    if (flags.live) throw new Error("use either --live or --live-local, not both");
    cfg.dryRun = false;
    cfg.liveLocal = true;
  }
  if (flags["dry-run"]) { cfg.dryRun = true; cfg.liveLocal = false; }
  if (flags["no-team"]) cfg.team = { ...cfg.team, enabled: false };
  if (flags["only-rule"]) cfg.findingRules = String(flags["only-rule"]).split(",").filter(Boolean);
  if (flags["run-id"]) cfg.runId = flags["run-id"];
  if (flags["runs-dir"]) cfg.runsDir = flags["runs-dir"];
  if (flags.target) cfg.targetRepoPath = flags.target;
  if (flags["project-key"]) cfg.projectKey = flags["project-key"];
  if (flags["branch-prefix"]) cfg.branchPrefix = flags["branch-prefix"];
  cfg = merge(cfg, {
    limits: {
      ...(flags["max-findings"] ? { maxFindings: num(flags["max-findings"]) } : {}),
      ...(flags["max-model-requests"] ? { maxModelRequests: num(flags["max-model-requests"]) } : {}),
      ...(flags["wall-clock-minutes"] ? { wallClockMs: num(flags["wall-clock-minutes"]) * 60_000 } : {})
    },
    dry: flags["step-delay-ms"] ? { stepDelayMs: num(flags["step-delay-ms"]) } : {},
    ...(flags["poll-interval-ms"] ? { pollIntervalMs: num(flags["poll-interval-ms"]) } : {}),
    ...(flags["sonar-timeout-ms"] ? { sonarTimeoutMs: num(flags["sonar-timeout-ms"]) } : {}),
    ...(flags["heartbeat-ms"] ? { heartbeatMs: num(flags["heartbeat-ms"]) } : {}),
    ...(flags["patrol-minutes"] ? { patrolIntervalMs: num(flags["patrol-minutes"]) * 60_000 } : {})
  });
  if (!cfg.runId) cfg.runId = `run-${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}`;
  cfg.runDir = resolve(cfg.runsDir, cfg.runId);
  if (!cfg.dryRun && !cfg.targetRepoPath) throw new Error("live mode needs --target <path to the target repo>");
  for (const [k, v] of Object.entries({ ...cfg.limits, pollIntervalMs: cfg.pollIntervalMs, sonarTimeoutMs: cfg.sonarTimeoutMs, patrolIntervalMs: cfg.patrolIntervalMs })) {
    if (!Number.isFinite(v) || v < 0) throw new Error(`bad number for ${k}: ${v}`);
  }
  return cfg;
}

export function loadConfigFile(path) {
  return path ? JSON.parse(readFileSync(path, "utf8")) : {};
}
