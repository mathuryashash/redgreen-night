// Live adapter: real SonarQube Cloud reads, real Tirion sessions, real git push, real gh pull requests.
// STAGE 1 STATUS: written and unit tested with a fake command runner only. NOT VERIFIED against a real
// fork, a real SonarQube project or a real merge. The CLI refuses to start it without --live and
// --i-understand-this-pushes, and Hermes enables it after the fork is imported.
//
// Every method is safe to run twice, because a step that was in flight at a kill is run again.

import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { NOT_FOUND, safeSpawnSync } from "../safe-exec.mjs";
import { changedFilesSince, commitAll, ensureWorktree, git, removeWorktree, revParse } from "../git.mjs";
import { createSonarClient } from "../sonar.mjs";
import { runTests } from "../testrun.mjs";
import { buildTirionArgs, fixPrompt, readTirionResult, redPrompt, resultFilePath, runTirion } from "../tirion.mjs";

export const attackTestPath = (config, id) => {
  const t = { dir: "tests/redgreen", prefix: "", suffix: ".test.mjs", ...(config.attackTest ?? {}) };
  return `${t.dir}/${t.prefix}${shortId(id)}${t.suffix}`;
};

const shortId = (id) => createHash("sha1").update(id).digest("hex").slice(0, 8);

// The worktree folder and branch of one finding. prepare() creates them and merge() removes them.
const findingNames = (config, id) => ({
  dir: join(config.runDir, "wt", shortId(id)),
  branch: `${config.branchPrefix}${shortId(id)}`
});

// command is a safe-exec tool id ("gh").
export function defaultExec(command, args, { cwd } = {}) {
  let r;
  try {
    r = safeSpawnSync(command, args, { cwd, encoding: "utf8", windowsHide: true });
  } catch (e) {
    if (e?.code !== NOT_FOUND) throw e;
    r = { status: null, stdout: "", stderr: e.message };
  }
  return { status: r.status, stdout: (r.stdout ?? "").trim(), stderr: (r.stderr ?? "").trim() };
}

export function createLiveAdapter(config, { log, exec = defaultExec, tirion = runTirion, sonar, removeWt = removeWorktree, gitFn = git } = {}) {
  const repo = config.targetRepoPath;
  const client = sonar ?? createSonarClient({ projectKey: config.projectKey, base: config.sonarBase, token: process.env.SONAR_TOKEN });
  const gh = (args, cwd = repo) => {
    const r = exec("gh", args, { cwd });
    if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(" ")} failed: ${r.stderr || r.stdout}`);
    return r.stdout;
  };

  // Deletes the branch on GitHub. gh fills {owner}/{repo} from the repository in cwd. It never throws: the merge
  // already happened, so a failure here is only a warning. Returns true when the branch is gone.
  function deleteRemoteBranch(findingId, branch) {
    let detail;
    try {
      const r = exec("gh", ["api", "-X", "DELETE", `repos/{owner}/{repo}/git/refs/heads/${branch}`], { cwd: repo });
      if (r.status === 0) return true;
      const output = `${r.stderr ?? ""}\n${r.stdout ?? ""}`.trim();
      if (/\b(404|422)\b|Reference does not exist/.test(output)) return true; // already deleted
      detail = output || `gh api exited with ${r.status}`;
    } catch (e) {
      detail = String(e?.message ?? e);
    }
    log.emit("merge_cleanup_warning", { findingId, step: "delete_remote_branch", detail });
    return false;
  }

  async function tirionStep({ role, f, wt, prompt, attemptKey }) {
    const resultRunId = `${role}-${shortId(`${config.runId}:${f.id}`)}`;
    const resultFile = resultFilePath(resultRunId);
    rmSync(resultFile, { force: true }); // a result left by an earlier run must not be read as this one
    // Same session id every time, so a rerun after a kill resumes the same Tirion session when one exists.
    const sessionId = `rg-${role}-${shortId(f.id)}`;
    const args = buildTirionArgs({ prompt, cwd: wt, sessionId, resultFile, timeoutSec: config.tirion.timeoutSec, maxModelRequests: config.tirion.maxModelRequests, model: config.tirion.model ?? undefined, permissionMode: config.tirion.permissionMode ?? "fail-on-ask" });
    const r = await tirion({ args, cwd: wt, timeoutMs: (config.tirion.timeoutSec + 60) * 1000 });
    const result = readTirionResult(resultRunId);
    // A non-zero exit is NOT a verdict. A real run exited 1 ("incomplete, recovery_exhausted") after writing a good
    // test. The gate judges the files, so only record what Tirion said.
    log.emit("tirion_run", { findingId: f.id, role, exitCode: r.code, outcome: result?.outcome ?? null, modelSteps: result?.modelRequests ?? null, attemptKey });
    return { exitCode: r.code, modelRequests: result?.modelRequests ?? 1 };
  }

  return {
    kind: "live",
    async listFindings() {
      git(repo, ["fetch", "origin", config.baseBranch]);
      const all = await client.fetchFindings({ branch: config.baseBranch });
      if (!config.findingRules?.length) return all;
      // Keep only the wanted rules, in the order the operator listed them (stable inside one rule).
      return config.findingRules.flatMap((rule) => all.filter((f) => f.ruleKey === rule));
    },
    async baselineOldSuite() {
      const dir = join(config.runDir, "wt", "_base");
      ensureWorktree({ repo, dir, branch: `${config.branchPrefix}_base`, base: `origin/${config.baseBranch}`, gitFn });
      return runTests({ ...config.commands.oldSuite, cwd: dir, timeoutMs: config.limits.testTimeoutMs });
    },
    // Each finding starts from the CURRENT origin/<base>, so fixes merged earlier are in its code and SonarQube does
    // not flag them as new. A worktree that already exists (resume) keeps its base: baseSha is read back from it.
    async prepare(f) {
      const { dir, branch } = findingNames(config, f.id);
      const resuming = existsSync(join(dir, ".git"));
      if (!resuming) gitFn(repo, ["fetch", "origin", config.baseBranch]);
      const fresh = revParse(repo, `origin/${config.baseBranch}`, gitFn);
      ensureWorktree({ repo, dir, branch, base: fresh, gitFn });
      const baseSha = resuming ? gitFn(dir, ["merge-base", "HEAD", `origin/${config.baseBranch}`]).out : fresh;
      return { worktree: dir, branch, baseSha };
    },
    // Before the push: if origin/<base> moved past the finding's base, rebase the finding branch onto it.
    // A conflict is aborted and reported, nothing is forced. Returns the new head and base.
    async syncBase(f, { worktree, baseSha }) {
      gitFn(repo, ["fetch", "origin", config.baseBranch]);
      const target = revParse(repo, `origin/${config.baseBranch}`, gitFn);
      const contained = gitFn(worktree, ["merge-base", "--is-ancestor", target, "HEAD"], { allowFail: true }).status === 0;
      if (contained) return { moved: target !== baseSha, rebased: false, conflict: false, baseSha: target, headSha: revParse(worktree, "HEAD", gitFn) };
      const r = gitFn(worktree, ["rebase", target], { allowFail: true });
      if (r.status !== 0) {
        gitFn(worktree, ["rebase", "--abort"], { allowFail: true });
        return { moved: true, rebased: false, conflict: true, baseSha: target, headSha: revParse(worktree, "HEAD", gitFn), detail: r.err || r.out };
      }
      return { moved: true, rebased: true, conflict: false, baseSha: target, headSha: revParse(worktree, "HEAD", gitFn) };
    },
    // The old suite on a given base commit, for when the base moved.
    async baselineAt(sha) {
      const dir = join(config.runDir, "wt", "_base");
      ensureWorktree({ repo, dir, branch: `${config.branchPrefix}_base`, base: sha, gitFn });
      gitFn(dir, ["checkout", "--detach", sha]);
      return runTests({ ...config.commands.oldSuite, cwd: dir, timeoutMs: config.limits.testTimeoutMs });
    },
    async writeRed(f, wt) {
      const testPath = attackTestPath(config, f.id);
      let usage = { modelRequests: 0 };
      if (!existsSync(join(wt, testPath))) usage = await tirionStep({ role: "red", f, wt, prompt: redPrompt(f, testPath, config.testHint) });
      const c = commitAll(wt, `redgreen: attack test for ${f.ruleKey} in ${f.file}`);
      return { testPath, redSha: c.sha, modelRequests: usage.modelRequests };
    },
    async writeFix(f, wt) {
      const red = commitAll(wt, "redgreen: pending"); // nothing to commit normally; returns HEAD
      const usage = await tirionStep({ role: "fix", f, wt, prompt: fixPrompt(f, attackTestPath(config, f.id), config.testHint) });
      const c = commitAll(wt, `redgreen: fix ${f.ruleKey} in ${f.file}`);
      return { fixSha: c.sha, modelRequests: usage.modelRequests, from: red.sha };
    },
    async runAttack(wt, testPath) {
      const args = config.commands.attack.args.map((a) => a.replace("{file}", testPath));
      const run = () => runTests({ command: config.commands.attack.command, args, cwd: wt, timeoutMs: config.limits.testTimeoutMs });
      const first = await run();
      // "error" means no test result at all (the harness hung or crashed), not a failed assertion. Run it once more
      // and say so in the log. A failed assertion ("fail") is never retried: that is a real answer.
      if (first.status !== "error") return first;
      log.emit("attack_rerun", { testPath, why: first.why ?? first.failedTests?.[0] ?? "no result", firstStatus: first.status });
      return run();
    },
    async runOldSuite(wt) {
      return runTests({ ...config.commands.oldSuite, cwd: wt, timeoutMs: config.limits.testTimeoutMs });
    },
    changedFiles: (wt, baseSha) => changedFilesSince(wt, baseSha),

    async pushAndOpenPr(f, { branch, headSha }) {
      // --live-local: nothing leaves this PC. The branch stays in the local worktree.
      if (config.liveLocal) return { pullNumber: 0, headSha, url: null, duplicate: false, skipped: true };
      git(repo, ["push", "origin", `${branch}:${branch}`]); // pushing the same commit twice is a no-op
      // Only an OPEN pull request on this branch is ours to reuse (a resume after the PR was created). A closed or
      // merged one belongs to an earlier run: SonarQube's analysis there is for an old commit, so open a new PR.
      const existing = JSON.parse(gh(["pr", "list", "--head", branch, "--state", "open", "--json", "number,headRefOid,url"]) || "[]");
      if (existing.length) return { pullNumber: existing[0].number, headSha, url: existing[0].url, duplicate: true };
      const url = gh(["pr", "create", "--base", config.baseBranch, "--head", branch, "--title", `RedGreen Night: ${f.ruleKey} in ${f.file}`,
        "--body", `Finding: ${f.message}\n\nAttack test written first and proven failing on the base commit. Merged only after the SonarQube Cloud PR gate is OK for ${headSha}.`]);
      const number = Number(/\/pull\/(\d+)/.exec(url)?.[1]);
      if (!Number.isInteger(number)) throw new Error(`could not read PR number from: ${url}`);
      return { pullNumber: number, headSha, url, duplicate: false };
    },

    async snapshot(f, { headSha, pullNumber }) {
      if (config.liveLocal) throw new Error("--live-local never asks SonarQube Cloud");
      return client.snapshot({ pullNumber, headSha });
    },

    async merge(f, { pullNumber, headSha }) {
      if (config.liveLocal) throw new Error("--live-local never merges");
      const info = JSON.parse(gh(["pr", "view", String(pullNumber), "--json", "state,headRefOid"]));
      const alreadyMerged = info.state === "MERGED";
      // The head must still be the commit that SonarQube judged. If anyone pushed since, refuse.
      if (!alreadyMerged && headSha && info.headRefOid !== headSha) throw new Error(`PR ${pullNumber} head moved to ${info.headRefOid}, expected ${headSha}`);

      const { dir, branch } = findingNames(config, f.id);
      const order = [];
      const prune = () => {
        gitFn(repo, ["worktree", "prune"], { allowFail: true });
        order.push("worktree_prune");
      };
      // The branch is checked out in the finding's worktree, so the worktree goes first.
      removeWt(repo, dir);
      order.push("remove_worktree");
      prune();
      if (!alreadyMerged) {
        // No --delete-branch: the branches are deleted below, where a failure cannot undo or hide the merge.
        gh(["pr", "merge", String(pullNumber), "--squash", ...(headSha ? ["--match-head-commit", headSha] : [])]);
        order.push("pr_merge");
      }
      if (deleteRemoteBranch(f.id, branch)) order.push("delete_remote_branch");
      gitFn(repo, ["branch", "-D", branch], { allowFail: true });
      order.push("delete_local_branch");
      prune();
      log.emit("merge_cleanup", { findingId: f.id, order });
      return { merged: true, duplicate: alreadyMerged };
    }
  };
}
