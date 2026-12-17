#!/usr/bin/env node
// npm run report [-- --run-id <id>] [-- --log <file>] [-- --out <file>]
// With no arguments it reports on the most recently modified run under runs/.

import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "./config.mjs";
import { readLog } from "./log.mjs";
import { buildReport } from "./report.mjs";

const flags = parseArgs(process.argv.slice(2));
const runsDir = resolve(flags["runs-dir"] ?? "runs");
let logFile = flags.log ? resolve(flags.log) : null;
if (!logFile && flags["run-id"]) logFile = join(runsDir, flags["run-id"], "run.jsonl");
if (!logFile) {
  const dirs = existsSync(runsDir) ? readdirSync(runsDir).map((d) => join(runsDir, d, "run.jsonl")).filter(existsSync) : [];
  dirs.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  logFile = dirs[0];
}
if (!logFile || !existsSync(logFile)) {
  console.error("no run log found. Run `npm run dry-run` first, or pass --log <file>.");
  process.exit(1);
}
const { events, torn } = readLog(logFile);
const md = buildReport(events, { torn, logName: "run.jsonl" });
const out = resolve(flags.out ?? "MORNING_REPORT.md");
writeFileSync(out, md);
console.log(`wrote ${out} from ${logFile} (${events.length} events${torn ? `, ${torn} torn` : ""})`);
