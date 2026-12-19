import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReport } from "../src/report.mjs";

const E = (line, type, fields = {}) => ({ line, ts: new Date(Date.UTC(2026, 11, 18, 1, 0, line)).toISOString(), runId: "r", pid: 1, type, ...fields });
const START = E(1, "run_started", { mode: "dry-run", projectKey: "k" });
const idle = (line, cycle) => E(line, "patrol_idle", { cycle, intervalMs: 600_000, sleepUntil: E(line, "x").ts });
const cycleEvent = (line, type, cycle, fetched, findingIds) => E(line, type, { cycle, fetched, newFindings: findingIds.length, findingIds });

// The text of the patrol section only, so a citation elsewhere in the report cannot satisfy an assertion.
const section = (md) => md.split("## Patrol cycles")[1]?.split("\n## ")[0] ?? "";

test("patrol report: completed cycles, interval, new findings, table and wall clock stop, all cited", () => {
  const md = buildReport([
    START,
    idle(2, 1),
    cycleEvent(3, "patrol_cycle", 1, 5, ["a", "b"]),
    cycleEvent(4, "patrol_cycle_done", 1, 5, ["a", "b"]),
    idle(5, 2),
    cycleEvent(6, "patrol_cycle", 2, 7, ["c"]),
    cycleEvent(7, "patrol_cycle_done", 2, 7, ["c"]),
    idle(8, 3),
    E(9, "run_finished", { counts: {}, stopped: { limit: "wallClockMs", value: 25_200_000 }, elapsedMs: 25_200_000 })
  ]);
  assert.ok(md.indexOf("## In one glance") < md.indexOf("## Patrol cycles"));
  assert.ok(md.indexOf("## Patrol cycles") < md.indexOf("## Fixed"));
  const s = section(md);
  assert.ok(s.includes("- Patrol cycles completed: 2 [L7]"), s);
  assert.ok(s.includes("- Interval: 10.0 min [L8]"), s);
  assert.ok(s.includes("- New findings found by patrol: 3 [L6]"), s);
  assert.ok(s.includes("| Cycle | Fetched | New findings | Log line |"), s);
  assert.ok(s.includes("| 1 | 5 | 2 | [L3] |"), s);
  assert.ok(s.includes("| 2 | 7 | 1 | [L6] |"), s);
  assert.ok(s.includes("Stopped cleanly at the wall clock limit. [L9]"), s);
  assert.ok(!s.includes("interrupted"), s);
  assert.ok(!md.includes("\u2014"));
});

test("patrol report: a restart during the sleep is named, a restart during the fetch is not", () => {
  const resumed = (line) => E(line, "run_resumed", { pid: 2, previousPid: 1, lastEventAt: E(line - 1, "x").ts, interrupted: [] });
  const asleep = section(buildReport([START, idle(2, 1), resumed(3), cycleEvent(4, "patrol_cycle", 1, 3, [])]));
  assert.ok(asleep.includes("cycle 1 was interrupted while sleeping; resumed with the remaining time [L2] [L3]"), asleep);

  const fetching = section(buildReport([
    START,
    idle(2, 1),
    E(3, "step_started", { findingId: "_patrol", step: "fetch_1", attempt: 1 }),
    resumed(4),
    cycleEvent(5, "patrol_cycle", 1, 3, [])
  ]));
  assert.ok(!fetching.includes("interrupted while sleeping"), fetching);
});

test("patrol report: a log without patrol events has no Patrol cycles section", () => {
  const md = buildReport([START, E(2, "run_finished", { counts: {}, stopped: { limit: "wallClockMs", value: 1 }, elapsedMs: 1 })]);
  assert.ok(!md.includes("Patrol cycles"));
  assert.ok(!md.includes("Stopped cleanly"));
});
