// Fails if the real API key text appears in any file under the swarm folder (never prints the key).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadKeys } from "../lib/env.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const keys = Object.values(loadKeys()).filter((k) => k && k.length > 8);
const hits = [];
(function walk(d) {
  for (const n of readdirSync(d)) {
    if (n === ".git" || n === "node_modules") continue;
    const p = join(d, n);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    const t = readFileSync(p, "utf8");
    if (keys.some((k) => t.includes(k))) hits.push(p);
  }
})(root);
console.log(hits.length ? `KEY FOUND in: ${hits.join(", ")}` : `no key text in any file under swarm/ (checked ${keys.length} key values)`);
process.exit(hits.length ? 1 : 0);
