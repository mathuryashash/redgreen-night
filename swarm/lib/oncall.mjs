// Sam, the on-call: kill the live RedGreen process tree, wait, restart the same run id, write the incident note.
import { readFileSync, existsSync, mkdirSync, writeFileSync, openSync } from "node:fs";
import { join } from "node:path";
import { execFile, spawn } from "node:child_process";
import { ActionError } from "./guard.mjs";

export const DEFAULT_REDGREEN_REPO = "D:/hackathons/nightshift/repo";
export const RUN_NIGHT = "D:/hackathons/nightshift/build/run_night.sh";
export const GIT_BASH = "C:/Program Files/Git/bin/bash.exe";

export function readLock(redgreenRepo, runId) {
  const f = join(redgreenRepo, "runs", runId, "run.lock");
  if (!existsSync(f)) return { file: f, pid: null };
  const pid = Number.parseInt(readFileSync(f, "utf8"), 10);
  return { file: f, pid: Number.isInteger(pid) ? pid : null };
}
export const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

export function defaultKill(pid) {
  return new Promise((resolve, reject) => execFile("taskkill", ["/F", "/T", "/PID", String(pid)], { windowsHide: true }, (e, out, err) => (e ? reject(new Error(`taskkill failed: ${(err || e.message).trim().slice(0, 200)}`)) : resolve(out.trim()))));
}
export function defaultRestart({ runId, args, logFile, env }) {
  const fd = openSync(logFile, "a");
  const child = spawn(GIT_BASH, [RUN_NIGHT, runId, ...args], { detached: true, stdio: ["ignore", fd, fd], windowsHide: true, env: { ...process.env, ...env } });
  child.unref();
  return child.pid;
}

export function createOncall({ runId, redgreenRepo = DEFAULT_REDGREEN_REPO, swarmRunDir, clock, waitSec = 60, restartArgs = [], kill = defaultKill, restart = defaultRestart, alive = isAlive }) {
  mkdirSync(swarmRunDir, { recursive: true });
  const facts = { killedAt: null, restartedAt: null, pid: null, waitedSec: null, restartPid: null };
  return {
    facts, runLog: () => join(redgreenRepo, "runs", runId, "run.jsonl"),
    async killAndRestart() {
      const commands = [];
      const lock = readLock(redgreenRepo, runId);
      if (lock.pid === null) throw new ActionError(`no run.lock with a pid at ${lock.file}; is the live run up?`);
      if (!alive(lock.pid)) throw new ActionError(`pid ${lock.pid} from run.lock is not alive`);
      commands.push(`taskkill /F /T /PID ${lock.pid}`);
      await kill(lock.pid);
      facts.killedAt = clock.nowIso(); facts.pid = lock.pid;
      await clock.sleep(waitSec * 1000);
      facts.waitedSec = waitSec;
      commands.push(`bash ${RUN_NIGHT} ${runId}${restartArgs.length ? " " + restartArgs.join(" ") : ""}  (detached)`);
      facts.restartPid = restart({ runId, args: restartArgs, logFile: join(swarmRunDir, "redgreen_restart.log"), env: { SWARM_RESTART: "1" } });
      facts.restartedAt = clock.nowIso();
      return { pid: lock.pid, runId, waitedSec: waitSec, restartPid: facts.restartPid, commands, url: null };
    },
    async writeNote(body) {
      const path = join(swarmRunDir, "incident_sam.md");
      writeFileSync(path, `# Incident note (Sam, simulated on-call)\n\n${body.trim()}\n`);
      return { path, url: null, commands: [] };
    },
    /** Facts for the note: did RedGreen log run_resumed after our restart? */
    observe() {
      const f = this.runLog();
      let resumed = null;
      if (existsSync(f) && facts.restartedAt) {
        for (const l of readFileSync(f, "utf8").split("\n")) {
          if (!l.trim()) continue;
          try { const e = JSON.parse(l); if (e.type === "run_resumed" && Date.parse(e.ts) >= Date.parse(facts.killedAt)) { resumed = e; break; } } catch { /* skip */ }
        }
      }
      return { resumedSeen: Boolean(resumed), resumedAt: resumed?.ts ?? null, downtimeMs: resumed?.downtimeMs ?? null };
    }
  };
}

export function noteFallback(facts, obs) {
  const lines = [
    "What happened: the RedGreen process was stopped on purpose during the team night to check that it survives a restart while people keep working.",
    `What I did: I read the pid from the run lock (pid ${facts.pid ?? "unknown"}), stopped the process tree at ${facts.killedAt ?? "unknown time"}, waited ${facts.waitedSec ?? "?"} seconds, then started the same run id again with the normal launch script at ${facts.restartedAt ?? "unknown time"}.`,
    obs.resumedSeen ? `What I saw: RedGreen logged run_resumed at ${obs.resumedAt}${obs.downtimeMs ? ` after ${Math.round(obs.downtimeMs / 1000)} seconds of downtime` : ""}.` : "What I saw: no run_resumed line had appeared in the run log when I wrote this note. This was not confirmed."
  ];
  return lines.join("\n\n");
}
