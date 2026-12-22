// In-memory fake GitHub plus a fake RedGreen bot, for --dry runs. Same backend interface as lib/github.mjs.
import { BOT_PREFIX, ActionError, branchPrefix, authorOf } from "./guard.mjs";
import { isBotFixSubject } from "./github.mjs";
import { createHash } from "node:crypto";

const adminJs = () => {
  const lines = ["'use strict';", "const express = require('express');", "const router = express.Router();", ""];
  for (let i = 0; i < 12; i++) {
    lines.push(`router.get('/admin/report${i}', (req, res) => {`, `  const id = req.query.id;`, `  res.json({ ok: true, report: ${i}, id });`, `});`, "");
  }
  lines.push("module.exports = router;", "");
  return lines.join("\n");
};

export const FAKE_SONAR = [
  { rule: "javascript:S4502", file: "routes/admin.js", line: 14 }, { rule: "javascript:S4502", file: "routes/admin.js", line: 24 },
  { rule: "javascript:S4502", file: "routes/admin.js", line: 34 }, { rule: "jssecurity:S7044", file: "lib/payments/verifone.js", line: 43 },
  { rule: "jssecurity:S6776", file: "app.js", line: 441 }
];

export function createFakeGithub({ clock, personas }) {
  const files = new Map([
    ["routes/admin.js", adminJs()],
    ["app.js", "'use strict';\nconst express = require('express');\nconst app = express();\nmodule.exports = app;\n"],
    ["lib/payments/verifone.js", "'use strict';\nmodule.exports = function pay(a) {\n  return { paid: a };\n};\n"],
    ["README.md", "# expressCart (fake)\n\nA shop.\n\n## Install\n\nnpm install\n"]
  ]);
  const commits = [];
  const prs = new Map();
  const calls = [];
  let nextPr = 200, shaN = 0xa00000;
  const sha = () => createHash("sha1").update(String(shaN++)).digest("hex");
  const url = (p) => `https://fake.invalid/${p}`;
  const pushCommit = ({ subject, author, changes }) => {
    for (const c of changes) { if (c.after === null) files.delete(c.path); else files.set(c.path, c.after); }
    const c = { sha: sha(), subject, author, date: clock.nowIso(), changes, isBotFix: isBotFixSubject(subject) && !/^Revert /.test(subject), url: url(`commit/${shaN}`) };
    commits.unshift(c);
    return c;
  };
  commits.unshift({ sha: sha(), subject: "Initial import (fake)", author: "Yashash Mathur", date: clock.nowIso(), changes: [], isBotFix: false });
  const view = (p) => ({ number: p.number, title: p.title, head: p.head, state: p.state, url: p.url, body: p.body, labels: [...p.labels], updatedAt: p.updatedAt, author: "mathuryashash", mergeable: p.mergeable, comments: p.comments.map((c) => ({ ...c })) });
  const log = (c) => calls.push(c);

  const api = {
    kind: "fake", files, commits, prs, calls,
    async listOpenPRs() { return [...prs.values()].filter((p) => p.state === "OPEN").map(view); },
    async getPR(n) { const p = prs.get(n); return p ? view(p) : null; },
    async getDiff(n) {
      const p = prs.get(n); if (!p) throw new Error("no such PR");
      return p.changes.map((c) => `diff --git a/${c.path} b/${c.path}\n--- a/${c.path}\n+++ b/${c.path}\n` + `@@ -1,${(c.before ?? "").split("\n").length} +1,${c.after.split("\n").length} @@\n` + c.after.split("\n").slice(0, 40).map((l) => "+" + l).join("\n")).join("\n");
    },
    async recentCommits(n = 15) { return commits.slice(0, n).map(({ changes, ...c }) => c); },
    async getCommit(s) { const c = commits.find((x) => x.sha.startsWith(s)); if (!c) return null; const { changes, ...r } = c; return r; },
    async readFile(path) { return files.has(path) ? files.get(path) : null; },
    async comment(n, body) {
      const p = prs.get(n); if (!p) throw new Error("no such PR");
      p.comments.push({ author: "mathuryashash", body, createdAt: clock.nowIso() }); p.updatedAt = clock.nowIso();
      log({ op: "comment", n }); return { url: url(`pull/${n}#c${p.comments.length}`), commands: [`gh pr comment ${n} -R mathuryashash/expressCart --body <${body.length} chars>`] };
    },
    async commentCommit(s, body) { log({ op: "comment_commit", sha: s }); (api.commitComments ??= []).push({ sha: s, body, at: clock.nowIso() }); return { url: url(`commit/${s}#c`), commands: [`gh api repos/mathuryashash/expressCart/commits/${s}/comments`] }; },
    async openPR({ persona, branch, files: fs, message, title, body }) {
      if (!branch.startsWith(branchPrefix(persona)) || branch.startsWith(BOT_PREFIX)) throw new ActionError("bad branch");
      const changes = fs.map((f) => ({ path: f.path, before: files.get(f.path) ?? null, after: f.content }));
      const number = nextPr++;
      prs.set(number, { number, title, head: branch, state: "OPEN", url: url(`pull/${number}`), body, labels: [], comments: [], updatedAt: clock.nowIso(), changes, message, mergeable: "MERGEABLE", persona });
      log({ op: "open_pr", number, branch });
      return { url: url(`pull/${number}`), number, sha: sha(), branch, commands: [`git checkout -b ${branch}`, `git commit --author="${authorOf(persona, personas[persona].email).string}"`, `git push -u origin ${branch}`, `gh pr create -R mathuryashash/expressCart --head ${branch}`] };
    },
    async mergePR(n) {
      const p = prs.get(n); if (!p || p.state !== "OPEN") throw new ActionError("PR not open");
      // conflict if base changed on any of its files since the PR was made
      for (const c of p.changes) if ((files.get(c.path) ?? null) !== c.before) { p.mergeable = "CONFLICTING"; throw new ActionError(`PR #${n} conflicts with master on ${c.path}`); }
      const c = pushCommit({ subject: `${p.title.replace(/^\[sim:[^\]]+\] /, "")} (#${n})`, author: authorOf(p.persona, personas[p.persona].email).name, changes: p.changes.map((x) => ({ path: x.path, before: x.before, after: x.after })) });
      p.state = "MERGED"; log({ op: "merge", n });
      return { url: p.url, sha: c.sha, commands: [`gh pr merge ${n} -R mathuryashash/expressCart --squash --delete-branch`] };
    },
    async pushMaster({ persona, files: fs, message }) {
      const c = pushCommit({ subject: message, author: authorOf(persona, personas[persona].email).name, changes: fs.map((f) => ({ path: f.path, before: files.get(f.path) ?? null, after: f.content })) });
      for (const p of prs.values()) if (p.state === "OPEN") for (const ch of p.changes) if (fs.some((f) => f.path === ch.path)) p.mergeable = "CONFLICTING";
      log({ op: "push_master", sha: c.sha });
      return { sha: c.sha, url: url(`commit/${c.sha}`), commands: [`git commit --author="${authorOf(persona, personas[persona].email).string}"`, "git push origin HEAD:master"] };
    },
    async revertCommit({ persona, sha: s }) {
      const orig = commits.find((x) => x.sha.startsWith(s)); if (!orig) throw new ActionError("commit not found");
      const changes = orig.changes.filter((c) => !/(^|\/)redgreen_/.test(c.path)).map((c) => ({ path: c.path, before: files.get(c.path) ?? null, after: c.before }));
      if (!changes.length) throw new ActionError("nothing to revert after keeping redgreen_ tests");
      const c = pushCommit({ subject: `Revert "${orig.subject}"`, author: authorOf(persona, personas[persona].email).name, changes });
      log({ op: "revert", sha: c.sha, of: orig.sha });
      return { sha: c.sha, url: url(`commit/${c.sha}`), files: changes.map((x) => x.path), commands: [`git revert -n ${orig.sha}`, "git push origin HEAD:master"] };
    },
    // ---- the fake bot's own writes (not a persona)
    bot: {
      openPR(file, n) {
        const old = files.get(file);
        const after = old.replace(/\n/, `\n// redgreen fix ${n}\n`);
        const number = nextPr++;
        const test = `test/specs/redgreen_${n}.js`;
        prs.set(number, { number, title: `RedGreen Night: fake finding ${n} in ${file}`, head: `${BOT_PREFIX}${n}`, state: "OPEN", url: url(`pull/${number}`), body: "bot", labels: [], comments: [], updatedAt: clock.nowIso(), mergeable: "MERGEABLE", persona: null,
          changes: [{ path: file, before: old, after }, { path: test, before: null, after: "// attack test\n" }] });
        return number;
      },
      merge(number) {
        const p = prs.get(number);
        const c = pushCommit({ subject: `${p.title} (#${number})`, author: "Yashash Mathur", changes: p.changes.map((x) => ({ path: x.path, before: files.get(x.path) ?? null, after: x.after })) });
        p.state = "MERGED"; return c;
      }
    }
  };
  return api;
}

/** Hold state from comments: true if the last of /hold or /unhold lines is /hold. */
export function holdState(comments) {
  let held = false;
  for (const c of comments) for (const l of String(c.body).split("\n")) { if (/^\s*\/hold\b/.test(l)) held = true; else if (/^\s*\/unhold\b/.test(l)) held = false; }
  return held;
}

export function globToRe(g) {
  const re = g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*");
  return new RegExp("^" + re + "$");
}

/**
 * Fake RedGreen: every 12 virtual minutes takes the next finding, respects team signals the way the
 * real guards should, merges 9 minutes later. Writes SYNTHETIC events (marked) into rgLog.
 */
export async function runFakeBot({ fake, clock, rgLog, durationMin, stop }) {
  const pid = 4242;
  const emit = (type, extra) => rgLog.write({ type, pid, synthetic: true, ...extra });
  emit("run_started", { mode: "synthetic dry-run bot" });
  let n = 0;
  const seenReverts = new Set();
  let idx = 0;
  while (clock.elapsedMin() < durationMin - 12 && !stop.stopped) {
    await clock.sleep(12 * 60000);
    if (stop.stopped) break;
    const f = FAKE_SONAR[idx++ % FAKE_SONAR.length];
    const findingId = `F${idx}`;
    emit("finding_started", { findingId, ruleKey: f.rule, file: f.file });
    const freeze = (await fake.readFile(".redgreen/freeze.txt")) ?? "";
    const globs = freeze.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    if (globs.some((g) => globToRe(g).test(f.file))) { emit("team_check", { code: "FROZEN_PATH", findingId, file: f.file, note: "path is frozen in .redgreen/freeze.txt, skipped" }); emit("finding_done", { findingId, outcome: "skipped", codes: ["FROZEN_PATH"] }); continue; }
    const humanPR = [...fake.prs.values()].find((p) => p.state === "OPEN" && !p.head.startsWith(BOT_PREFIX) && p.changes.some((c) => c.path === f.file));
    if (humanPR) emit("team_check", { code: "HUMAN_PR_OVERLAP", findingId, file: f.file, prNumber: humanPR.number, note: "open human PR touches the same file" });
    n++;
    const number = fake.bot.openPR(f.file, n);
    emit("pr_opened", { findingId, prNumber: number, url: `https://fake.invalid/pull/${number}` });
    await clock.sleep(9 * 60000);
    let waited = 0;
    while (holdState(fake.prs.get(number).comments) && waited < 40 && !stop.stopped) {
      if (waited === 0) emit("team_check", { code: "TEAM_HOLD", findingId, prNumber: number, note: "/hold comment found, waiting" });
      await clock.sleep(2 * 60000); waited += 2;
    }
    try {
      const prObj = fake.prs.get(number);
      const stale = prObj.changes.some((c) => (fake.files.get(c.path) ?? null) !== c.before);
      if (stale) { emit("team_check", { code: "BASE_CONFLICT", findingId, prNumber: number, note: "base moved under the PR; refused" }); emit("finding_done", { findingId, outcome: "refused", codes: ["BASE_CONFLICT"] }); continue; }
      fake.bot.merge(number);
      emit("finding_done", { findingId, outcome: "merged", prNumber: number });
    } catch (e) { emit("finding_done", { findingId, outcome: "error", reason: String(e.message) }); }
    for (const c of fake.commits) if (/^Revert "RedGreen Night/.test(c.subject) && !seenReverts.has(c.sha)) { seenReverts.add(c.sha); emit("team_check", { code: "finding_reopened", note: `a human reverted a bot fix (${c.sha.slice(0, 7)}); the finding is open again` }); emit("finding_started", { findingId: `${findingId}-again`, ruleKey: "reopened", file: "routes/admin.js" }); }
  }
  emit("run_finished", { counts: { prs: n } });
}
