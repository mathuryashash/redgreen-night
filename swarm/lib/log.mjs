// JSONL logger. One line per decision and per executed effect. Redacts secrets on the way out.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { redactDeep } from "./env.mjs";

export function createLog(file, { nowIso = () => new Date().toISOString(), runId, onWrite, extraSecrets = [] } = {}) {
  mkdirSync(dirname(file), { recursive: true });
  const lines = [];
  return {
    file, lines,
    write(entry) {
      const line = redactDeep({ ts: nowIso(), runId, ...entry }, extraSecrets);
      appendFileSync(file, JSON.stringify(line) + "\n");
      lines.push(line);
      onWrite?.(line);
      return line;
    }
  };
}
