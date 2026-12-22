// Team guards: the pure part. No file access, no network, no clock.
// RedGreen Night works next to people, so it checks four things a person would check first:
//   1. an open pull request from a human (head branch outside branchPrefix) that touches the finding's file
//   2. a path listed in the freeze file on the fresh base branch
//   3. a hold on the bot's own pull request: label `redgreen:hold`, or a `/hold` comment with no later `/unhold`
//   4. (not here) the base moved under the pull request: handled by the orchestrator with the update-branch call

const norm = (p) => String(p ?? "").replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\/+/, "");

// Glob dialect of the freeze file, close to .gitignore:
//   *  matches inside one folder, ** matches across folders, ? matches one character
//   a pattern with no slash matches that name at any depth (`*.sql`, `secrets.mjs`)
//   a leading slash anchors the pattern at the repo root
//   a trailing slash means "everything under this folder"
export function globToRegExp(glob) {
  let g = norm(String(glob).trim());
  const anchored = String(glob).trim().startsWith("/");
  const dir = g.endsWith("/");
  if (dir) g = g.slice(0, -1);
  const body = g.includes("/") || anchored ? g : `**/${g}`;
  let re = "";
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (c === "*") {
      if (body[i + 1] === "*") {
        i += 1;
        if (body[i + 1] === "/") { i += 1; re += "(?:.*/)?"; } else re += ".*";
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}${dir ? "/.*" : "(?:/.*)?"}$`);
}

// One glob per line, `#` starts a comment, blank lines are ignored.
export function parseFreeze(text) {
  return String(text ?? "").split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*$/, "").trim()).filter(Boolean);
}

// Returns the first glob that matches the file, or null.
export function frozenBy(globs, file) {
  const f = norm(file);
  if (!f) return null;
  return globs.find((g) => globToRegExp(g).test(f)) ?? null;
}

// Open pull requests from people: any whose head branch is not ours. Returns the first that touches the file.
export function humanOverlap(prs, file, branchPrefix) {
  const f = norm(file);
  for (const pr of prs ?? []) {
    if (String(pr.headRefName ?? "").startsWith(branchPrefix)) continue;
    const files = (pr.files ?? []).map((x) => norm(typeof x === "string" ? x : x.path));
    if (files.includes(f)) return pr;
  }
  return null;
}

export const BOT_MARKER = "<!-- redgreen-night";
const COMMAND = /(?:^|\n)[ \t]*(?:\*\*[^*\n]*\*\*[ \t]*)?\/(hold|unhold)\b/gi;

// signals: { labels: [name], comments: [{ body, createdAt }] }, comments in any order.
// Held when the hold label is on the PR, or when the last /hold or /unhold command in the comments is /hold.
// Our own comments (they carry BOT_MARKER) are never read as commands.
export function holdState(signals, holdLabel) {
  const labels = (signals?.labels ?? []).map((l) => (typeof l === "string" ? l : l.name));
  if (holdLabel && labels.includes(holdLabel)) return { held: true, via: "label", detail: `label ${holdLabel} is on the pull request` };
  const comments = [...(signals?.comments ?? [])]
    .filter((c) => !String(c.body ?? "").includes(BOT_MARKER))
    .sort((a, b) => Date.parse(a.createdAt ?? 0) - Date.parse(b.createdAt ?? 0));
  let state = null;
  for (const c of comments) {
    for (const m of String(c.body ?? "").matchAll(COMMAND)) {
      state = m[1].toLowerCase() === "hold" ? { held: true, via: "comment", detail: `unresolved /hold comment${c.author ? ` by ${c.author}` : ""} at ${c.createdAt ?? "unknown time"}` } : null;
    }
  }
  return state ?? { held: false, via: null, detail: "no hold label and no unresolved /hold comment" };
}

export function holdCommentBody({ key, holdLabel, reason }) {
  return [
    `${BOT_MARKER}:${key} -->`,
    "RedGreen Night is not merging this pull request.",
    "",
    `The SonarQube Cloud quality gate is green for this commit, but a teammate asked for a hold (${reason}).`,
    `The pull request stays open and untouched. To release it, remove the label ${holdLabel} and comment "/unhold" on its own line. A person can also merge or close it at any time.`,
    "",
    "This is the only comment I will post here."
  ].join("\n");
}
