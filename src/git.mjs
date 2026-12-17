// Idempotent git helpers. Every function is safe to run twice, because a killed step is run again.
// All calls use spawnSync with an argument array.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

export function git(cwd, args, { allowFail = false } = {}) {
  const r = spawnSync("git", ["-c", "core.autocrlf=false", "-c", "user.name=redgreen-night", "-c", "user.email=redgreen-night@users.noreply.github.com", ...args], { cwd, encoding: "utf8", windowsHide: true });
  if (r.status !== 0 && !allowFail) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${(r.stderr || r.stdout || "").trim()}`);
  return { status: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

export const revParse = (cwd, ref) => git(cwd, ["rev-parse", ref]).out;
export const branchExists = (cwd, branch) => git(cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], { allowFail: true }).status === 0;

// Deterministic worktree and branch per finding. Reuse when present, create when missing.
export function ensureWorktree({ repo, dir, branch, base }) {
  if (existsSync(dir) && existsSync(`${dir}/.git`)) return { created: false, dir };
  if (branchExists(repo, branch)) {
    git(repo, ["worktree", "prune"]);
    git(repo, ["worktree", "add", dir, branch]);
  } else {
    git(repo, ["worktree", "add", "-b", branch, dir, base]);
  }
  return { created: true, dir };
}

// Commit everything in the worktree, only if there is something to commit. Returns the head SHA either way.
export function commitAll(cwd, message) {
  git(cwd, ["add", "-A"]);
  const clean = git(cwd, ["diff", "--cached", "--quiet"], { allowFail: true }).status === 0;
  if (!clean) git(cwd, ["commit", "-q", "-m", message]);
  return { committed: !clean, sha: revParse(cwd, "HEAD") };
}

export function changedFilesSince(cwd, baseRef) {
  const out = git(cwd, ["diff", "--name-only", "--no-renames", baseRef, "HEAD"]).out;
  return out ? out.split("\n").map((s) => s.trim()).filter(Boolean) : [];
}

export function removeWorktree(repo, dir) {
  git(repo, ["worktree", "remove", "--force", dir], { allowFail: true });
}
