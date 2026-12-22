// Dry-run adapter. Everything local is real (a throwaway git repo, real worktrees, real `node --test`
// runs for the attack test, the old suite and the gate). Everything that would leave this machine is
// replaced by a note in effects.jsonl: no push, no pull request, no merge, no model call, no network.
// The "red writer", the "fixer" and SonarQube are scripted from tests/fixtures/scenarios. That is plumbing
// for tests and demos. It says nothing about how well real models fix real code.

import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { changedFilesSince, commitAll, ensureWorktree, git, revParse } from "../git.mjs";
import { runTests } from "../testrun.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXTURES = join(HERE, "..", "..", "tests", "fixtures");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shortId = (id) => createHash("sha1").update(id).digest("hex").slice(0, 8);

export function createDryAdapter(config, { log }) {
  const { runDir } = config;
  const target = join(runDir, "target");
  const effectsFile = join(runDir, "effects.jsonl");
  const delay = config.dry?.stepDelayMs ?? 0;
  const scenarios = new Map();

  const scenarioOf = (id) => {
    const s = scenarios.get(id);
    if (!s) throw new Error(`unknown scenario ${id}`);
    return s;
  };
  const readEffects = () => (existsSync(effectsFile) ? readFileSync(effectsFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  // An effect is recorded once per key. A second attempt after a crash finds the key and does nothing.
  const effectOnce = (key, data) => {
    const prior = readEffects().find((e) => e.key === key);
    if (prior) return { duplicate: true, effect: prior };
    const effect = { ts: new Date().toISOString(), key, ...data };
    appendFileSync(effectsFile, `${JSON.stringify(effect)}\n`);
    return { duplicate: false, effect };
  };

  function ensureTarget() {
    if (existsSync(join(target, ".git"))) return;
    mkdirSync(runDir, { recursive: true });
    cpSync(join(FIXTURES, "demo-target"), target, { recursive: true });
    git(target, ["init", "-q", "-b", "main"]);
    git(target, ["add", "-A"]);
    git(target, ["commit", "-q", "-m", "demo target"]);
  }

  return {
    kind: "dry-run",
    effectsFile,
    readEffects,

    async listFindings() {
      ensureTarget();
      const dir = join(FIXTURES, "scenarios");
      const out = [];
      for (const name of readdirSync(dir).sort()) {
        const p = join(dir, name, "scenario.json");
        if (!existsSync(p)) continue;
        const s = JSON.parse(readFileSync(p, "utf8"));
        s.dir = join(dir, name);
        scenarios.set(s.finding.id, s);
        out.push(s.finding);
      }
      if (!config.findingRules?.length) return out;
      // Same filter and order as the live adapter. Only the returned list is filtered: `scenarios` keeps every one.
      return config.findingRules.flatMap((rule) => out.filter((f) => f.ruleKey === rule));
    },

    async baselineOldSuite() {
      ensureTarget();
      return runTests({ ...config.commands.oldSuite, cwd: target, timeoutMs: config.limits.testTimeoutMs });
    },

    async prepare(f) {
      ensureTarget();
      await this.listFindingsIfNeeded();
      const dir = join(runDir, "wt", shortId(f.id));
      const branch = `${config.branchPrefix}${shortId(f.id)}`;
      ensureWorktree({ repo: target, dir, branch, base: config.baseBranch });
      return { worktree: dir, branch, baseSha: revParse(target, config.baseBranch) };
    },

    async listFindingsIfNeeded() {
      if (scenarios.size === 0) await this.listFindings();
    },

    async runAttack(wt, testPath) {
      const args = config.commands.attack.args.map((a) => a.replace("{file}", testPath));
      return runTests({ command: config.commands.attack.command, args, cwd: wt, timeoutMs: config.limits.testTimeoutMs });
    },

    async runOldSuite(wt) {
      return runTests({ ...config.commands.oldSuite, cwd: wt, timeoutMs: config.limits.testTimeoutMs });
    },

    async writeRed(f, wt) {
      await this.listFindingsIfNeeded();
      const s = scenarioOf(f.id);
      await sleep(delay);
      const testPath = `tests/redgreen/${shortId(f.id)}.test.mjs`;
      mkdirSync(join(wt, "tests", "redgreen"), { recursive: true });
      cpSync(join(s.dir, "red.test.mjs"), join(wt, testPath));
      const c = commitAll(wt, `redgreen: attack test for ${f.ruleKey} in ${f.file}`);
      return { testPath, redSha: c.sha, modelRequests: s.modelRequests?.red ?? 1 };
    },

    async writeFix(f, wt) {
      await this.listFindingsIfNeeded();
      const s = scenarioOf(f.id);
      await sleep(delay);
      const fixDir = join(s.dir, "fix");
      for (const name of existsSync(fixDir) ? readdirSync(fixDir) : []) {
        const rel = name.replace("_", "/"); // lib_files.mjs -> lib/files.mjs
        mkdirSync(dirname(join(wt, rel)), { recursive: true });
        cpSync(join(fixDir, name), join(wt, rel));
      }
      const c = commitAll(wt, `redgreen: fix ${f.ruleKey} in ${f.file}`);
      return { fixSha: c.sha, modelRequests: s.modelRequests?.fix ?? 1 };
    },

    changedFiles: (wt, baseSha) => changedFilesSince(wt, baseSha),

    async pushAndOpenPr(f, { branch, headSha }) {
      // The effect is written first and the pause comes after it, so a kill in the pause leaves the effect
      // on disk with no ledger entry. The rerun must find it and not create a second one.
      const num = 100 + (Number.parseInt(shortId(f.id).slice(0, 4), 16) % 800);
      const r = effectOnce(`pr:${f.id}`, { action: "would push branch and open PR", dryRun: true, branch, headSha, pullNumber: num });
      await sleep(delay);
      return { pullNumber: r.effect.pullNumber, headSha, url: `dry-run://pull/${r.effect.pullNumber}`, duplicate: r.duplicate };
    },

    async snapshot(f, { headSha, pullNumber, attempt }) {
      await this.listFindingsIfNeeded();
      const kind = scenarioOf(f.id).sonar;
      await sleep(Math.min(delay, 100));
      if (kind === "missing" || attempt < 2) return { headSha, pullRequest: null, projectStatus: null };
      const stale = kind === "stale";
      const sha = stale ? "0".repeat(40) : headSha;
      const bad = kind === "error";
      return {
        headSha,
        pullRequest: { key: String(pullNumber), commit: { sha }, status: { qualityGateStatus: bad ? "ERROR" : "OK" } },
        projectStatus: { projectStatus: { status: bad ? "ERROR" : "OK", conditions: bad ? [{ metricKey: "new_security_hotspots_reviewed", status: "ERROR" }] : [] } }
      };
    },

    // ---------------------------------------------------------------- team guards, faked from fixtures
    // Nothing leaves the machine. The "open pull requests" come from tests/fixtures/team/open-prs.json, the freeze
    // file is read from the demo target's own git history, and holds and a moved base come from scenario.json
    // ("team": { "hold": "label" | "comment", "behind": "update" | "conflict" }).
    async listHumanPrs() {
      const p = join(FIXTURES, "team", "open-prs.json");
      return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : [];
    },
    async readFreezeFile(path) {
      ensureTarget();
      const r = git(target, ["show", `${config.baseBranch}:${path}`], { allowFail: true });
      return r.status === 0 ? r.out : "";
    },
    async prSignals(f) {
      await this.listFindingsIfNeeded();
      const hold = scenarioOf(f.id).team?.hold;
      if (hold === "label") return { labels: [config.team?.holdLabel ?? "redgreen:hold"], comments: [] };
      if (hold === "comment") return { labels: [], comments: [{ body: "**Dana (simulated teammate):** /hold I want Marcus to look at this before it lands.", createdAt: "2026-01-01T00:00:00Z", author: "dana-sim" }] };
      return { labels: [], comments: [] };
    },
    async commentOnce(key, { pullNumber, body }) {
      const r = effectOnce(key, { action: "would comment on PR", dryRun: true, pullNumber, body });
      await sleep(delay); // a kill here leaves the effect on disk with no checkpoint: the rerun must find it
      return { duplicate: r.duplicate };
    },
    async prBehind(f, { headSha }) {
      await this.listFindingsIfNeeded();
      const mode = scenarioOf(f.id).team?.behind;
      const prior = readEffects().find((e) => e.key === `update-branch:${f.id}`);
      if (!mode) return { behind: false, behindBy: 0, headSha };
      if (prior) return { behind: mode === "conflict", behindBy: mode === "conflict" ? 1 : 0, headSha: prior.ok ? prior.newHeadSha : headSha };
      return { behind: true, behindBy: 2, headSha };
    },
    async branchUpdateStarted(f) {
      return readEffects().some((e) => e.key === `update-branch:${f.id}`);
    },
    async updateBranch(f, { pullNumber, expectedHeadSha }) {
      await this.listFindingsIfNeeded();
      const conflict = scenarioOf(f.id).team?.behind === "conflict";
      const newHeadSha = createHash("sha256").update(`${expectedHeadSha}:updated-from-base`).digest("hex").slice(0, 40);
      const r = effectOnce(`update-branch:${f.id}`, { action: conflict ? "would call update-branch (merge conflict)" : "would call update-branch", dryRun: true, pullNumber, expectedHeadSha, ok: !conflict, newHeadSha: conflict ? null : newHeadSha });
      await sleep(delay);
      if (r.effect.ok) return { ok: true, duplicate: r.duplicate, headSha: r.effect.newHeadSha };
      return { ok: false, conflict: true, duplicate: r.duplicate, detail: "dry run: the base branch changes the same lines, update-branch answered with a merge conflict", headSha: expectedHeadSha };
    },

    async merge(f, { pullNumber }) {
      const r = effectOnce(`merge:${f.id}`, { action: "would squash-merge", dryRun: true, pullNumber });
      return { merged: false, dryRun: true, duplicate: r.duplicate };
    }
  };
}

