#!/usr/bin/env node
// One real Tirion run, used to check that the flags in src/tirion.mjs are accepted and that a real
// red-writer can produce a test the gate accepts as proof. Works in a throwaway copy of the fixture
// target, never in this repo. Costs one short Tirion session (notional dollars on a subscription).
//   node scripts/tirion-smoke.mjs [scenario, default f1]
// The scenario must be a folder name under tests/fixtures/scenarios. The scratch directory is fixed
// (<os tmpdir>/redgreen-tirion-smoke) and the Tirion result file is <os tmpdir>/redgreen-tirion-runs/smoke-<scenario>.json.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "../src/git.mjs";
import { FIXTURES } from "../src/adapters/dry.mjs";
import { buildTirionArgs, interpretTirionExit, readTirionResult, redPrompt, resultFilePath, runTirion } from "../src/tirion.mjs";
import { runTests } from "../src/testrun.mjs";
import { evaluateRed } from "../src/gate.mjs";

const SCRATCH_DIR = join(tmpdir(), "redgreen-tirion-smoke");
const SCENARIOS_DIR = join(FIXTURES, "scenarios");

const names = readdirSync(SCENARIOS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const wanted = process.argv[2] ?? "f1";
const entry = names.find((n) => n === wanted);
if (entry === undefined) {
  console.error(`usage: node scripts/tirion-smoke.mjs [scenario]\nunknown scenario ${JSON.stringify(wanted)}; available: ${names.join(", ")}`);
  process.exit(2);
}
const runId = `smoke-${entry}`;
let resultFile;
try { resultFile = resultFilePath(runId); } catch (e) { console.error(e.message); process.exit(2); }

rmSync(SCRATCH_DIR, { recursive: true, force: true });
rmSync(resultFile, { force: true });
mkdirSync(SCRATCH_DIR, { recursive: true });
cpSync(join(FIXTURES, "demo-target"), SCRATCH_DIR, { recursive: true });
git(SCRATCH_DIR, ["init", "-q", "-b", "main"]);
git(SCRATCH_DIR, ["add", "-A"]);
git(SCRATCH_DIR, ["commit", "-q", "-m", "base"]);

const finding = JSON.parse(readFileSync(join(SCENARIOS_DIR, entry, "scenario.json"), "utf8")).finding;
const testPath = "tests/redgreen/attack.test.mjs";
const args = buildTirionArgs({ prompt: redPrompt(finding, testPath), cwd: SCRATCH_DIR, sessionId: `rg-smoke-${entry}-${Date.now()}`, resultFile, timeoutSec: 240, maxModelRequests: 15 });
console.log("running tirion (red-writer role)...");
const t0 = Date.now();
const r = await runTirion({ args, cwd: SCRATCH_DIR, timeoutMs: 300_000 });
console.log(`tirion exit ${r.code} (${JSON.stringify(interpretTirionExit(r.code))}) after ${((Date.now() - t0) / 1000).toFixed(0)} s`);
console.log(`result file present: ${existsSync(resultFile)}; parsed: ${JSON.stringify(Object.keys(readTirionResult(runId)?.raw ?? {}))}`);
console.log(`git status after: ${JSON.stringify(git(SCRATCH_DIR, ["status", "--porcelain"]).out)}`);
if (existsSync(join(SCRATCH_DIR, testPath))) {
  const run = await runTests({ command: "node", args: ["--test", testPath], cwd: SCRATCH_DIR, timeoutMs: 60_000 });
  const v = evaluateRed({ baseAttack: run });
  console.log(`attack test on unchanged code: ${run.status}; gate says ${v.decision} ${v.codes.join(",")}`);
} else console.log("no attack test file was written");
