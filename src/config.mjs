// Configuration: defaults, then an optional JSON file, then command line flags. Dry run is the default.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const DEFAULTS = {
  runId: null, // set at start-up when not given
  runsDir: "runs",
  dryRun: true,
  targetRepoPath: null, // live mode only: the fork that Hermes imported into SonarQube Cloud
  baseBranch: "main",
  branchPrefix: "redgreen/",
  projectKey: "mathuryashash_redgreen-night",
  sonarBase: "https://sonarcloud.io",
  limits: {
    maxFindings: 10,
    maxModelRequests: 200,
    wallClockMs: 8 * 3600 * 1000,
    testTimeoutMs: 120_000
  },
  policy: {}, // overrides for forbiddenGlobs and maxChangedFiles, see gate.mjs
  pollIntervalMs: 15_000,
  sonarTimeoutMs: 20 * 60_000,
  heartbeatMs: 60_000,
  stepRetries: 2,
  tirion: { exe: "C:/Users/yashash mathur/AppData/Local/Programs/tirion/tirion.exe", model: null, timeoutSec: 900, maxModelRequests: 40 },
  commands: {
    attack: { command: "node", args: ["--test", "{file}"] },
    oldSuite: { command: "node", args: ["--test", "tests/*.test.mjs"] }
  },
  dry: { stepDelayMs: 0 }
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
    const needsValue = !["dry-run", "live", "i-understand-this-pushes"].includes(k);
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
  if (flags["dry-run"]) cfg.dryRun = true;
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
    ...(flags["heartbeat-ms"] ? { heartbeatMs: num(flags["heartbeat-ms"]) } : {})
  });
  if (!cfg.runId) cfg.runId = `run-${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}`;
  cfg.runDir = resolve(cfg.runsDir, cfg.runId);
  if (!cfg.dryRun && !cfg.targetRepoPath) throw new Error("live mode needs --target <path to the target repo>");
  for (const [k, v] of Object.entries({ ...cfg.limits, pollIntervalMs: cfg.pollIntervalMs, sonarTimeoutMs: cfg.sonarTimeoutMs })) {
    if (!Number.isFinite(v) || v < 0) throw new Error(`bad number for ${k}: ${v}`);
  }
  return cfg;
}

export function loadConfigFile(path) {
  return path ? JSON.parse(readFileSync(path, "utf8")) : {};
}
