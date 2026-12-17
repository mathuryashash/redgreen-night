#!/usr/bin/env node
// One real Tirion run, used to check that the flags in src/tirion.mjs are accepted and that a real
// red-writer can produce a test the gate accepts as proof. Works in a throwaway copy of the fixture
// target, never in this repo. Costs one short Tirion session (notional dollars on a subscription).
//   node scripts/tirion-smoke.mjs <scratch-dir> [scenario, default f1]

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { git } from "../src/git.mjs";
import { FIXTURES } from "../src/adapters/dry.mjs";
import { DEFAULT_TIRION, buildTirionArgs, interpretTirionExit, readTirionResult, redPrompt, runTirion } from "../src/tirion.mjs";
import { runTests } from "../src/testrun.mjs";
import { evaluateRed } from "../src/gate.mjs";

const dir = resolve(process.argv[2] ?? "");
const scenario = process.argv[3] ?? "f1";
if (!process.argv[2]) { console.error("usage: node scripts/tirion-smoke.mjs <scratch-dir> [scenario]"); process.exit(2); }
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
cpSync(join(FIXTURES, "demo-target"), dir, { recursive: true });
git(dir, ["init", "-q", "-b", "main"]);
git(dir, ["add", "-A"]);
git(dir, ["commit", "-q", "-m", "base"]);

const finding = JSON.parse(readFileSync(join(FIXTURES, "scenarios", scenario, "scenario.json"), "utf8")).finding;
const testPath = "tests/redgreen/attack.test.mjs";
const resultFile = join(dir, "..", `tirion-smoke-${scenario}.json`);
const args = buildTirionArgs({ prompt: redPrompt(finding, testPath), cwd: dir, sessionId: `rg-smoke-${scenario}-${Date.now()}`, resultFile, timeoutSec: 240, maxModelRequests: 15 });
console.log("running tirion (red-writer role)...");
const t0 = Date.now();
const r = await runTirion({ exe: DEFAULT_TIRION, args, cwd: dir, timeoutMs: 300_000 });
console.log(`tirion exit ${r.code} (${JSON.stringify(interpretTirionExit(r.code))}) after ${((Date.now() - t0) / 1000).toFixed(0)} s`);
console.log(`result file present: ${existsSync(resultFile)}; parsed: ${JSON.stringify(Object.keys(readTirionResult(resultFile)?.raw ?? {}))}`);
console.log(`git status after: ${JSON.stringify(git(dir, ["status", "--porcelain"]).out)}`);
if (existsSync(join(dir, testPath))) {
  const run = await runTests({ command: "node", args: ["--test", testPath], cwd: dir, timeoutMs: 60_000 });
  const v = evaluateRed({ baseAttack: run });
  console.log(`attack test on unchanged code: ${run.status}; gate says ${v.decision} ${v.codes.join(",")}`);
} else console.log("no attack test file was written");
