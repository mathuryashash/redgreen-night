// Patrol mode helpers. Pure functions only: no file access, no network, no clock.

// A finding is "the same problem" when rule, file and line match, even if the scanner gave it a new id.
export const findingSig = (f) => `${f.ruleKey}|${f.file}|${f.line ?? f.sourceLine ?? ""}`;

// What this run has already worked on. Initial findings only count once they were started, so the ones
// cut off by maxFindings stay unknown.
export function knownFrom(events = [], initialFindings = []) {
  const ids = new Set();
  const sigs = new Set();
  for (const e of events) {
    if (e.type !== "finding_started" && e.type !== "finding_done") continue;
    if (e.findingId !== undefined) ids.add(e.findingId);
    // An event keeps the source line as sourceLine. Its own `line` is the line number in the log file.
    if (e.ruleKey && e.file) sigs.add(findingSig({ ruleKey: e.ruleKey, file: e.file, sourceLine: e.sourceLine }));
  }
  for (const f of initialFindings) if (ids.has(f.id)) sigs.add(findingSig(f));
  return { ids, sigs };
}

// The fetched findings that are new by id and by signature, also against each other. Order is kept.
export function selectNew(fetched, known) {
  const ids = new Set(known.ids);
  const sigs = new Set(known.sigs);
  return fetched.filter((f) => {
    const sig = findingSig(f);
    if (ids.has(f.id) || sigs.has(sig)) return false;
    ids.add(f.id);
    sigs.add(sig);
    return true;
  });
}

export function remainingSleepMs(sleepUntilIso, nowMs) {
  const until = Date.parse(sleepUntilIso);
  return Number.isNaN(until) ? 0 : Math.max(0, until - nowMs);
}

export const patrolCycleStats = (events) =>
  events.filter((e) => e.type === "patrol_cycle").map((e) => ({ cycle: e.cycle, fetched: e.fetched, newFindings: e.newFindings }));
