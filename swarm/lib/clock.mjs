// Real clock (optionally sped up) and a fake clock that jumps to the next timer when everything is idle.
export function createRealClock({ speed = 1, startMs = Date.now() } = {}) {
  const realStart = Date.now();
  const clock = {
    kind: "real", speed, startMs,
    now: () => startMs + (Date.now() - realStart) * speed,
    elapsedMin: () => ((Date.now() - realStart) * speed) / 60000,
    nowIso: () => new Date(Date.now()).toISOString(), // log lines carry real wall time
    sleepUntil(virtualMs, signal) { return clock.sleep(virtualMs - clock.now(), signal); },
    sleep(virtualMs, signal) {
      return new Promise((resolve) => {
        const t = setTimeout(done, Math.max(0, virtualMs / speed));
        function done() { signal?.removeEventListener("abort", done); clearTimeout(t); resolve(); }
        signal?.addEventListener("abort", done, { once: true });
      });
    },
    busy: 0, async track(fn) { return fn(); }
  };
  return clock;
}

export function createFakeClock({ startMs = Date.parse("2026-12-22T12:00:00Z") } = {}) {
  let t = startMs;
  const timers = [];
  let scheduled = false;
  const clock = {
    kind: "fake", startMs, busy: 0,
    now: () => t,
    elapsedMin: () => (t - startMs) / 60000,
    nowIso: () => new Date(t).toISOString(),
    sleepUntil(ms) { return new Promise((resolve) => { timers.push({ at: ms, resolve }); schedule(); }); },
    sleep(ms) { return clock.sleepUntil(t + Math.max(0, ms)); },
    async track(fn) { clock.busy++; try { return await fn(); } finally { clock.busy--; } }
  };
  function schedule() { if (!scheduled) { scheduled = true; setImmediate(pump); } }
  function pump() {
    scheduled = false;
    if (clock.busy > 0) { scheduled = true; setTimeout(pump, 15); return; }
    if (!timers.length) return;
    timers.sort((a, b) => a.at - b.at);
    const next = timers.shift();
    if (next.at > t) t = next.at;
    next.resolve();
    schedule();
  }
  return clock;
}
