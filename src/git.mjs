// Idempotent git helpers. Every function is safe to run twice, because a killed step is run again.
// All calls use an argument array and an absolute git path (see safe-exec.mjs), never a shell.

import { existsSync, lstatSync, rmdirSync } from "node:fs";
import { NOT_FOUND, assertNotOption, resolveInside, safeSpawnSync } from "./safe-exec.mjs";

export function git(cwd, args, { allowFail = false } = {}) {
  let r;
  try {
    r = safeSpawnSync("git", ["-c", "core.autocrlf=false", "-c", "user.name=redgreen-night", "-c", "user.email=redgreen-night@users.noreply.github.com", ...args], { cwd, encoding: "utf8", windowsHide: true });
  } catch (e) {
    if (e?.code !== NOT_FOUND) throw e; // rejected arguments or paths are never swallowed, only a missing git
    r = { status: null, stdout: "", stderr: e.message };
  }
  if (r.status !== 0 && !allowFail) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${(r.stderr || r.stdout || "").trim()}`);
  return { status: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

export const revParse = (cwd, ref) => git(cwd, ["rev-parse", assertNotOption(ref, "ref")]).out;
export const branchExists = (cwd, branch) => git(cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${assertNotOption(branch, "branch")}`], { allowFail: true }).status === 0;

// Deterministic worktree and branch per finding. Reuse when present, create when missing.
export function ensureWorktree({ repo, dir, branch, base }) {
  const target = resolveInside(dir, { label: "worktree dir" });
  assertNotOption(branch, "branch");
  if (existsSync(target) && existsSync(`${target}/.git`)) return { created: false, dir };
  if (branchExists(repo, branch)) {
    git(repo, ["worktree", "prune"]);
    git(repo, ["worktree", "add", "--", target, branch]);
  } else {
    git(repo, ["worktree", "add", "-b", branch, "--", target, assertNotOption(base, "base ref")]);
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
  const out = git(cwd, ["diff", "--name-only", "--no-renames", assertNotOption(baseRef, "base ref"), "HEAD", "--"]).out;
  return out ? out.split("\n").map((s) => s.trim()).filter(Boolean) : [];
}

// A worktree may hold a node_modules junction that points at the main checkout (the expressCart test wrapper
// creates one). Removing the worktree through that link would delete the real packages, so unlink it first.
// rmdirSync on a junction or symlink removes the link only. A real directory is left alone.
export function unlinkModulesLink(dir) {
  const link = `${resolveInside(dir, { label: "worktree dir" })}/node_modules`;
  try {
    if (lstatSync(link).isSymbolicLink()) { rmdirSync(link); return true; }
  } catch { /* no node_modules, or not removable: nothing to unlink */ }
  return false;
}

export function removeWorktree(repo, dir) {
  const target = resolveInside(dir, { label: "worktree dir" });
  unlinkModulesLink(target);
  git(repo, ["worktree", "remove", "--force", "--", target], { allowFail: true });
}
