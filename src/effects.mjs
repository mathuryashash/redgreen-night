// Effect ledger for the live adapter: one JSON line per outside effect, keyed. Same file name and shape as the
// dry adapter's effects.jsonl. An effect is written BEFORE it is done (an intent), so a restart can tell
// "never started" from "maybe landed" and check the outside world before doing it again.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function createEffects(runDir, now = () => new Date().toISOString()) {
  const file = join(runDir, "effects.jsonl");
  const read = () => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []);
  return {
    file,
    read,
    // The latest record for a key, or null.
    find: (key) => read().findLast((e) => e.key === key) ?? null,
    record(key, data) {
      mkdirSync(runDir, { recursive: true });
      const effect = { ts: now(), key, ...data };
      appendFileSync(file, `${JSON.stringify(effect)}\n`);
      return effect;
    }
  };
}
