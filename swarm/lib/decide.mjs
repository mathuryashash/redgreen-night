// Decision engine: build prompt, call model (or the fake), parse and validate JSON, one repair try, scripted fallback.
import { chat, extractJson, sha256 } from "./llm.mjs";
import { systemPrompt, userPrompt, KINDS, fallbackAction, stepCheck } from "./tasks.mjs";
import { REPO } from "./guard.mjs";

export function createDecider({ cfg, personas, keys, executor, log, clock, fakeModel = null, stats = { modelCalls: 0, fallbacks: 0 }, fetchImpl = fetch, sleep }) {
  async function callModel(personaName, messages, kind, data) {
    stats.modelCalls++;
    if (fakeModel) return clock.track(async () => ({ text: await fakeModel(personaName, kind, data, messages), usage: { prompt_tokens: 0, completion_tokens: 0, fake: true }, provider: "fake", model: "fake-model", latencyMs: 1, errors: [] }));
    return clock.track(() => chat({ models: personas[personaName].models, providers: cfg.providers, keys, messages, cfg: cfg.model, fetchImpl, sleep }));
  }

  /** Plan only: returns { action (validated, normalized) | null, source, ... } and logs decision lines. */
  async function plan(personaName, kind, data, { stepId = null, snapshotText = "", allowedOverride = null } = {}) {
    const persona = personas[personaName];
    const spec = KINDS[kind];
    const allowed = allowedOverride ?? (spec.allowed ?? spec.allowedFor(persona));
    const messages = [
      { role: "system", content: systemPrompt(personaName, persona, allowed, REPO) },
      { role: "user", content: userPrompt(kind, data, snapshotText) }
    ];
    let lastErrors = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      const promptSha = sha256(messages);
      let res;
      try { res = await callModel(personaName, messages, kind, data); }
      catch (e) {
        log.write({ kind: "decision", persona: personaName, stepId, taskKind: kind, attempt, source: "llm", promptSha256: promptSha, error: `model call failed: ${e.message}`, modelErrors: e.errors ?? [] });
        break; // models exhausted: go to the fallback
      }
      const parsed = extractJson(res.text);
      const base = { kind: "decision", persona: personaName, stepId, taskKind: kind, attempt, source: "llm", provider: res.provider, model: res.model, latencyMs: res.latencyMs, usage: res.usage, promptSha256: promptSha, modelAttempts: res.errors?.length ? res.errors : undefined };
      if (!parsed) {
        lastErrors = ["reply was not a JSON object"];
        log.write({ ...base, decided: null, raw: String(res.text).slice(0, 600), validation: { ok: false, errors: lastErrors } });
      } else {
        const v = await executor.validate(personaName, parsed, { source: "llm", allowed });
        let errors = v.ok ? [] : v.errors;
        if (v.ok) { const sc = stepCheck(kind, v.action); if (sc) errors = [sc]; }
        log.write({ ...base, decided: parsed, validation: { ok: errors.length === 0, errors } });
        if (errors.length === 0) return { action: parsed, source: "llm", provider: res.provider, model: res.model };
        lastErrors = errors;
      }
      messages.push({ role: "assistant", content: String(res.text).slice(0, 1500) });
      messages.push({ role: "user", content: `That action was rejected: ${lastErrors.join("; ")}. Reply again with one corrected JSON object only.` });
    }
    // fallback
    stats.fallbacks++;
    const fb = fallbackAction(kind, data);
    const v = await executor.validate(personaName, fb, { source: "fallback", allowed });
    let errors = v.ok ? [] : v.errors;
    if (v.ok) { const sc = stepCheck(kind, v.action); if (sc) errors = [sc]; }
    log.write({ kind: "decision", persona: personaName, stepId, taskKind: kind, attempt: 3, source: "fallback", provider: null, model: null, decided: fb, reason: lastErrors.join("; ") || "model unavailable", validation: { ok: errors.length === 0, errors } });
    return errors.length === 0 ? { action: fb, source: "fallback" } : { action: null, source: "fallback", errors };
  }

  /** Plan then execute. */
  async function decide(personaName, kind, data, opts = {}) {
    const p = await plan(personaName, kind, data, opts);
    if (!p.action) return { ok: false, errors: p.errors ?? ["no valid action"], stage: "plan" };
    const r = await executor.run(personaName, p.action, { source: p.source === "fallback" ? "fallback" : "llm", allowed: opts.allowedOverride ?? KINDS[kind].allowed ?? KINDS[kind].allowedFor(personas[personaName]), stepId: opts.stepId });
    return { ...r, decisionSource: p.source };
  }
  return { plan, decide, stats };
}
