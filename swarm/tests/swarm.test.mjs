import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { chat, extractJson, sha256 } from "../lib/llm.mjs";
import { createLog } from "../lib/log.mjs";
import { createOncall } from "../lib/oncall.mjs";
import { createFakeClock } from "../lib/clock.mjs";
import { parseEnvText } from "../lib/env.mjs";
import { buildTimeline, analyseSignals } from "../timeline.mjs";

const providers = { nvidia: { baseUrl: "http://x.invalid/v1", keyEnv: "K1" }, groq: { baseUrl: "http://g.invalid/v1", keyEnv: "K2" } };
const KEY = "nvapi" + "-TESTKEY-1234567890abcdef";
const cfg = { timeoutMs: 200, retriesPerModel: 1, backoffMs: 1, maxTokens: 50, temperature: 0 };
const ok = (text, usage) => ({ ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: text } }], usage }) });

test("extractJson handles fences, prose, think blocks, nested braces", () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('Sure: {"a":{"b":"}"}} thanks'), { a: { b: "}" } });
  assert.deepEqual(extractJson('<think>{"no":1}</think>{"yes":2}'), { yes: 2 });
  assert.equal(extractJson("no json here"), null);
});

test("chat retries, falls back to the next model, reports usage", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body); seen.push(body.model);
    if (body.model === "m1") return { ok: false, status: 503, text: async () => "unavailable" };
    return ok('{"type":"noop"}', { total_tokens: 12 });
  };
  const r = await chat({ models: [{ provider: "nvidia", model: "m1" }, { provider: "nvidia", model: "m2" }], providers, keys: { K1: KEY }, messages: [], cfg, fetchImpl, sleep: async () => {} });
  assert.equal(r.model, "m2"); assert.equal(r.usage.total_tokens, 12);
  assert.deepEqual(seen, ["m1", "m1", "m2"]);
  assert.equal(r.errors.length, 2);
});

test("chat times out, skips providers without a key, and throws when all fail", async () => {
  const fetchImpl = (url, init) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))));
  await assert.rejects(() => chat({ models: [{ provider: "groq", model: "g" }, { provider: "nvidia", model: "m1" }], providers, keys: { K1: KEY }, messages: [], cfg: { ...cfg, retriesPerModel: 0 }, fetchImpl, sleep: async () => {} }), (e) => { assert.match(JSON.stringify(e.errors), /no key for provider/); assert.match(JSON.stringify(e.errors), /timeout/); return true; });
});

test("a 4xx (not 429) skips straight to the next model; the key never appears in errors", async () => {
  let n = 0;
  const fetchImpl = async (u, init) => { n++; const m = JSON.parse(init.body).model; return m === "bad" ? { ok: false, status: 404, text: async () => `model not found for key ${KEY}` } : ok("{}"); };
  const r = await chat({ models: [{ provider: "nvidia", model: "bad" }, { provider: "nvidia", model: "good" }], providers, keys: { K1: KEY }, messages: [], cfg, fetchImpl, sleep: async () => {} });
  assert.equal(n, 2);
  assert.ok(!JSON.stringify(r.errors).includes(KEY));
});

test("log never writes keys, one JSON object per line", () => {
  const dir = mkdtempSync(join(tmpdir(), "swarm-log-"));
  const log = createLog(join(dir, "p.jsonl"), { runId: "t", extraSecrets: [KEY] });
  log.write({ kind: "effect", error: `boom ${KEY}`, commands: ["curl -H 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123'"], nested: { k: KEY } });
  const raw = readFileSync(join(dir, "p.jsonl"), "utf8");
  assert.ok(!raw.includes(KEY)); assert.ok(!raw.includes("abcdefghijklmnopqrstuvwxyz0123"));
  assert.equal(raw.trim().split("\n").length, 1);
  assert.equal(JSON.parse(raw).runId, "t");
  assert.equal(sha256("a").length, 64);
});

test("env parsing keeps only the two key names", () => {
  assert.deepEqual(parseEnvText('OTHER=1\nNVIDIA_API_KEY="abc"\nGROQ_API_KEY=def\n'), { NVIDIA_API_KEY: "abc", GROQ_API_KEY: "def" });
});

test("Sam: reads pid from run.lock, kills the real process tree with taskkill, waits, restarts same run id", { skip: process.platform !== "win32" }, async () => {
  const repo = mkdtempSync(join(tmpdir(), "swarm-oncall-"));
  mkdirSync(join(repo, "runs", "r1"), { recursive: true });
  const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore", windowsHide: true });
  writeFileSync(join(repo, "runs", "r1", "run.lock"), String(child.pid));
  const exited = new Promise((r) => child.once("exit", r));
  let restarted = null;
  const clock = createFakeClock();
  const oncall = createOncall({ runId: "r1", redgreenRepo: repo, swarmRunDir: join(repo, "swarm"), clock, waitSec: 60, restartArgs: ["--foo"], restart: (x) => { restarted = x; return 999; } });
  const t0 = clock.now();
  const res = await oncall.killAndRestart();
  await Promise.race([exited, new Promise((_, rej) => setTimeout(() => rej(new Error("process still alive")), 5000))]);
  assert.equal(res.pid, child.pid);
  assert.equal(clock.now() - t0, 60000, "waited 60 s on the clock");
  assert.deepEqual(restarted.args, ["--foo"]); assert.equal(restarted.runId, "r1");
  assert.match(res.commands[0], /^taskkill \/F \/T \/PID \d+$/);
  assert.match(res.commands[1], /run_night\.sh r1 --foo/);
  const note = await oncall.writeNote("note body");
  assert.match(readFileSync(note.path, "utf8"), /note body/);
  // second call: lock points at a dead pid -> refuses
  await assert.rejects(() => oncall.killAndRestart(), /not alive/);
});

test("Sam refuses when there is no run.lock", async () => {
  const repo = mkdtempSync(join(tmpdir(), "swarm-oncall2-"));
  const oncall = createOncall({ runId: "nope", redgreenRepo: repo, swarmRunDir: join(repo, "s"), clock: createFakeClock(), kill: async () => { throw new Error("must not kill"); } });
  await assert.rejects(() => oncall.killAndRestart(), /no run.lock/);
});

test("timeline: respected vs missed, and merged-while-held / frozen violations", () => {
  const sw = [
    { ts: "2026-12-22T10:00:00Z", kind: "effect", ok: true, persona: "Marcus", action: { type: "hold", pr: 7 }, summary: "Marcus put PR #7 on hold: x", url: "u" },
    { ts: "2026-12-22T10:30:00Z", kind: "effect", ok: true, persona: "Marcus", action: { type: "unhold", pr: 7 }, summary: "Marcus released the hold on PR #7" },
    { ts: "2026-12-22T10:05:00Z", kind: "effect", ok: true, persona: "Dana", action: { type: "freeze", patterns: ["lib/payments/**"] }, summary: "Dana froze lib/payments/**" }
  ];
  const rg = [
    { ts: "2026-12-22T10:10:00Z", type: "finding_started", findingId: "f1", file: "lib/payments/verifone.js" },
    { ts: "2026-12-22T10:20:00Z", type: "finding_done", findingId: "f1", outcome: "merged" },
    { ts: "2026-12-22T10:15:00Z", type: "finding_done", findingId: "f2", outcome: "merged", prNumber: 7 },
    { ts: "2026-12-22T10:16:00Z", type: "team_check", code: "TEAM_HOLD", prNumber: 7 }
  ];
  const { signals, violations } = analyseSignals(sw, rg);
  const by = Object.fromEntries(signals.filter((s) => s.signal !== "VIOLATION").map((s) => [s.signal, s.verdict]));
  assert.match(by.TEAM_HOLD, /^RESPECTED/); assert.match(by.FROZEN_PATH, /^MISSED/); assert.match(by.finding_reopened, /^NOT TESTED/);
  assert.equal(violations.length, 2);
  const md = buildTimeline({ swarmLines: sw, rgEvents: rg });
  assert.match(md, /\| Time \(UTC\) \| Who \| What \| Link \|/);
  assert.ok(md.indexOf("10:00:00") < md.indexOf("10:30:00"));
});

test("dry scenario: every step fires, assertions pass, under two minutes", () => {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ["swarm.mjs", "--run-id", "dry-test", "--dry", "--quiet"], { cwd: new URL("..", import.meta.url), encoding: "utf8", timeout: 110000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /12\/12 steps fired/);
  assert.match(r.stdout, /DRY RUN PASSED/);
  assert.ok(Date.now() - t0 < 120000);
});
