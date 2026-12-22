// OpenAI-compatible chat client with timeout, retry with backoff, model fallback list, and JSON extraction.
import { createHash } from "node:crypto";

export const sha256 = (s) => createHash("sha256").update(typeof s === "string" ? s : JSON.stringify(s)).digest("hex");

export function extractJson(text) {
  if (!text) return null;
  let t = String(text).replace(/<think>[\s\S]*?<\/think>/gi, "");
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fence) t = fence[1];
  for (let start = t.indexOf("{"); start !== -1; start = t.indexOf("{", start + 1)) {
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < t.length; i++) {
      const c = t[i];
      if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        try { return JSON.parse(t.slice(start, i + 1)); } catch { break; }
      }
    }
  }
  return null;
}

/**
 * models: [{provider, model}], providers: config providers, keys: {ENV_NAME: key}
 * Returns { text, usage, provider, model, latencyMs, attempts, errors[] } or throws Error with .errors.
 */
export async function chat({ models, providers, keys, messages, cfg, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onAttempt }) {
  const errors = [];
  let attempts = 0;
  for (const m of models) {
    const p = providers[m.provider];
    const key = p && keys[p.keyEnv];
    if (!p || !key) { errors.push({ provider: m.provider, model: m.model, error: p ? "no key for provider (skipped)" : "unknown provider" }); continue; }
    for (let r = 0; r <= cfg.retriesPerModel; r++) {
      attempts++;
      const t0 = Date.now();
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs);
      try {
        const res = await fetchImpl(`${p.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({ model: m.model, messages, max_tokens: cfg.maxTokens, temperature: cfg.temperature, stream: false }),
          signal: ctl.signal
        });
        const bodyText = await res.text();
        if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}: ${bodyText.slice(0, 200).replace(key, "[REDACTED]")}`), { status: res.status });
        const body = JSON.parse(bodyText);
        const msg = body.choices?.[0]?.message ?? {};
        const text = (msg.content || msg.reasoning_content || msg.reasoning || "").toString();
        if (!text.trim()) throw new Error("empty completion");
        const out = { text, usage: body.usage ?? null, provider: m.provider, model: m.model, latencyMs: Date.now() - t0, attempts, errors };
        onAttempt?.({ ok: true, ...out });
        return out;
      } catch (e) {
        const msg = e.name === "AbortError" ? `timeout after ${cfg.timeoutMs} ms` : String(e.message || e);
        errors.push({ provider: m.provider, model: m.model, attempt: r + 1, error: msg.slice(0, 300), latencyMs: Date.now() - t0 });
        onAttempt?.({ ok: false, provider: m.provider, model: m.model, error: msg.slice(0, 300) });
        // 4xx other than 429, or a full timeout: this model will not answer in time, go to the next one
        const retryable = e.name !== "AbortError" && (!e.status || e.status === 429 || e.status >= 500);
        if (!retryable) break;
        if (r < cfg.retriesPerModel) await sleep(cfg.backoffMs * 2 ** r);
      } finally { clearTimeout(timer); }
    }
  }
  throw Object.assign(new Error("all models failed"), { errors });
}
