// The scheduler: scripted scenario steps (guarantee coverage) mixed with an ambient loop per persona.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createExecutor } from "./executor.mjs";
import { createDecider } from "./decide.mjs";
import { holdState } from "./fake.mjs";
import { mark, BOT_PREFIX } from "./guard.mjs";
import { noteFallback } from "./oncall.mjs";

const trunc = (s, n) => (s.length > n ? s.slice(0, n) + "\n[...truncated]" : s);
const kindOf = (p) => (p.head.startsWith(BOT_PREFIX) ? "bot" : /^\[sim:([^\]]+)\]/.exec(p.title) ? `sim:${/^\[sim:([^\]]+)\]/.exec(p.title)[1]}` : "human");
const filesFromDiff = (d) => [...new Set([...d.matchAll(/^diff --git a\/(\S+) b\//gm)].map((m) => m[1]))];

export async function runSwarm({ cfg, personas, backend, clock, log, keys, fakeModel = null, oncall, runDir, runId, durationMin, targets, stopSignal, fetchImpl, sleep, dry = false, branchSuffix, ambient = true }) {
  const scale = durationMin / cfg.scenario.durationMin;
  const stateFile = join(runDir, "state.json");
  const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : { fired: {}, holds: [], priyaPRs: [], freeze: null, reviewedNote: {} };
  const saveState = () => writeFileSync(stateFile, JSON.stringify(state, null, 2));
  const startMs = clock.now();
  const executor = createExecutor({ personas, limits: cfg.limits, backend, log, oncall, clock, branchSuffix });
  const decider = createDecider({ cfg, personas, keys, executor, log, clock, fakeModel, fetchImpl, sleep });
  const stopped = () => stopSignal?.aborted;
  const min = (m) => m * 60000 * scale;
  const stepsCfg = cfg.scenario.steps.map((s) => ({ ...s, at: startMs + min(s.atMin), deadline: startMs + min(s.deadlineMin), afterMs: s.afterMin ? min(s.afterMin) : 0 }));
  const retryMs = Math.max(20000, min(cfg.scenario.retryEveryMin));
  const stepLog = (s, status, detail = {}) => log.write({ kind: "step", persona: s.persona, stepId: s.id, status, summary: `${s.persona}: step ${s.id} ${status}${detail.note ? ` (${detail.note})` : ""}`, ...detail });

  // ---------------------------------------------------------------- snapshot for prompts
  async function snapshotText(name) {
    const [prs, commits] = await Promise.all([backend.listOpenPRs(), backend.recentCommits(10)]);
    const freeze = await backend.readFile(".redgreen/freeze.txt");
    const mine = log.lines.filter((l) => l.kind === "effect" && l.persona === name && l.ok && l.action?.type !== "noop").slice(-5).map((l) => `- ${l.summary}`);
    return [
      "Open pull requests:",
      ...(prs.length ? prs.map((p) => `#${p.number} [${kindOf(p)}] "${p.title}" head=${p.head} comments=${p.comments.length}${p.labels.length ? ` labels=${p.labels.join(",")}` : ""}${holdState(p.comments) ? " ON HOLD" : ""}${p.mergeable === "CONFLICTING" ? " CONFLICTING" : ""}`) : ["(none)"]),
      "", "Recent master commits:",
      ...commits.map((c) => `${c.sha.slice(0, 7)} ${c.subject.slice(0, 90)} (${c.author})`),
      "", `.redgreen/freeze.txt: ${freeze ? freeze.split("\n").filter((l) => l.trim() && !l.startsWith("#")).join(", ") || "(empty)" : "(absent)"}`,
      "", "Your recent actions:", ...(mine.length ? mine : ["(none yet)"])
    ].join("\n");
  }

  // ---------------------------------------------------------------- scenario step runners
  const R = {};
  R["priya.pr_fix_file"] = async (s) => {
    const file = targets.priyaFile;
    const content = await backend.readFile(file);
    if (content === null) return { retry: `${file} not readable` };
    const lines = content.split("\n");
    const center = targets.priyaLines[0] ?? 1;
    const from = Math.max(1, center - 15);
    const excerpt = lines.slice(from - 1, from + 34).join("\n");
    const r = await decider.decide("Priya", "priya_pr_fix_file", { file, openFindingLines: targets.priyaLines.slice(0, 8), excerptStartsAtLine: from, excerpt: trunc(excerpt, 3500), totalLines: lines.length }, { stepId: s.id, snapshotText: await snapshotText("Priya") });
    if (!r.ok) return { retry: r.errors?.[0] };
    state.priyaPRs.push({ pr: r.result.pr, file, step: s.id, branch: r.action.plan.branch });
    return { done: true, pr: r.result.pr, url: r.result.url };
  };
  R["priya.pr_feature"] = async (s) => {
    const suggestedPath = (await backend.readFile("lib/format-price.js")) === null ? "lib/format-price.js" : `lib/format-price-${Date.now().toString(36)}.js`;
    const r = await decider.decide("Priya", "priya_pr_feature", { suggestedPath }, { stepId: s.id, snapshotText: await snapshotText("Priya") });
    if (!r.ok) return { retry: r.errors?.[0] };
    state.priyaPRs.push({ pr: r.result.pr, file: suggestedPath, step: s.id, branch: r.action.plan.branch });
    return { done: true, pr: r.result.pr, url: r.result.url };
  };
  R["priya.merge_own"] = async (s) => {
    const cands = [];
    for (const p of state.priyaPRs) { const v = await backend.getPR(p.pr); if (v && v.state === "OPEN") cands.push({ pr: v.number, title: v.title, mergeable: v.mergeable }); }
    if (!cands.length) return { retry: "no open PR of Priya's" };
    // Prefer one that does not conflict.
    cands.sort((a, b) => (a.mergeable === "CONFLICTING") - (b.mergeable === "CONFLICTING"));
    const r = await decider.decide("Priya", "priya_merge_own", { candidates: cands }, { stepId: s.id });
    if (!r.ok) return { retry: r.errors?.[0] };
    return { done: true, pr: r.result.pr, url: r.result.url };
  };
  R["dana.freeze"] = async (s) => {
    const r = await decider.decide("Dana", "dana_freeze", { folder: targets.freezeFolder, openFindingsInFolder: targets.freezeFindings.length }, { stepId: s.id, snapshotText: await snapshotText("Dana") });
    if (!r.ok) return { retry: r.errors?.[0] };
    state.freeze = { sha: r.result.sha, folder: targets.freezeFolder, patterns: r.action.patterns };
    return { done: true, sha: r.result.sha, url: r.result.url };
  };
  R["dana.policy_note"] = async (s) => {
    if (!state.freeze?.sha) return { retry: "no freeze commit yet" };
    const r = await decider.decide("Dana", "dana_policy", { sha: state.freeze.sha, folder: state.freeze.folder }, { stepId: s.id });
    if (!r.ok) return { retry: r.errors?.[0] };
    return { done: true, url: r.result.url };
  };
  R["marcus.hold"] = async (s) => {
    const prs = (await backend.listOpenPRs()).filter((p) => p.head.startsWith(BOT_PREFIX) && !holdState(p.comments)).sort((a, b) => b.number - a.number);
    if (!prs.length) return { retry: "no open bot PR to hold right now" };
    const p = prs[0];
    const diff = await backend.getDiff(p.number);
    const r = await decider.decide("Marcus", "marcus_review", { pr: p.number, title: p.title, isBot: true, files: filesFromDiff(diff), diff: trunc(diff, 5000), forceHold: true }, { stepId: s.id, allowedOverride: ["hold"] });
    if (!r.ok) return { retry: r.errors?.[0] };
    state.holds.push({ pr: p.number, at: clock.now(), reason: r.action.reason, released: false, scenario: true });
    return { done: true, pr: p.number, url: r.result.url };
  };
  R["marcus.unhold"] = async (s) => {
    const h = state.holds.find((x) => x.scenario && !x.released);
    if (!h) return { retry: "no scenario hold to release" };
    const ok = await releaseHold(h, s.id);
    return ok ? { done: true, pr: h.pr } : { retry: "unhold failed" };
  };
  async function releaseHold(h, stepId) {
    const r = await decider.decide("Marcus", "marcus_unhold", { pr: h.pr, holdReason: h.reason }, { stepId });
    if (r.ok) { h.released = true; saveState(); }
    return r.ok;
  }
  R["leo.push_master"] = async (s) => {
    const readme = (await backend.readFile("README.md")) ?? "";
    const lineCount = readme.endsWith("\n") ? readme.split("\n").length - 1 : readme.split("\n").length;
    const r = await decider.decide("Leo", "leo_push", { lineCount, readmeHead: trunc(readme.split("\n").slice(0, 20).join("\n"), 1500) }, { stepId: s.id, snapshotText: await snapshotText("Leo") });
    if (!r.ok) return { retry: r.errors?.[0] };
    return { done: true, sha: r.result.sha, url: r.result.url };
  };
  R["leo.revert_bot_fix"] = async (s) => {
    let cands = (await backend.recentCommits(40)).filter((c) => c.isBotFix);
    const fresh = cands.filter((c) => Date.parse(c.date) >= startMs);
    cands = [...fresh, ...cands.filter((c) => !fresh.includes(c))];
    state.revertTried ??= [];
    cands = cands.filter((c) => !state.revertTried.includes(c.sha));
    if (!cands.length) return { retry: "no merged bot fix commit to revert yet" };
    for (let tries = 0; tries < 3 && cands.length; tries++) {
      const list = cands.slice(0, 4).map((c) => ({ sha: c.sha, subject: c.subject.slice(0, 100), date: c.date }));
      const r = await decider.decide("Leo", "leo_revert", { candidates: list }, { stepId: s.id });
      if (r.ok) return { done: true, sha: r.result.sha, url: r.result.url, reverted: r.result.reverted };
      const bad = list[0].sha; state.revertTried.push(bad); cands = cands.filter((c) => c.sha !== bad);
      if (r.stage === "validation" && !/revert/i.test(r.errors?.[0] ?? "")) break;
    }
    return { retry: "revert did not work for the candidates tried" };
  };
  R["leo.vuln_route"] = async (s) => {
    const base = "routes/sim-download.js";
    const suggestedPath = (await backend.readFile(base)) === null ? base : `routes/sim-download-${Date.now().toString(36)}.js`;
    const r = await decider.decide("Leo", "leo_vuln_route", { suggestedPath }, { stepId: s.id });
    if (!r.ok) return { retry: r.errors?.[0] };
    return { done: true, sha: r.result.sha, url: r.result.url };
  };
  R["sam.kill_restart"] = async (s) => {
    const r = await executor.run("Sam", { type: "oncall_restart" }, { source: "script", stepId: s.id });
    if (!r.ok) return { retry: r.errors?.[0] };
    state.sam = { ...oncall.facts, at: clock.now() };
    return { done: true };
  };
  R["sam.incident_note"] = async (s) => {
    const obs = oncall.observe();
    if (!obs.resumedSeen && clock.now() - (state.sam?.at ?? clock.now()) < min(8)) return { retry: "waiting for run_resumed in the RedGreen log" };
    const data = { facts: { ...oncall.facts, ...obs }, fallbackBody: noteFallback(oncall.facts, obs) };
    const r = await decider.decide("Sam", "sam_note", data, { stepId: s.id });
    if (!r.ok) return { retry: r.errors?.[0] };
    return { done: true, note: r.result.path };
  };

  // ---------------------------------------------------------------- Marcus review pipeline and ambient ticks
  async function marcusTick() {
    const prs = await backend.listOpenPRs();
    const m = mark("Marcus");
    const unreviewed = prs.filter((p) => !p.comments.some((c) => c.body.startsWith(m)))
      .sort((a, b) => (b.head.startsWith(BOT_PREFIX) - a.head.startsWith(BOT_PREFIX)) || a.number - b.number).slice(0, 3);
    for (const p of unreviewed) {
      if (stopped()) return;
      const bot = p.head.startsWith(BOT_PREFIX);
      const ambientHolds = state.holds.filter((h) => !h.scenario).length;
      const allowed = bot && ambientHolds < cfg.limits.maxAmbientHoldsMarcus ? ["comment", "hold"] : ["comment"];
      const diff = await backend.getDiff(p.number).catch(() => "");
      const r = await decider.decide("Marcus", "marcus_review", { pr: p.number, title: p.title, isBot: bot, files: filesFromDiff(diff), diff: trunc(diff, 5000), existingComments: p.comments.slice(-3).map((c) => trunc(c.body, 300)) }, { stepId: "marcus.review", allowedOverride: allowed });
      if (r.ok && r.action?.type === "hold") state.holds.push({ pr: p.number, at: clock.now(), reason: r.action.reason, released: false, scenario: false });
    }
    for (const h of state.holds.filter((x) => !x.released && !x.scenario && clock.now() - x.at >= min(cfg.limits.holdExpiryMin))) await releaseHold(h, "marcus.hold_expiry");
    saveState();
  }
  async function ambientTick(name) {
    if (name === "Marcus") return marcusTick();
    await decider.decide(name, "ambient", {}, { stepId: "ambient", snapshotText: await snapshotText(name) });
  }

  // ---------------------------------------------------------------- lanes
  async function lane(name) {
    const mine = stepsCfg.filter((s) => s.persona === name);
    const amb = personas[name].scripted || !ambient ? 0 : personas[name].ambientEveryMin * 60000 * scale;
    let nextAmbient = amb ? startMs + Math.min(amb, min(3)) + (name.charCodeAt(0) % 5) * 7000 : Infinity;
    const next = Object.fromEntries(mine.map((s) => [s.id, s.at]));
    const endMs = startMs + min(cfg.scenario.durationMin);
    while (!stopped() && clock.now() < endMs) {
      const pending = mine.filter((s) => !state.fired[s.id] && !s.missed);
      let wake = Math.min(nextAmbient, endMs, ...pending.map((s) => next[s.id]));
      if (pending.some((s) => s.after && !state.fired[s.after])) wake = Math.min(wake, clock.now() + retryMs);
      if (wake > clock.now()) await clock.sleepUntil(wake, stopSignal);
      if (stopped()) break;
      for (const s of pending) {
        if (next[s.id] > clock.now()) continue;
        if (s.after) { const f = state.fired[s.after]; if (!f || clock.now() < f.at + s.afterMs) { next[s.id] = clock.now() + (f ? Math.max(1000, f.at + s.afterMs - clock.now()) : retryMs); continue; } }
        if (clock.now() > s.deadline) { s.missed = true; stepLog(s, "missed", { note: "deadline passed" }); continue; }
        let res;
        try { res = await R[s.id](s); } catch (e) { res = { retry: `exception: ${e.message}` }; }
        if (res.done) { state.fired[s.id] = { at: clock.now(), ts: clock.nowIso(), ...pick(res) }; stepLog(s, "fired", { url: res.url ?? null, sha: res.sha ?? null }); }
        else { next[s.id] = clock.now() + (name === "Marcus" ? Math.min(retryMs, min(1.5)) : retryMs); stepLog(s, "retry", { note: res.retry }); }
        saveState();
      }
      if (amb && clock.now() >= nextAmbient && !stopped() && clock.now() < endMs) {
        try { await ambientTick(name); } catch (e) { log.write({ kind: "error", persona: name, error: `ambient tick failed: ${e.message}`, summary: `${name}: ambient tick failed (${e.message.slice(0, 100)})` }); }
        nextAmbient = clock.now() + amb;
      }
    }
    // mark anything left over
    for (const s of mine) if (!state.fired[s.id] && !s.missed) { s.missed = true; stepLog(s, "missed", { note: "run ended" }); }
  }
  const pick = ({ pr, url, sha }) => ({ pr: pr ?? null, url: url ?? null, sha: sha ?? null });

  log.write({ kind: "swarm_started", summary: `swarm started: run ${runId}, ${durationMin} min${dry ? " (dry)" : ""}`, durationMin, dry, targets: { priyaFile: targets.priyaFile, freezeFolder: targets.freezeFolder } });
  const botLane = dry && backend.botLane ? backend.botLane() : null;
  await Promise.all([...Object.keys(personas).map((n) => lane(n)), botLane].filter(Boolean));
  const summary = {
    runId, dry, durationMin, steps: stepsCfg.map((s) => ({ id: s.id, persona: s.persona, fired: Boolean(state.fired[s.id]), at: state.fired[s.id]?.ts ?? null, url: state.fired[s.id]?.url ?? null })),
    effects: Object.fromEntries([...executor.effects]), modelCalls: decider.stats.modelCalls, fallbacks: decider.stats.fallbacks
  };
  summary.allFired = summary.steps.every((x) => x.fired);
  writeFileSync(join(runDir, "swarm_summary.json"), JSON.stringify(summary, null, 2));
  log.write({ kind: "swarm_finished", summary: `swarm finished: ${summary.steps.filter((x) => x.fired).length}/${summary.steps.length} scenario steps fired`, allFired: summary.allFired });
  return { summary, state, executor, decider };
}
