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
// `reopen` is a set of finding ids that come back after a merge: they skip the same-signature drop and are processed.
export function selectNew(fetched, known, reopen = new Set()) {
  const ids = new Set(known.ids);
  const sigs = new Set(known.sigs);
  return fetched.filter((f) => {
    const sig = findingSig(f);
    if (ids.has(f.id) || (sigs.has(sig) && !reopen.has(f.id))) return false;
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

// ---- reopened findings
// A finding that was merged earlier and shows up again: same rule and file, a line within `window` lines of the
// merged one, under an id this run has never worked on (SonarQube gives a recurrence a new key). A finding whose id
// was already worked on is not a recurrence, it is a stale listing, and stays ignored.
export function mergedFindings(events = []) {
  const started = new Map();
  for (const e of events) if (e.type === "finding_started" && !started.has(e.findingId)) started.set(e.findingId, e);
  const out = [];
  for (const e of events) {
    if (e.type !== "finding_done" || e.outcome !== "merged") continue;
    const s = started.get(e.findingId);
    if (s) out.push({ findingId: e.findingId, ruleKey: s.ruleKey, file: s.file, sourceLine: s.sourceLine ?? null, pullNumber: e.pullNumber ?? null, prUrl: e.prUrl ?? null });
  }
  return out;
}

export function reopenedFindings(fetched, events, known, window = 3) {
  const merged = mergedFindings(events);
  const out = [];
  for (const f of fetched) {
    if (known.ids.has(f.id)) continue;
    const line = f.line ?? f.sourceLine ?? null;
    const hit = merged.find((m) => m.ruleKey === f.ruleKey && m.file === f.file && (m.sourceLine === line || (Number.isFinite(m.sourceLine) && Number.isFinite(line) && Math.abs(m.sourceLine - line) <= window)));
    if (hit) out.push({ finding: f, earlier: hit });
  }
  return out;
}
