// Strict allowlist and validation for every action a simulated teammate may take.
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname } from "node:path";
import { spawnSync } from "node:child_process";
import { hasSecret } from "./env.mjs";

export const REPO = "mathuryashash/expressCart";
export const BOT_PREFIX = "redgreen/";
export const ACTION_TYPES = ["noop", "comment", "hold", "unhold", "open_pr", "merge_own_pr", "push_master", "revert_commit", "freeze", "comment_commit", "oncall_restart", "incident_note"];
// Types that only the scripted scenario may issue (never an LLM decision directly).
export const SCRIPT_ONLY = new Set(["oncall_restart"]);
export const FREEZE_PATH = ".redgreen/freeze.txt";
const FORBIDDEN_PATH_PREFIXES = [".git/", ".github/", "node_modules/", "test/specs/redgreen_", ".redgreen/"];
const FORBIDDEN_FILES = new Set(["package.json", "package-lock.json", "sonar-project.properties", ".env", "Dockerfile"]);

export class ActionError extends Error {}

export const mark = (name) => `**${name} (simulated teammate):**`;
export const titlePrefix = (name) => `[sim:${name}]`;
export const branchPrefix = (name) => `team/${name.toLowerCase()}/`;
export const authorOf = (name, email) => ({ name: `${name} (simulated)`, email, string: `${name} (simulated) <${email}>` });

export function validatePath(p) {
  if (typeof p !== "string" || !p) return "path must be a non-empty string";
  if (p.includes("\\") || p.startsWith("/") || /^[A-Za-z]:/.test(p)) return `path must be relative with forward slashes: ${p}`;
  if (p.split("/").some((s) => s === ".." || s === "." || s === "")) return `path has a bad segment: ${p}`;
  if (p.length > 160) return "path too long";
  if (FORBIDDEN_FILES.has(p)) return `path is on the deny list: ${p}`;
  for (const pre of FORBIDDEN_PATH_PREFIXES) if (p.startsWith(pre) || p === pre.replace(/\/$/, "")) return `path is on the deny list: ${p}`;
  if (/(^|\/)redgreen_[^/]*$/.test(p)) return `never touch redgreen_ files: ${p}`;
  return null;
}

export function validateBranch(persona, branch) {
  const pre = branchPrefix(persona);
  if (typeof branch !== "string" || !branch.startsWith(pre)) return `branch must start with ${pre}`;
  if (branch.startsWith(BOT_PREFIX)) return "never use redgreen/ branches";
  if (!/^[a-z0-9][a-z0-9._\/-]{2,80}$/.test(branch) || branch.includes("..") || branch.endsWith("/") || branch.endsWith(".lock")) return `bad branch name: ${branch}`;
  return null;
}

export function slug(s) {
  return String(s || "change").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "change";
}

/** Changed lines between two texts: lines not in the common prefix or suffix, old plus new. */
export function changedLines(oldText, newText) {
  const a = oldText === null || oldText === undefined ? [] : oldText.split("\n");
  const b = newText.split("\n");
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  return (ea - s) + (eb - s);
}

export function applyEdits(old, edits) {
  let text = old;
  if (!Array.isArray(edits) || edits.length === 0) throw new ActionError("edit needs a non-empty edits list");
  for (const e of edits) {
    if (e && typeof e.insert_after_line === "number") {
      const lines = text.split("\n");
      const n = e.insert_after_line;
      if (!Number.isInteger(n) || n < 0 || n > lines.length) throw new ActionError(`insert_after_line out of range: ${n}`);
      if (typeof e.text !== "string") throw new ActionError("insert_after_line needs text");
      lines.splice(n, 0, e.text);
      text = lines.join("\n");
      continue;
    }
    if (!e || typeof e.find !== "string" || typeof e.replace !== "string" || e.find === "") throw new ActionError("each edit needs string find and replace");
    const first = text.indexOf(e.find);
    if (first === -1) throw new ActionError(`edit find text not found: ${JSON.stringify(e.find.slice(0, 60))}`);
    if (text.indexOf(e.find, first + 1) !== -1) throw new ActionError(`edit find text is not unique: ${JSON.stringify(e.find.slice(0, 60))}`);
    text = text.slice(0, first) + e.replace + text.slice(first + e.find.length);
  }
  return text;
}

export function nodeCheck(path, content) {
  const ext = extname(path);
  if (ext === ".json") { try { JSON.parse(content); return null; } catch (e) { return `invalid JSON in ${path}: ${e.message}`; } }
  if (![".js", ".cjs", ".mjs"].includes(ext)) return null;
  const dir = mkdtempSync(join(tmpdir(), "swarm-check-"));
  try {
    const f = join(dir, "check" + ext);
    writeFileSync(f, content);
    const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8", timeout: 15000 });
    if (r.status !== 0) return `node --check failed for ${path}: ${(r.stderr || "").split("\n").find((l) => /Error/.test(l)) || "syntax error"}`;
    return null;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Real-backend command guard. Throws on any git or gh argument vector that could break the rules. */
export function assertSafeCommand(tool, args) {
  const joined = args.join(" ");
  if (tool === "git") {
    if (args.includes("push")) {
      if (args.some((a) => /^(-f|--force.*|--mirror|--delete|-d|--prune)$/.test(a) || a.startsWith("+"))) throw new ActionError(`blocked: force or destructive push: ${joined}`);
      const refspecs = args.slice(args.indexOf("push") + 1).filter((a) => !a.startsWith("-"));
      for (const r of refspecs.slice(1)) {
        const dst = r.includes(":") ? r.split(":")[1] : r;
        if (dst.includes(BOT_PREFIX)) throw new ActionError(`blocked: push to redgreen/ branch: ${joined}`);
        if (dst !== "master" && !/^team\/[a-z]+\//.test(dst) && !/^HEAD:refs\/heads\/(master|team\/)/.test(r)) throw new ActionError(`blocked: push target not allowed: ${r}`);
      }
    }
    if (args.includes("reset") && !args.includes("--hard")) { /* soft reset allowed */ }
  }
  if (tool === "gh") {
    const head = args.slice(0, 2).join(" ");
    if (/^(pr (close|delete|reopen|edit)|repo |release |issue |secret |workflow |auth |label )/.test(head)) throw new ActionError(`blocked: gh command not on the allowlist: ${head}`);
    const r = args.indexOf("-R"); const rr = r >= 0 ? args[r + 1] : args.find((a) => a.startsWith("--repo="))?.slice(7);
    if (rr && rr !== REPO) throw new ActionError(`blocked: wrong repo ${rr}`);
    if (args[0] === "api") {
      const endpoint = args.find((a, i) => i > 0 && /^repos\//.test(a));
      if (!endpoint || !endpoint.startsWith(`repos/${REPO}/`)) throw new ActionError("blocked: gh api endpoint must be under repos/" + REPO);
      for (let i = 1; i < args.length; i++) if ((args[i] === "-X" || args[i] === "--method") && /^(DELETE|PUT|PATCH)$/i.test(args[i + 1] ?? "")) throw new ActionError("blocked: gh api DELETE/PUT/PATCH");
    }
  }
}

/**
 * Validate and normalize an action. ctx = { personaName, persona (config), limits, source: "llm"|"script"|"fallback",
 *   allowed (task-specific type list or null), backend, effectsSoFar }
 * Returns { ok, errors, action } where action is normalized and carries `plan` for file-changing types.
 */
export async function validateAction(raw, ctx) {
  const errors = [];
  const fail = (m) => { errors.push(m); };
  const { personaName, persona, limits, backend } = ctx;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, errors: ["action must be a JSON object"] };
  const a = { ...raw };
  if (a.repo !== undefined && a.repo !== REPO) fail(`repo must be ${REPO}`);
  if (!ACTION_TYPES.includes(a.type)) return { ok: false, errors: [`unknown action type ${JSON.stringify(a.type)}`] };
  if (!persona.allowedActions.includes(a.type)) fail(`${personaName} may not do ${a.type}`);
  if (ctx.allowed && !ctx.allowed.includes(a.type)) fail(`${a.type} is not allowed for this task`);
  if (SCRIPT_ONLY.has(a.type) && ctx.source !== "script") fail(`${a.type} is script-only`);
  const eff = ctx.effectsSoFar ?? 0;
  const cap = limits.maxEffectsPerPersona?.[personaName];
  if (a.type !== "noop" && cap !== undefined && eff >= cap) fail(`effect cap reached for ${personaName} (${cap})`);
  if (errors.length) return { ok: false, errors };

  const text = (field, max = limits.maxCommentChars) => {
    if (typeof a[field] !== "string" || !a[field].trim()) { fail(`${field} must be a non-empty string`); return ""; }
    if (a[field].length > max) fail(`${field} too long (${a[field].length} > ${max})`);
    if (hasSecret(a[field])) fail(`${field} looks like it contains a secret`);
    return a[field];
  };
  const prNumber = async (needBot, needOwn, allowClosed = false) => {
    if (!Number.isInteger(a.pr) || a.pr <= 0) { fail("pr must be a positive integer"); return null; }
    const pr = await backend.getPR(a.pr);
    if (!pr) { fail(`PR #${a.pr} does not exist`); return null; }
    if (pr.state !== "OPEN" && !allowClosed) { fail(`PR #${a.pr} is not open (${pr.state})`); return null; }
    if (needBot && !pr.head.startsWith(BOT_PREFIX)) fail(`PR #${a.pr} is not a bot PR`);
    if (needOwn && !pr.head.startsWith(branchPrefix(personaName))) fail(`PR #${a.pr} is not ${personaName}'s own PR`);
    return pr;
  };

  switch (a.type) {
    case "noop": a.reason = String(a.reason ?? "nothing to do").slice(0, 300); break;
    case "comment": { text("body"); const pr = await prNumber(false, false); if (pr) a.prInfo = { head: pr.head, title: pr.title }; break; }
    case "hold": {
      text("reason", 300);
      if (a.body !== undefined) text("body");
      await prNumber(true, false);
      if (/\n/.test(a.reason)) fail("reason must be one line");
      break;
    }
    case "unhold": { if (a.body !== undefined) text("body"); await prNumber(true, false, true); break; }
    case "merge_own_pr": { await prNumber(false, true); break; }
    case "comment_commit": {
      text("body");
      if (typeof a.sha !== "string" || !/^[0-9a-f]{7,40}$/.test(a.sha)) fail("sha must be 7 to 40 hex chars");
      break;
    }
    case "incident_note": text("body", 4000); break;
    case "oncall_restart": break;
    case "revert_commit": {
      if (typeof a.sha !== "string" || !/^[0-9a-f]{7,40}$/.test(a.sha)) { fail("sha must be 7 to 40 hex chars"); break; }
      const c = await backend.getCommit(a.sha);
      if (!c) { fail("commit not found on master"); break; }
      if (/^Revert /.test(c.subject)) fail("refusing to revert a revert");
      if (!(c.isBotFix)) fail("only merged RedGreen bot fix commits may be reverted");
      break;
    }
    case "freeze": {
      if (!Array.isArray(a.patterns) || a.patterns.length === 0 || a.patterns.length > 3) { fail("patterns must be 1 to 3 globs"); break; }
      for (const p of a.patterns) {
        if (typeof p !== "string" || !/^[A-Za-z0-9_.\-\/*]+$/.test(p) || p.includes("..") || p.startsWith("/")) fail(`bad freeze pattern ${JSON.stringify(p)}`);
        if (p === "**" || p === "*" || p === "**/*") fail("freeze pattern too broad");
      }
      if (a.reason !== undefined) text("reason", 300);
      if (!errors.length) {
        const old = (await backend.readFile(FREEZE_PATH)) ?? "";
        const add = (a.reason ? `# ${String(a.reason).replace(/\s+/g, " ").slice(0, 160)} (${personaName}, simulated)\n` : "") + a.patterns.join("\n") + "\n";
        const next = (old && !old.endsWith("\n") ? old + "\n" : old) + add;
        a.plan = { files: [{ path: FREEZE_PATH, old: old || null, content: next }], commitMessage: `Freeze ${a.patterns.join(", ")} for the bot (${personaName}, simulated)` };
      }
      break;
    }
    case "open_pr":
    case "push_master": {
      text("commit_message", 200);
      if (a.type === "open_pr") { text("title", 120); if (a.body !== undefined) text("body", 3000); }
      if (!Array.isArray(a.files) || a.files.length === 0) { fail("files must be a non-empty list"); break; }
      if (a.files.length > limits.maxFiles) { fail(`at most ${limits.maxFiles} files per action`); break; }
      const seen = new Set(); const files = []; let total = 0;
      for (const f of a.files) {
        const pe = validatePath(f?.path);
        if (pe) { fail(pe); continue; }
        if (seen.has(f.path)) { fail(`duplicate file ${f.path}`); continue; }
        seen.add(f.path);
        const old = await backend.readFile(f.path);
        let content;
        try {
          if (f.mode === "create") {
            if (old !== null) { fail(`create target already exists: ${f.path}`); continue; }
            if (typeof f.content !== "string") { fail(`create needs content for ${f.path}`); continue; }
            content = f.content;
          } else if (f.mode === "edit") {
            if (old === null) { fail(`edit target does not exist: ${f.path}`); continue; }
            content = applyEdits(old, f.edits);
          } else { fail(`file mode must be create or edit (${f.path})`); continue; }
        } catch (e) { fail(e.message); continue; }
        if (hasSecret(content)) { fail(`content of ${f.path} looks like it contains a secret`); continue; }
        const chk = nodeCheck(f.path, content);
        if (chk) { fail(chk); continue; }
        const n = changedLines(old, content);
        if (n === 0) { fail(`no change in ${f.path}`); continue; }
        total += n;
        files.push({ path: f.path, old, content, changed: n });
      }
      if (total > limits.maxChangedLines) fail(`${total} changed lines exceeds the limit of ${limits.maxChangedLines}`);
      if (!errors.length) a.plan = { files, totalChanged: total, commitMessage: a.commit_message.trim() };
      if (a.type === "open_pr" && !errors.length) {
        const branch = branchPrefix(personaName) + slug(a.branch || a.title).replace(/^team-[a-z]+-/, "") + (ctx.branchSuffix ? `-${ctx.branchSuffix}` : "");
        const be = validateBranch(personaName, branch);
        if (be) fail(be); else a.plan.branch = branch;
        const t = a.title.trim().replace(/^\[sim:[^\]]*\]\s*/i, "");
        a.plan.title = `${titlePrefix(personaName)} ${t}`;
      }
      if (a.type === "push_master" && personaName !== "Leo" && personaName !== "Dana") fail("only Leo pushes to master directly");
      break;
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, errors: [], action: a };
}
