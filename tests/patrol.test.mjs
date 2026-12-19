// Patrol mode: the pure dedupe helpers, then the orchestrator with a fake adapter, clock and sleeper.
// No git, no real tests of a target, no real sleeping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findingSig, knownFrom, patrolCycleStats, remainingSleepMs, selectNew } from "../src/patrol.mjs";
import { buildConfig, parseArgs } from "../src/config.mjs";
import { createLog, readLog } from "../src/log.mjs";
import { runOrchestrator, STEPS } from "../src/orchestrator.mjs";

const finding = (id, line, file = "lib/a.mjs") => ({ id, ruleKey: "js:S1", file, line, message: `problem ${id}` });
const A = finding("A", 3);
const A_REKEYED = finding("A2", 3);
const B = finding("B", 9);

// ------------------------------------------------------------------ pure helpers

test("selectNew drops a finding whose id is known", () => {
  const known = knownFrom([{ type: "finding_done", findingId: "A", line: 7 }]);
  assert.deepEqual(selectNew([A, B], known), [B]);
});

test("selectNew drops a re-keyed finding with the same rule, file and line", () => {
  // `line` on a read event is its line in the log file, not the source line
  const known = knownFrom([{ type: "finding_started", findingId: "A", ruleKey: "js:S1", file: "lib/a.mjs", sourceLine: 3, line: 9 }]);
  assert.deepEqual(selectNew([A_REKEYED, B], known), [B]);
});

test("selectNew de-duplicates inside one fetched list and keeps the order", () => {
  const list = [B, A, finding("B", 20), A_REKEYED];
  assert.deepEqual(selectNew(list, knownFrom([])), [B, A]);
});

test("knownFrom does not mark initial findings that were never started", () => {
  const known = knownFrom([{ type: "finding_started", findingId: "A" }], [A, B]);
  assert.deepEqual([...known.ids], ["A"]);
  assert.deepEqual([...known.sigs], [findingSig(A)]);
  assert.deepEqual(selectNew([A_REKEYED, B], known), [B]);
});

test("remainingSleepMs: future, past and garbage", () => {
  const now = Date.parse("2026-01-01T00:00:00.000Z");
  assert.equal(remainingSleepMs("2026-01-01T00:00:15.000Z", now), 15_000);
  assert.equal(remainingSleepMs("2025-12-31T23:59:00.000Z", now), 0);
  assert.equal(remainingSleepMs("not a date", now), 0);
  assert.equal(remainingSleepMs(undefined, now), 0);
});

test("patrolCycleStats reads only patrol_cycle events", () => {
  const events = [
    { type: "patrol_idle", cycle: 1 },
    { type: "patrol_cycle", cycle: 1, fetched: 3, newFindings: 1, findingIds: ["B"] },
    { type: "patrol_cycle_done", cycle: 1, fetched: 3, newFindings: 1 }
  ];
  assert.deepEqual(patrolCycleStats(events), [{ cycle: 1, fetched: 3, newFindings: 1 }]);
});

test("--patrol-minutes may be fractional and must be a finite number, 0 or more", () => {
  assert.equal(buildConfig().patrolIntervalMs, 0);
  assert.equal(buildConfig(parseArgs(["--patrol-minutes", "0.05"])).patrolIntervalMs, 3000);
  for (const bad of ["-1", "abc", "Infinity"]) assert.throws(() => buildConfig({ "patrol-minutes": bad }), /patrolIntervalMs/);
});

// ------------------------------------------------------------------ orchestrator

class Kill extends Error {}

// The first fetch returns `initial`, every later one `later`. The attack test passes on the base code,
// so each finding ends as could_not_prove without a fix, a push or a SonarQube call.
function fakeAdapter({ initial, later, onList }) {
  const adapter = {
    kind: "fake",
    listCalls: 0,
    async listFindings() {
      adapter.listCalls += 1;
      onList?.(adapter.listCalls);
      return structuredClone(adapter.listCalls === 1 ? initial : later);
    },
    async baselineOldSuite() { return { status: "pass", tests: 1, pass: 1, failedTests: [] }; },
    async prepare(f) { return { worktree: `wt-${f.id}`, branch: `b-${f.id}`, baseSha: "base" }; },
    async writeRed(f) { return { testPath: `tests/${f.id}.test.mjs`, redSha: "red", modelRequests: 1 }; },
    async runAttack() { return { status: "pass", failedTests: [] }; }
  };
  return adapter;
}

function harness(t, { patrolIntervalMs = 10_000, wallClockMs = 25_000, maxFindings = 10 } = {}) {
  const runsDir = mkdtempSync(join(tmpdir(), "rg-patrol-"));
  t.after(() => rmSync(runsDir, { recursive: true, force: true }));
  const config = buildConfig(
    { "run-id": "p", "runs-dir": runsDir },
    { patrolIntervalMs, heartbeatMs: 600_000, stepRetries: 1, limits: { wallClockMs, maxFindings } }
  );
  const logFile = join(config.runDir, "run.jsonl");
  const h = {
    clock: Date.parse("2026-01-01T00:00:00.000Z"),
    slept: 0,
    processes: 0,
    now: () => h.clock,
    async sleep(ms) {
      h.slept += ms;
      h.clock += ms;
      assert.ok(h.slept <= 10 * wallClockMs, "the patrol did not stop");
    },
    // Each call stands for one process: its own pid, so the next one sees its lines as "before".
    run(adapter, { sleep = h.sleep, wrapLog = (log) => log } = {}) {
      h.processes += 1;
      const log = createLog(logFile, { runId: config.runId, pid: process.pid + h.processes, now: h.now });
      return runOrchestrator({ config, adapter, log: wrapLog(log), sleep, now: h.now });
    },
    events: (type) => readLog(logFile).events.filter((e) => !type || e.type === type)
  };
  return h;
}

test("patrol processes only new findings and keeps patrolling when there are none", async (t) => {
  const h = harness(t);
  const result = await h.run(fakeAdapter({ initial: [A], later: [A, A_REKEYED, B] }));

  assert.deepEqual(h.events("finding_started").map((e) => e.findingId), ["A", "B"]);
  assert.deepEqual(h.events("patrol_cycle").map((e) => [e.cycle, e.fetched, e.newFindings, e.findingIds]), [[1, 3, 1, ["B"]], [2, 3, 0, []]]);
  assert.deepEqual(h.events("patrol_cycle_done").map((e) => e.cycle), [1, 2]);
  assert.deepEqual(h.events("patrol_idle").map((e) => [e.cycle, e.processed]), [[1, 1], [2, 2], [3, 2]]);
  assert.equal(result.counts.could_not_prove, 2);
  assert.equal(result.patrolCycles, 2);
});

test("a restart during the sleep waits only for the time that is left", async (t) => {
  const h = harness(t, { patrolIntervalMs: 40_000, wallClockMs: 45_000 });
  let sleptAtFetch = null;
  const adapter = fakeAdapter({ initial: [A], later: [A], onList: (call) => { if (call === 2) sleptAtFetch = h.slept; } });
  await assert.rejects(h.run(adapter, { sleep: async () => { throw new Kill(); } }), Kill);

  h.clock += 25_000;
  await h.run(adapter);

  assert.ok(sleptAtFetch > 0 && sleptAtFetch <= 15_500, `slept ${sleptAtFetch} ms`);
  assert.equal(h.events("patrol_idle").filter((e) => e.cycle === 1).length, 1);
  assert.equal(h.events("run_resumed").length, 1);
  assert.equal(h.events("patrol_cycle_done").length, 1);
});

test("the wall clock ends the patrol", async (t) => {
  const h = harness(t, { wallClockMs: 35_000 });
  const result = await h.run(fakeAdapter({ initial: [A], later: [A] }));

  const finished = h.events().at(-1);
  assert.equal(finished.type, "run_finished");
  assert.deepEqual(finished.stopped, { limit: "wallClockMs", value: 35_000 });
  assert.equal(finished.patrolCycles, 3);
  assert.equal(result.stopped.limit, "wallClockMs");
  assert.equal(h.events("limit_reached").filter((e) => e.limit === "wallClockMs").length, 1);
  assert.equal(h.events("patrol_cycle_done").length, 3);
  assert.equal(h.slept, 35_000);
});

test("a finding finished in a patrol cycle is not repeated after a restart", async (t) => {
  const h = harness(t, { wallClockMs: 15_000 });
  const adapter = fakeAdapter({ initial: [A], later: [A, B] });
  const killAtCycleEnd = (log) => ({
    ...log,
    emit(type, fields) {
      if (type === "patrol_cycle_done") throw new Kill();
      return log.emit(type, fields);
    }
  });
  await assert.rejects(h.run(adapter, { wrapLog: killAtCycleEnd }), Kill);
  const result = await h.run(adapter);

  for (const step of STEPS) {
    assert.equal(h.events("step_started").filter((e) => e.findingId === "B" && e.step === step).length, 1, step);
  }
  assert.equal(adapter.listCalls, 2, "the ledgered patrol fetch is not fetched again");
  assert.equal(h.events("patrol_cycle").length, 1);
  assert.equal(h.events("patrol_cycle_done").length, 1);
  assert.equal(result.counts.could_not_prove, 2);
});

test("maxFindings stops the patrol before it starts one finding too many", async (t) => {
  const h = harness(t, { maxFindings: 1 });
  const result = await h.run(fakeAdapter({ initial: [A], later: [A, B] }));

  assert.equal(result.stopped.limit, "maxFindings");
  assert.deepEqual(h.events("finding_started").map((e) => e.findingId), ["A"]);
  assert.ok(h.events("limit_reached").some((e) => e.limit === "maxFindings"));
});

test("patrolIntervalMs 0 finishes as soon as the queue is drained", async (t) => {
  const h = harness(t, { patrolIntervalMs: 0 });
  const adapter = fakeAdapter({ initial: [A], later: [A, B] });
  const result = await h.run(adapter);

  assert.equal(result.stopped, null);
  assert.equal(adapter.listCalls, 1);
  assert.equal(h.slept, 0);
  assert.equal(h.events("patrol_idle").length, 0);
  assert.equal(h.events().at(-1).type, "run_finished");
});
