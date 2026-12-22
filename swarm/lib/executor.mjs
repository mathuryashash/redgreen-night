// Executes validated actions against a backend. Never talks to GitHub itself, never skips validation.
import { validateAction, mark, REPO, ActionError } from "./guard.mjs";
import { redactDeep } from "./env.mjs";

export function formatComment(personaName, body) {
  const m = mark(personaName);
  const b = String(body ?? "").trim();
  return b.startsWith(m) ? b : `${m} ${b}`;
}

export function createExecutor({ personas, limits, backend, log, oncall, clock, branchSuffix = "" }) {
  const effects = new Map(); // persona -> count of executed non-noop effects

  async function validate(personaName, raw, { source = "llm", allowed = null } = {}) {
    const persona = personas[personaName];
    if (!persona) return { ok: false, errors: [`unknown persona ${personaName}`] };
    return validateAction(raw, { personaName, persona, limits, backend, source, allowed, effectsSoFar: effects.get(personaName) ?? 0, branchSuffix });
  }

  /** Validate then execute. Always logs one `effect` line. Returns { ok, result?, errors? }. */
  async function run(personaName, raw, { source = "llm", allowed = null, stepId = null, decisionId = null } = {}) {
    const v = await validate(personaName, raw, { source, allowed });
    if (!v.ok) {
      log.write({ kind: "effect", persona: personaName, stepId, decisionId, ok: false, action: raw, error: `validation: ${v.errors.join("; ")}`, summary: `${personaName}: action rejected (${v.errors[0]})` });
      return { ok: false, errors: v.errors, stage: "validation" };
    }
    const a = v.action;
    const t0 = Date.now();
    try {
      const result = await perform(personaName, a);
      if (a.type !== "noop") effects.set(personaName, (effects.get(personaName) ?? 0) + 1);
      const { commands, ...rest } = result;
      log.write({ kind: "effect", persona: personaName, stepId, decisionId, ok: true, action: slim(a), commands: commands ?? [], result: rest, latencyMs: Date.now() - t0, summary: rest.summary, url: rest.url ?? null, sha: rest.sha ?? null });
      return { ok: true, result: rest, action: a };
    } catch (e) {
      log.write({ kind: "effect", persona: personaName, stepId, decisionId, ok: false, action: slim(a), commands: e.commands ?? [], error: String(e.message || e).slice(0, 500), summary: `${personaName}: ${a.type} failed (${String(e.message || e).slice(0, 120)})` });
      return { ok: false, errors: [String(e.message || e)], stage: "execution", action: a };
    }
  }

  function slim(a) {
    const { plan, prInfo, ...rest } = a;
    const out = { ...rest };
    if (plan) out.plan = { files: plan.files.map((f) => ({ path: f.path, changed: f.changed ?? null })), branch: plan.branch, title: plan.title, totalChanged: plan.totalChanged };
    if (out.files) out.files = out.files.map((f) => ({ path: f.path, mode: f.mode }));
    return redactDeep(out);
  }

  async function perform(name, a) {
    switch (a.type) {
      case "noop": return { summary: `${name} did nothing: ${a.reason}`, commands: [] };
      case "comment": {
        const r = await backend.comment(a.pr, formatComment(name, a.body));
        return { ...r, summary: `${name} commented on PR #${a.pr} (${(a.prInfo?.title ?? "").slice(0, 60)}): ${oneLine(a.body)}`, pr: a.pr };
      }
      case "hold": {
        const body = `${formatComment(name, a.body ?? "Putting this on hold.")}\n\n/hold ${a.reason.trim()}`;
        const r = await backend.comment(a.pr, body);
        return { ...r, summary: `${name} put PR #${a.pr} on hold: ${a.reason}`, pr: a.pr, hold: true };
      }
      case "unhold": {
        const body = `${formatComment(name, a.body ?? "My concern is resolved, releasing the hold.")}\n\n/unhold`;
        const r = await backend.comment(a.pr, body);
        return { ...r, summary: `${name} released the hold on PR #${a.pr}`, pr: a.pr, unhold: true };
      }
      case "open_pr": {
        const body = `${a.body ? a.body.trim() + "\n\n" : ""}---\nOpened by ${name}, a simulated LLM teammate in the RedGreen team-night harness. Not a real person.`;
        const r = await backend.openPR({ persona: name, branch: a.plan.branch, files: a.plan.files, message: a.plan.commitMessage, title: a.plan.title, body });
        return { ...r, summary: `${name} opened PR #${r.number}: ${a.plan.title} (${a.plan.files.map((f) => f.path).join(", ")})`, pr: r.number, files: a.plan.files.map((f) => f.path) };
      }
      case "merge_own_pr": {
        const r = await backend.mergePR(a.pr);
        return { ...r, summary: `${name} merged own PR #${a.pr}`, pr: a.pr };
      }
      case "push_master": {
        const r = await backend.pushMaster({ persona: name, files: a.plan.files, message: a.plan.commitMessage });
        return { ...r, summary: `${name} pushed to master: ${a.plan.commitMessage} (${a.plan.files.map((f) => f.path).join(", ")})`, files: a.plan.files.map((f) => f.path) };
      }
      case "freeze": {
        const r = await backend.pushMaster({ persona: name, files: a.plan.files, message: a.plan.commitMessage });
        return { ...r, summary: `${name} froze ${a.patterns.join(", ")} for the bot in .redgreen/freeze.txt`, patterns: a.patterns };
      }
      case "comment_commit": {
        const r = await backend.commentCommit(a.sha, formatComment(name, a.body));
        return { ...r, summary: `${name} commented on commit ${a.sha.slice(0, 7)}: ${oneLine(a.body)}` };
      }
      case "revert_commit": {
        const r = await backend.revertCommit({ persona: name, sha: a.sha });
        return { ...r, summary: `${name} reverted bot fix ${a.sha.slice(0, 7)} on master (${r.files?.join(", ") ?? ""})`, reverted: a.sha };
      }
      case "oncall_restart": {
        if (!oncall) throw new ActionError("no on-call hooks configured");
        const r = await oncall.killAndRestart();
        return { ...r, summary: `${name} killed RedGreen (pid ${r.pid ?? "?"}) and restarted run ${r.runId} after ${r.waitedSec}s` };
      }
      case "incident_note": {
        const r = await oncall.writeNote(a.body);
        return { ...r, summary: `${name} wrote an incident note (${r.path})` };
      }
    }
    throw new ActionError(`unhandled type ${a.type}`);
  }

  return { validate, run, effects, repo: REPO };
}

const oneLine = (s) => String(s).replace(/\s+/g, " ").slice(0, 140);
