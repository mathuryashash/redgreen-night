// Real backend: GitHub through the gh CLI, git in per-persona clones under swarm/work/<name>/.
// Every command passes assertSafeCommand first. Nothing here uses a shell.
import { execFile } from "node:child_process";
import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { REPO, BOT_PREFIX, ActionError, assertSafeCommand, authorOf, branchPrefix } from "./guard.mjs";
import { redact } from "./env.mjs";

const BASE = "master";

export function createGithubBackend({ workDir, personas, remoteUrl = `https://github.com/${REPO}.git`, exec = defaultExec, repo = REPO, maxFiles = 3, maxLines = 150 }) {
  const cmdLog = (list, tool, args) => list.push(redact(`${tool} ${args.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a.length > 80 ? a.slice(0, 77) + "..." : a) : a)).join(" ")}`));

  async function run(cmds, tool, args, opts = {}) {
    assertSafeCommand(tool, args);
    cmdLog(cmds, tool, args);
    return exec(tool, args, opts);
  }
  const gh = (cmds, args, opts) => run(cmds, "gh", args, opts);
  const git = (cmds, cwd, persona, args, opts = {}) => run(cmds, "git", args, { cwd, env: gitEnv(persona), ...opts });
  const gitEnv = (name) => {
    if (!name) return {};
    const au = authorOf(name, personas[name].email);
    return { GIT_AUTHOR_NAME: au.name, GIT_AUTHOR_EMAIL: au.email, GIT_COMMITTER_NAME: au.name, GIT_COMMITTER_EMAIL: au.email, GIT_TERMINAL_PROMPT: "0" };
  };

  async function prepare(cmds, name) {
    const dir = join(workDir, name.toLowerCase());
    if (!existsSync(join(dir, ".git"))) {
      mkdirSync(dirname(dir), { recursive: true });
      await git(cmds, workDir, null, ["clone", "--quiet", remoteUrl, dir]);
      const au = authorOf(name, personas[name].email);
      await git(cmds, dir, name, ["config", "user.name", au.name]);
      await git(cmds, dir, name, ["config", "user.email", au.email]);
      await git(cmds, dir, name, ["config", "push.default", "nothing"]);
    }
    await git(cmds, dir, name, ["fetch", "--quiet", "origin"]);
    await git(cmds, dir, name, ["checkout", "--quiet", "-B", BASE, `origin/${BASE}`]);
    await git(cmds, dir, name, ["reset", "--quiet", "--hard", `origin/${BASE}`]);
    await git(cmds, dir, name, ["clean", "-fdq"]);
    return dir;
  }
  function writeFiles(dir, files) {
    for (const f of files) {
      const p = join(dir, f.path);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, f.content);
    }
  }
  async function commit(cmds, dir, name, files, message) {
    await git(cmds, dir, name, ["add", "--", ...files.map((f) => f.path)]);
    const au = authorOf(name, personas[name].email);
    await git(cmds, dir, name, ["commit", "--quiet", "-m", message, `--author=${au.string}`]);
    return (await git(cmds, dir, name, ["rev-parse", "HEAD"])).stdout.trim();
  }
  const ghJson = async (args) => JSON.parse((await gh([], args)).stdout || "null");
  const mapPR = (p) => ({
    number: p.number, title: p.title, head: p.headRefName, state: p.state ?? "OPEN", url: p.url, body: p.body ?? "",
    labels: (p.labels ?? []).map((l) => l.name), updatedAt: p.updatedAt, author: p.author?.login ?? null, mergeable: p.mergeable ?? null,
    comments: (p.comments ?? []).map((c) => ({ author: c.author?.login ?? null, body: c.body, createdAt: c.createdAt }))
  });

  return {
    kind: "github",
    async listOpenPRs() {
      const list = await ghJson(["pr", "list", "-R", repo, "--state", "open", "--limit", "50", "--json", "number,title,headRefName,labels,updatedAt,url,author,mergeable,comments"]);
      return list.map(mapPR);
    },
    async getPR(n) {
      try {
        return mapPR(await ghJson(["pr", "view", String(n), "-R", repo, "--json", "number,title,headRefName,state,labels,updatedAt,url,body,author,mergeable,comments"]));
      } catch (e) { if (/Could not resolve|not found|404/i.test(String(e.message))) return null; throw e; }
    },
    async getDiff(n) { return (await gh([], ["pr", "diff", String(n), "-R", repo])).stdout; },
    async recentCommits(count = 15) {
      const list = await ghJson(["api", `repos/${repo}/commits?sha=${BASE}&per_page=${count}`]);
      return list.map(mapCommit);
    },
    async getCommit(sha) {
      try { return mapCommit(await ghJson(["api", `repos/${repo}/commits/${sha}`])); } catch { return null; }
    },
    async readFile(path) {
      try {
        const r = await gh([], ["api", "-H", "Accept: application/vnd.github.raw", `repos/${repo}/contents/${path}?ref=${BASE}`]);
        return r.stdout;
      } catch (e) { if (/404|Not Found/i.test(String(e.message))) return null; throw e; }
    },
    async comment(pr, body) {
      const commands = [];
      const r = await gh(commands, ["pr", "comment", String(pr), "-R", repo, "--body", body]);
      return { url: r.stdout.trim().split("\n").pop(), commands };
    },
    async commentCommit(sha, body) {
      const commands = [];
      const r = await gh(commands, ["api", `repos/${repo}/commits/${sha}/comments`, "-f", `body=${body}`, "--jq", ".html_url"]);
      return { url: r.stdout.trim(), commands };
    },
    async openPR({ persona, branch, files, message, title, body }) {
      const commands = [];
      if (!branch.startsWith(branchPrefix(persona)) || branch.startsWith(BOT_PREFIX)) throw new ActionError(`bad branch ${branch}`);
      try {
        const dir = await prepare(commands, persona);
        await git(commands, dir, persona, ["checkout", "--quiet", "-b", branch]);
        writeFiles(dir, files);
        const sha = await commit(commands, dir, persona, files, message);
        await git(commands, dir, persona, ["push", "--quiet", "-u", "origin", branch]);
        const r = await gh(commands, ["pr", "create", "-R", repo, "--base", BASE, "--head", branch, "--title", title, "--body", body]);
        const url = r.stdout.trim().split("\n").pop();
        return { url, number: Number(/\/pull\/(\d+)/.exec(url)?.[1]), sha, branch, commands };
      } catch (e) { e.commands = commands; throw e; }
    },
    async mergePR(n) {
      const commands = [];
      try {
        await gh(commands, ["pr", "merge", String(n), "-R", repo, "--squash", "--delete-branch"]);
        const v = await ghJson(["pr", "view", String(n), "-R", repo, "--json", "mergeCommit,url"]);
        return { url: v.url, sha: v.mergeCommit?.oid ?? null, commands };
      } catch (e) { e.commands = commands; throw e; }
    },
    async pushMaster({ persona, files, message }) {
      const commands = [];
      try {
        const dir = await prepare(commands, persona);
        writeFiles(dir, files);
        const sha = await commit(commands, dir, persona, files, message);
        try { await git(commands, dir, persona, ["push", "--quiet", "origin", `HEAD:${BASE}`]); }
        catch {
          // Someone (the bot) pushed in between. Rebase our one commit on top and try once more, never force.
          await git(commands, dir, persona, ["pull", "--quiet", "--rebase", "origin", BASE]);
          await git(commands, dir, persona, ["push", "--quiet", "origin", `HEAD:${BASE}`]);
        }
        const head = (await git(commands, dir, persona, ["rev-parse", "HEAD"])).stdout.trim();
        return { sha: head || sha, url: `https://github.com/${repo}/commit/${head || sha}`, commands };
      } catch (e) { e.commands = commands; throw e; }
    },
    async revertCommit({ persona, sha }) {
      const commands = [];
      try {
        const dir = await prepare(commands, persona);
        const parents = (await git(commands, dir, persona, ["rev-list", "--parents", "-n", "1", sha])).stdout.trim().split(/\s+/).length - 1;
        const subject = (await git(commands, dir, persona, ["log", "-1", "--format=%s", sha])).stdout.trim();
        try { await git(commands, dir, persona, ["revert", "-n", ...(parents > 1 ? ["-m", "1"] : []), sha]); }
        catch (e) { await git(commands, dir, persona, ["revert", "--abort"]).catch(() => {}); await git(commands, dir, persona, ["reset", "--quiet", "--hard", "HEAD"]).catch(() => {}); throw new ActionError(`revert conflicts: ${String(e.message).slice(0, 120)}`); }
        // Never touch redgreen_ attack tests: put them back exactly as they are on master.
        const staged = (await git(commands, dir, persona, ["diff", "--cached", "--name-only"])).stdout.split("\n").filter(Boolean);
        const keep = staged.filter((f) => /(^|\/)redgreen_[^/]*$/.test(f));
        for (const f of keep) await git(commands, dir, persona, ["checkout", "HEAD", "--", f]);
        const num = (await git(commands, dir, persona, ["diff", "--cached", "--numstat"])).stdout.split("\n").filter(Boolean).map((l) => l.split("\t"));
        const lines = num.reduce((s, x) => s + (Number(x[0]) || 0) + (Number(x[1]) || 0), 0);
        if (num.length === 0 || num.length > maxFiles || lines > maxLines) {
          await git(commands, dir, persona, ["reset", "--quiet", "--hard", "HEAD"]);
          throw new ActionError(`revert of ${sha.slice(0, 7)} rejected: ${num.length} files, ${lines} lines after keeping redgreen_ tests (limits ${maxFiles} files, ${maxLines} lines)`);
        }
        const au = authorOf(persona, personas[persona].email);
        await git(commands, dir, persona, ["commit", "--quiet", "-m", `Revert "${subject}"\n\nThis reverts commit ${sha}. (${persona}, simulated teammate; test-file attack specs left in place)`, `--author=${au.string}`]);
        await git(commands, dir, persona, ["push", "--quiet", "origin", `HEAD:${BASE}`]);
        const head = (await git(commands, dir, persona, ["rev-parse", "HEAD"])).stdout.trim();
        return { sha: head, url: `https://github.com/${repo}/commit/${head}`, files: num.map((x) => x[2]), commands };
      } catch (e) { e.commands = commands; throw e; }
    }
  };
}

export const isBotFixSubject = (s) => /^RedGreen Night:/i.test(s) || /\bredgreen\//i.test(s);
function mapCommit(c) {
  const msg = c.commit?.message ?? "";
  const subject = msg.split("\n")[0];
  return { sha: c.sha, subject, author: c.commit?.author?.name ?? "", date: c.commit?.author?.date ?? c.commit?.committer?.date ?? null, isBotFix: isBotFixSubject(subject) && !/^Revert /.test(subject), url: c.html_url };
}

export function defaultExec(tool, args, { cwd, env, input, timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(tool, args, { cwd, env: { ...process.env, ...(env ?? {}) }, timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024, windowsHide: true, encoding: "utf8" }, (err, stdout, stderr) => {
      if (err) return reject(Object.assign(new Error(redact(`${tool} ${args[0]} failed: ${(stderr || err.message).toString().trim().slice(0, 400)}`)), { stdout, stderr }));
      resolve({ stdout, stderr });
    });
    if (input !== undefined) child.stdin.end(input);
  });
}
