// Key loading and secret redaction. Keys are read, never printed, never logged.
import { readFileSync, existsSync } from "node:fs";

export const HERMES_ENV = "C:/Users/yashash mathur/AppData/Local/hermes/.env";

export function parseEnvText(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(NVIDIA_API_KEY|GROQ_API_KEY)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

export function loadKeys(env = process.env, envFile = HERMES_ENV) {
  const keys = { NVIDIA_API_KEY: env.NVIDIA_API_KEY || "", GROQ_API_KEY: env.GROQ_API_KEY || "" };
  if ((!keys.NVIDIA_API_KEY || !keys.GROQ_API_KEY) && existsSync(envFile)) {
    const f = parseEnvText(readFileSync(envFile, "utf8"));
    for (const k of Object.keys(keys)) if (!keys[k] && f[k]) keys[k] = f[k];
  }
  return keys;
}

const SECRET_PATTERNS = [
  /nvap[i]-[A-Za-z0-9_\-]{10,}/g,
  /gs[k]_[A-Za-z0-9]{10,}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /github[_]pat_[A-Za-z0-9_]{20,}/g,
  /Bearer\s+[A-Za-z0-9._\-]{16,}/g
];

export function hasSecret(text) {
  return SECRET_PATTERNS.some((re) => { re.lastIndex = 0; return re.test(String(text)); });
}

export function redact(value, extraSecrets = []) {
  let s = typeof value === "string" ? value : JSON.stringify(value);
  if (s === undefined) return s;
  for (const re of SECRET_PATTERNS) s = s.replace(re, "[REDACTED]");
  for (const x of extraSecrets) if (x && x.length > 8) s = s.split(x).join("[REDACTED]");
  return s;
}

export function redactDeep(v, extra = []) {
  if (v === null || v === undefined) return v;
  if (typeof v === "string") return redact(v, extra);
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, extra));
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactDeep(x, extra)]));
  return v;
}
