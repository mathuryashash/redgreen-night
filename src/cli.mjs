#!/usr/bin/env node
// RedGreen Night orchestrator entry point. Dry run is the default.
//   node src/cli.mjs --dry-run --run-id demo --max-findings 7
// Restart with the same --run-id after a kill and it carries on from the step it was in.
// --patrol-minutes N (may be fractional): when the queue is drained, fetch again every N minutes and work
// on new findings until a limit (usually --wall-clock-minutes) ends the run. Off by default.

import { buildConfig, loadConfigFile, parseArgs } from "./config.mjs";
import { createLog } from "./log.mjs";
import { createDryAdapter } from "./adapters/dry.mjs";
import { join } from "node:path";
import { allowRoot } from "./safe-exec.mjs";

// Omega warns that a resumed workflow re-runs tool calls when no tool journal is set. We do not use that
// journal: every step has its own ledger entry and every outside effect is keyed (see orchestrator.mjs).
const originalEmit = process.emitWarning;
process.emitWarning = (w, ...rest) => {
  const code = typeof rest[0] === "object" ? rest[0]?.code : rest[1];
  if (code === "OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT") return;
  return originalEmit.call(process, w, ...rest);
};

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const config = buildConfig(flags, loadConfigFile(flags.config));
  // The operator named these directories on the command line, so child processes may work inside them.
  allowRoot(config.runDir);
  if (config.targetRepoPath) allowRoot(config.targetRepoPath);
  const log = createLog(join(config.runDir, "run.jsonl"), { runId: config.runId });

  // Loading Omega takes a while on this PC, so say so in the log: it is part of what a restart costs.
  const t0 = Date.now();
  log.emit("process_started", { node: process.version, platform: process.platform });
  const { runOrchestrator } = await import("./orchestrator.mjs");
  log.emit("omega_loaded", { loadMs: Date.now() - t0 });

  let adapter;
  if (config.dryRun) adapter = createDryAdapter(config, { log });
  else {
    const { createLiveAdapter } = await import("./adapters/live.mjs");
    adapter = createLiveAdapter(config, { log });
  }

  const stop = (signal) => {
    log.emit("run_stopped", { signal, note: "graceful stop; a restart resumes from the current step" });
    process.exit(130);
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("uncaughtException", (e) => { log.emit("run_crashed", { error: String(e?.stack ?? e) }); process.exit(1); });

  console.log(`run ${config.runId} (${config.dryRun ? "dry run" : "LIVE"}) pid ${process.pid} log ${join(config.runDir, "run.jsonl")}`);
  const result = await runOrchestrator({ config, adapter, log });
  if (result.alreadyFinished) console.log("this run is already finished; use a new --run-id for a new night");
  else console.log(`finished: ${JSON.stringify(result.counts)}${result.stopped ? ` stopped by ${result.stopped.limit}` : ""}${result.patrolCycles ? ` after ${result.patrolCycles} patrol cycles` : ""}`);
}

main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1); });
