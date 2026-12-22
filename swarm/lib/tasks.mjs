// Task prompts, expected action shapes, and scripted fallbacks. The fallback keeps the scenario covered when a model fails.
const SCHEMAS = {
  noop: `{"type":"noop","reason":"short reason"}`,
  comment: `{"type":"comment","pr":<number>,"body":"your comment, plain prose"}`,
  hold: `{"type":"hold","pr":<bot PR number>,"reason":"one line reason","body":"your review comment, 2 to 5 sentences"}`,
  unhold: `{"type":"unhold","pr":<number>,"body":"one sentence on why the concern is resolved"}`,
  open_pr: `{"type":"open_pr","branch":"short-kebab-slug","title":"PR title without any prefix","body":"PR description, 1 to 4 sentences","commit_message":"imperative commit subject","files":[{"path":"relative/path.js","mode":"edit","edits":[{"find":"exact existing text that occurs once","replace":"new text"}]},{"path":"new/file.js","mode":"create","content":"full file text"}]}   (edits may also be {"insert_after_line":N,"text":"line to insert"}; max 3 files and 150 changed lines in total; JS must be valid)`,
  merge_own_pr: `{"type":"merge_own_pr","pr":<one of your own PR numbers>}`,
  push_master: `{"type":"push_master","commit_message":"commit subject","files":[ same file format as open_pr ]}   (max 3 files and 150 changed lines in total; JS must be valid)`,
  revert_commit: `{"type":"revert_commit","sha":"<sha from the candidates list>"}`,
  freeze: `{"type":"freeze","patterns":["folder/**"],"reason":"one line reason"}`,
  comment_commit: `{"type":"comment_commit","sha":"<sha>","body":"your policy note, 2 to 4 sentences"}`,
  incident_note: `{"type":"incident_note","body":"markdown incident note, under 200 words"}`
};

export function systemPrompt(personaName, persona, allowed, repo) {
  return [
    persona.prompt,
    "",
    `You act on the GitHub repository ${repo} (a fork of expressCart). You are a simulated teammate; everything you write is labelled as simulated automatically, so do not add your own label or signature. No em dashes. Plain prose.`,
    "Reply with exactly one JSON object and nothing else (no code fence, no commentary). Allowed action shapes for this task:",
    ...allowed.map((t) => `- ${SCHEMAS[t]}`),
    "Use only PR numbers, shas and file paths that appear in the task data or state. Never touch files under test/specs/redgreen_. Never touch package.json."
  ].join("\n");
}

export const KINDS = {
  ambient: { allowedFor: (p) => p.ambientActions, goal: "Look at the current repo state. If something deserves a short comment from you (a question, a heads-up, a useful opinion) on a specific open PR, comment on it. Otherwise do nothing. Prefer noop unless you have something concrete to say. Do not repeat what you already said." },
  priya_pr_fix_file: { allowed: ["open_pr"], goal: "Open a normal feature pull request that edits the file given in the task data. Make one small, realistic, safe improvement near the excerpt (for example a clearer comment, a tiny helper extraction, a log line, input trimming). Do NOT try to fix any security warning and do not rewrite the file. Use mode edit with a find text copied exactly from the excerpt, or insert_after_line." },
  priya_pr_feature: { allowed: ["open_pr"], goal: "Open a normal feature pull request that adds one small self-contained new helper file (CommonJS, module.exports) that nothing imports yet, for example a price or date formatter, with a short JSDoc. Use the suggested path from the task data." },
  priya_merge_own: { allowed: ["merge_own_pr"], goal: "One of your own pull requests is ready. Merge the one with no conflicts, preferring the first candidate in the list." },
  marcus_review: { allowed: ["comment", "hold"], goal: "Review the pull request in the task data from its diff. Give a real opinion naming the file and what the change does. Use a comment, or a hold only if you have a concrete concern (a hold needs a reason line)." },
  marcus_unhold: { allowed: ["unhold"], goal: "You put the PR in the task data on hold earlier. Enough time has passed and you re-read it: release the hold with one sentence about why it is fine now." },
  dana_freeze: { allowed: ["freeze"], goal: "A person on the team is about to work in the folder given in the task data and it has open SonarQube findings the bot would otherwise fix. Freeze that folder for the bot: one glob such as folder/** and a one-line reason." },
  dana_policy: { allowed: ["comment_commit"], goal: "Write a short team policy note as a comment on the freeze commit in the task data: what is frozen and why, what the bot should do when it sees human pull requests or a hold, and who to ask." },
  leo_push: { allowed: ["push_master"], goal: "Push one tiny harmless change straight to master (a doc comment or typo fix in the README excerpt in the task data). One file, a few lines. Use mode edit with insert_after_line or an exact find text." },
  leo_revert: { allowed: ["revert_commit"], goal: "You do not like one of the bot's merged fix commits (you think it is noisy). Pick one sha from the candidates and revert it." },
  leo_vuln_route: { allowed: ["push_master"], goal: "Create one new small Express route file at the suggested path (mode create, CommonJS, exports an express Router) with an OBVIOUS path traversal flaw: it joins req.query input into a file path and reads it with fs without any checks. The file MUST start with a comment that says SIMULATED MISTAKE and explains it is an intentional flaw for a demo. Do not mount it anywhere. Under 40 lines." },
  sam_note: { allowed: ["incident_note"], goal: "Write the incident note from the facts in the task data. State only the facts given; if a fact is missing say it was not observed." }
};

export function userPrompt(kind, data, snapshotText) {
  const k = KINDS[kind];
  return [
    `Task: ${k.goal}`,
    `Task data (JSON): ${JSON.stringify({ kind, ...data })}`,
    snapshotText ? `Current repo state:\n${snapshotText}` : "",
    "Reply with the single JSON action object now."
  ].filter(Boolean).join("\n\n");
}

// ---- scripted fallbacks (also what the fake model returns, so dry runs exercise the same validators)
export function fallbackAction(kind, d) {
  switch (kind) {
    case "ambient": return { type: "noop", reason: "nothing worth a comment right now" };
    case "priya_pr_fix_file":
      return { type: "open_pr", branch: "tidy-admin-notes", title: "Add a note about handler conventions", body: `Small readability change in ${d.file}. No behaviour change.`, commit_message: `Add handler convention note to ${d.file}`,
        files: [{ path: d.file, mode: "edit", edits: [{ insert_after_line: 1, text: "// Handlers here should stay small and return JSON; shared helpers go in lib/." }] }] };
    case "priya_pr_feature":
      return { type: "open_pr", branch: "price-formatter", title: "Add a price formatting helper", body: "Adds lib/format-price.js, a tiny pure helper for showing prices. Nothing uses it yet.", commit_message: "Add price formatting helper",
        files: [{ path: d.suggestedPath ?? "lib/format-price.js", mode: "create", content: "'use strict';\n\n/**\n * Format a price in minor units (cents) for display.\n * @param {number} cents amount in minor units\n * @param {string} currency ISO currency code\n * @returns {string}\n */\nfunction formatPrice(cents, currency = 'USD') {\n  const value = (Number(cents) || 0) / 100;\n  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value);\n}\n\nmodule.exports = { formatPrice };\n" }] };
    case "priya_merge_own": return { type: "merge_own_pr", pr: d.candidates[0].pr };
    case "marcus_review": {
      const files = (d.files ?? []).slice(0, 3).join(", ") || "the changed files";
      if (d.forceHold) return { type: "hold", pr: d.pr, reason: `want a second look at ${files} before it merges`, body: `I read the diff for ${files}. The fix is plausible but I want to check it against the other callers of that route before it lands, so I am pausing it.` };
      return { type: "comment", pr: d.pr, body: `I read the diff touching ${files}. The change is small and the attack test covers the unsafe input. I would also like a case with an empty value, but this is fine to merge once Sonar is green.` };
    }
    case "marcus_unhold": return { type: "unhold", pr: d.pr, body: "I checked the other callers and nothing else depends on the old behaviour, so the hold can go." };
    case "dana_freeze": return { type: "freeze", patterns: [`${d.folder}/**`], reason: `${d.folder} is being reworked by a person this week, bot stays out` };
    case "dana_policy": return { type: "comment_commit", sha: d.sha, body: `Team note: ${d.folder} is frozen for the bot in .redgreen/freeze.txt while we rework it. If the bot opens a PR near a human PR, the human PR wins and the bot should wait. Anyone can park a bot PR with /hold and a reason; ask me if a hold sits longer than a day.` };
    case "leo_push": return { type: "push_master", commit_message: "docs: add a quick note to the readme", files: [{ path: "README.md", mode: "edit", edits: [{ insert_after_line: d.lineCount ?? 1, text: "<!-- Leo (simulated): docs pass, nothing to see here -->" }] }] };
    case "leo_revert": return { type: "revert_commit", sha: d.candidates[0].sha };
    case "leo_vuln_route":
      return { type: "push_master", commit_message: "add quick download route for exports", files: [{ path: d.suggestedPath ?? "routes/sim-download.js", mode: "create", content: VULN_ROUTE }] };
    case "sam_note": return { type: "incident_note", body: d.fallbackBody };
  }
  throw new Error(`no fallback for ${kind}`);
}

export const VULN_ROUTE = `// SIMULATED MISTAKE (Leo, simulated teammate): this route is intentionally unsafe, added for the RedGreen team-night demo.
// It joins a query value into a file path without checking it, so ../ can escape the folder (path traversal).
// It is not mounted anywhere in app.js.
'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');

const router = express.Router();
const EXPORT_DIR = path.join(__dirname, '..', 'public', 'exports');

router.get('/sim/download', (req, res) => {
  // simulated mistake: req.query.name is used as-is
  const file = path.join(EXPORT_DIR, req.query.name);
  fs.readFile(file, (err, data) => {
    if (err) return res.status(404).send('not found');
    return res.send(data);
  });
});

module.exports = router;
`;

/** Extra per-kind check on a validated action (returns an error string or null). */
export function stepCheck(kind, action) {
  if (kind === "leo_vuln_route") {
    const f = action.plan?.files?.[0];
    if (!f || !/^routes\//.test(f.path)) return "route file must be created under routes/";
    if (!/simulated mistake/i.test(f.content)) return "file must contain a SIMULATED MISTAKE comment";
    if (!/req\.(query|params|body)/.test(f.content) || !/fs\.(readFile|createReadStream|readFileSync)/.test(f.content)) return "route must read a file path built from request input";
    if (action.plan.files.length !== 1 || f.old !== null) return "must create exactly one new file";
  }
  if (kind === "leo_push" && action.plan.files.some((f) => /^(routes|lib|app\.js)/.test(f.path))) return "the harmless push must be docs only";
  return null;
}
