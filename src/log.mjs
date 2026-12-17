// Run log: one JSON object per line, appended and flushed synchronously, so a hard kill loses at most
// the line being written. The report is built from this file and nothing else.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export function createLog(file, { runId, pid = process.pid, now = () => Date.now() } = {}) {
  mkdirSync(dirname(file), { recursive: true });
  return {
    file,
    runId,
    emit(type, fields = {}) {
      const event = { ts: new Date(now()).toISOString(), runId, pid, type, ...fields };
      appendFileSync(file, `${JSON.stringify(event)}\n`);
      return event;
    }
  };
}

// Returns events with their 1-based line number in the file ("line"), so the report can cite them.
// A final line cut off by a kill is skipped and counted, never guessed at.
export function readLog(file) {
  if (!existsSync(file)) return { events: [], torn: 0 };
  const lines = readFileSync(file, "utf8").split("\n");
  const events = [];
  let torn = 0;
  lines.forEach((text, i) => {
    if (text.trim() === "") return;
    try {
      const e = JSON.parse(text);
      events.push({ ...e, line: i + 1 });
    } catch {
      torn += 1;
    }
  });
  return { events, torn };
}

// What the log says about work that was in flight. A step with step_started and no matching finish is
// a step a previous process never completed.
export function summariseState(events) {
  const open = new Map(); // key -> start event
  const attempts = new Map(); // key -> number of step_started
  const doneFindings = new Set();
  let last = null;
  for (const e of events) {
    last = e;
    const key = e.findingId !== undefined ? `${e.findingId}::${e.step}` : null;
    if (e.type === "step_started" && key) {
      open.set(key, e);
      attempts.set(key, (attempts.get(key) ?? 0) + 1);
    } else if ((e.type === "step_finished" || e.type === "step_failed" || e.type === "step_replayed") && key) {
      open.delete(key);
    } else if (e.type === "finding_done" && e.findingId !== undefined) {
      doneFindings.add(e.findingId);
    }
  }
  return { interrupted: [...open.values()], attempts, doneFindings, lastEvent: last };
}
