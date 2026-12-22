#!/usr/bin/env node
// Persona swarm: simulated teammates (LLM personas on one GitHub account) working next to a live RedGreen run.
// Usage: node swarm.mjs --run-id <id> [--dry] [--dry-real-model] [--duration-min 180] [--speed N]
//        [--restart-args "--flag a --flag b"] [--redgreen-repo D:/hackathons/nightshift/repo] [--yes] [--quiet]
import { readFileSync, mkdirSync, writeFileSync, rmSync, appendFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadKeys } from "./lib/env.mjs";
import { createRealClock, createFakeClock } from "./lib/clock.mjs";
import { createLog } from "./lib/log.mjs";
import { createGithubBackend } from "./lib/github.mjs";
import { createFakeGithub, runFakeBot, FAKE_SONAR } from "./lib/fake.mjs";
import { createFakeModel } from "./lib/fakemodel.mjs";
import { createOncall, DEFAULT_REDGREEN_REPO } from "./lib/oncall.mjs";
import { fetchFindings, pickTargets } from "./lib/sonar.mjs";
import { runSwarm } from "./lib/swarm.mjs";
import { mark, titlePrefix, BOT_PREFIX } from "./lib/guard.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const o = { "duration-min": "180", speed: "1" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const k = a.slice(2);
    if (["dry", "dry-real-model", "yes", "quiet", "help", "no-ambient"].includes(k)) o[k] = true; else o[k] = argv[++i];
  }
  return o;
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help || !args["run-id"]) { console.log("usage: node swarm.mjs --run-id <id> [--dry] [--dry-real-model] [--duration-min 180] [--speed N] [--no-ambient] [--restart-args \"...\"] [--redgreen-repo DIR] [--yes] [--quiet]"); return args.help ? 0 : 2; }
  const runId = args["run-id"];
  if (!/^[A-Za-z0-9._-]{1,60}$/.test(runId)) { console.error("bad --run-id"); return 2; }
  const cfg = JSON.parse(readFileSync(join(HERE, "personas.json"), "utf8"));
  const durationMin = Number(args["duration-min"]); const speed = Number(args.speed);
  if (!(durationMin > 0) || !(speed > 0)) { console.error("bad --duration-min or --speed"); return 2; }
  const dry = Boolean(args.dry);
  const runDir = join(HERE, "runs", runId);
  if (dry) rmSync(runDir, { recursive: true, force: true }); // a dry run always starts clean
  mkdirSync(runDir, { recursive: true });
  const keys = loadKeys();
  const useFakeModel = dry && !args["dry-real-model"];
  if (!useFakeModel && !keys.NVIDIA_API_KEY) { console.error("NVIDIA_API_KEY not found in env or the Hermes .env file"); return 2; }

  // PATH like run_night.sh (system git, node 22, gh first)
  process.env.PATH = ["C:/Program Files/Git/cmd", "C:/Program Files/nodejs", "C:/Program Files/GitHub CLI", process.env.PATH].join(";");

  const clock = dry ? createFakeClock() : createRealClock({ speed });
  const stop = new AbortController();
  process.once("SIGINT", () => { console.error("\nstopping after the current action..."); stop.abort(); });
  const quiet = Boolean(args.quiet);
  const log = createLog(join(runDir, "personas.jsonl"), {
    runId, nowIso: () => clock.nowIso(),
    extraSecrets: [keys.NVIDIA_API_KEY, keys.GROQ_API_KEY],
    onWrite: quiet ? undefined : (l) => { if (l.summary) console.log(`${l.ts.slice(11, 19)} ${String(l.persona ?? "swarm").padEnd(7)} ${l.summary}${l.ok === false ? `  [FAILED: ${(l.error ?? "").slice(0, 100)}]` : ""}`); }
  });

  let backend, targets, oncall, fakeGh = null, rgLog = null;
  if (dry) {
    fakeGh = createFakeGithub({ clock, personas: cfg.personas });
    backend = fakeGh;
    targets = pickTargets(FAKE_SONAR.map((f) => ({ ...f, message: "fake" })));
    rgLog = createLog(join(runDir, "redgreen_synthetic.jsonl"), { runId, nowIso: () => clock.nowIso() });
    const fakeRepo = join(runDir, "fake_redgreen_repo");
    mkdirSync(join(fakeRepo, "runs", runId), { recursive: true });
    writeFileSync(join(fakeRepo, "runs", runId, "run.lock"), "4242");
    const synth = join(fakeRepo, "runs", runId, "run.jsonl");
    oncall = createOncall({
      runId, redgreenRepo: fakeRepo, swarmRunDir: runDir, clock, waitSec: cfg.scenario.samWaitSec, alive: () => true,
      kill: async () => { appendFileSync(synth, JSON.stringify({ ts: clock.nowIso(), runId, pid: 4242, type: "synthetic_kill" }) + "\n"); rgLog.write({ type: "process_killed", pid: 4242, synthetic: true }); },
      restart: () => { appendFileSync(synth, JSON.stringify({ ts: new Date(clock.now() + 5000).toISOString(), runId, pid: 5252, type: "run_resumed", downtimeMs: cfg.scenario.samWaitSec * 1000 }) + "\n"); rgLog.write({ type: "run_resumed", pid: 5252, synthetic: true, downtimeMs: cfg.scenario.samWaitSec * 1000 }); return 5252; }
    });
    const stopFlag = { stopped: false };
    backend.botLane = () => runFakeBot({ fake: fakeGh, clock, rgLog, durationMin, stop: stopFlag });
  } else {
    backend = createGithubBackend({ workDir: join(HERE, "work"), personas: cfg.personas, maxFiles: cfg.limits.maxFiles, maxLines: cfg.limits.maxChangedLines });
    const findings = await fetchFindings();
    targets = pickTargets(findings);
    // Overrides: keep Priya off the file that holds most of the backlog, so one long-lived human PR does not park the whole night.
    if (args["priya-file"]) { targets.priyaFile = args["priya-file"]; targets.priyaLines = findings.filter((f) => f.file === targets.priyaFile && f.line).map((f) => f.line); }
    if (args["freeze-folder"]) { targets.freezeFolder = args["freeze-folder"]; targets.freezeFindings = findings.filter((f) => f.file.startsWith(targets.freezeFolder + "/")); }
    const redgreenRepo = args["redgreen-repo"] ?? DEFAULT_REDGREEN_REPO;
    oncall = createOncall({ runId, redgreenRepo, swarmRunDir: runDir, clock, waitSec: Math.max(5, cfg.scenario.samWaitSec / speed), restartArgs: args["restart-args"] ? args["restart-args"].split(/\s+/).filter(Boolean) : [] });
    if (!yesBanner(args, runId, redgreenRepo, durationMin, targets)) return 0;
    await new Promise((r) => setTimeout(r, args.yes ? 0 : 8000));
  }

  const res = await runSwarm({
    cfg, personas: cfg.personas, backend, clock, log, keys, fakeModel: useFakeModel ? createFakeModel() : null, oncall, runDir, runId,
    durationMin, targets, stopSignal: stop.signal, dry, ambient: !args["no-ambient"], branchSuffix: dry ? "d" : runId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(-6)
  });

  if (dry) return dryAssertions({ noAmbient: Boolean(args["no-ambient"]), res, fakeGh, log, cfg, runDir, runId, rgLog });
  const s = res.summary;
  console.log(`\nswarm done: ${s.steps.filter((x) => x.fired).length}/${s.steps.length} scenario steps fired; summary at ${join(runDir, "swarm_summary.json")}`);
  return s.allFired ? 0 : 1;
}

function yesBanner(args, runId, redgreenRepo, durationMin, targets) {
  console.log(`LIVE swarm for run ${runId}: simulated teammates will write to github.com/mathuryashash/expressCart (PRs, comments, master pushes, a kill and restart of the RedGreen process read from ${redgreenRepo}/runs/${runId}/run.lock).`);
  console.log(`Duration ${durationMin} min. Priya's file: ${targets.priyaFile}. Dana freezes: ${targets.freezeFolder}/**. ${args.yes ? "" : "Starting in 8 s, Ctrl-C to abort."}`);
  return true;
}

function dryAssertions({ noAmbient, res, fakeGh, log, cfg, runDir, runId, rgLog }) {
  const problems = [];
  const s = res.summary;
  for (const st of s.steps) if (!st.fired) problems.push(`scenario step did not fire: ${st.id}`);
  const bots = [...fakeGh.prs.values()].filter((p) => p.head.startsWith(BOT_PREFIX));
  const unreviewed = bots.filter((p) => !p.comments.some((c) => c.body.startsWith(mark("Marcus"))));
  if (!bots.length) problems.push("fake bot opened no PRs");
  if (!noAmbient) for (const p of unreviewed) problems.push(`bot PR #${p.number} was never reviewed by Marcus`);
  const allComments = [...fakeGh.prs.values()].flatMap((p) => p.comments);
  if (!allComments.some((c) => /^\s*\/hold\b/m.test(c.body))) problems.push("no /hold comment");
  if (!allComments.some((c) => /^\s*\/unhold\b/m.test(c.body))) problems.push("no /unhold comment");
  for (const c of allComments) if (!/^\*\*(Priya|Marcus|Dana|Leo|Sam) \(simulated teammate\):\*\*/.test(c.body)) problems.push(`comment without mark: ${c.body.slice(0, 40)}`);
  for (const p of fakeGh.prs.values()) if (!p.head.startsWith(BOT_PREFIX) && !p.title.startsWith("[sim:")) problems.push(`human PR without [sim:] title #${p.number}`);
  for (const p of fakeGh.prs.values()) if (!p.head.startsWith(BOT_PREFIX) && !/^team\/[a-z]+\//.test(p.head)) problems.push(`PR head not team/<name>/: ${p.head}`);
  for (const c of fakeGh.commits) if (c.author !== "Yashash Mathur" && !/\(simulated\)$/.test(c.author)) problems.push(`commit author not marked: ${c.author}`);
  if (!fakeGh.files.get(".redgreen/freeze.txt")) problems.push("freeze file missing on master");
  if (!fakeGh.commits.some((c) => /^Revert "RedGreen Night/.test(c.subject))) problems.push("no revert of a bot fix on master");
  if (![...fakeGh.files.keys()].some((k) => /^routes\/sim-download/.test(k))) problems.push("vulnerable route not on master");
  const firedIds = new Set(s.steps.filter((x) => x.fired).map((x) => x.id));
  for (const l of log.lines) if (l.kind === "effect" && l.ok === false && !firedIds.has(l.stepId)) problems.push(`effect failed and its step never fired: ${l.summary}`);
  const lines = log.lines;
  console.log(`\nDRY RUN ${runId}: ${s.steps.filter((x) => x.fired).length}/${s.steps.length} steps fired, ${bots.length} fake bot PRs (${bots.length - unreviewed.length} reviewed by Marcus), ${lines.filter((l) => l.kind === "decision").length} decisions, ${lines.filter((l) => l.kind === "effect" && l.ok).length} effects, ${s.fallbacks} fallbacks, ${s.modelCalls} model calls`);
  writeFileSync(join(runDir, "dry_result.json"), JSON.stringify({ ok: problems.length === 0, problems, summary: s }, null, 2));
  if (problems.length) { console.error("DRY RUN FAILED:\n- " + problems.join("\n- ")); return 1; }
  console.log("DRY RUN PASSED: every scenario step fired, no assertion failed.");
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((c) => process.exit(c), (e) => { console.error(e.stack || e); process.exit(1); });
}
