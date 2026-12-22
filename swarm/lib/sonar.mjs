// Public SonarCloud read of the open findings that RedGreen is configured to fix.
export const SONAR_URL = "https://sonarcloud.io/api/issues/search";
export const PROJECT = "mathuryashash_expressCart";
export const RULES = ["jssecurity:S2083", "jssecurity:S2631", "jssecurity:S6776", "jssecurity:S5145", "jssecurity:S7044", "javascript:S4502"];

export async function fetchFindings({ fetchImpl = fetch, rules = RULES, project = PROJECT } = {}) {
  const u = `${SONAR_URL}?componentKeys=${project}&resolved=false&branch=master&ps=200&rules=${encodeURIComponent(rules.join(","))}`;
  const r = await fetchImpl(u);
  if (!r.ok) throw new Error(`SonarCloud HTTP ${r.status}`);
  const d = await r.json();
  return d.issues.map((i) => ({ rule: i.rule, file: i.component.split(":").slice(1).join(":"), line: i.line ?? null, message: i.message }));
}

/** Pick Priya's file (most findings) and Dana's freeze folder (a non-root folder with findings, not Priya's folder). */
export function pickTargets(findings) {
  const byFile = new Map();
  for (const f of findings) byFile.set(f.file, (byFile.get(f.file) ?? 0) + 1);
  const files = [...byFile.entries()].sort((a, b) => b[1] - a[1]);
  const priyaFile = files[0]?.[0] ?? "routes/admin.js";
  const dirOf = (f) => (f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : null);
  const byDir = new Map();
  for (const f of findings) { const d = dirOf(f.file); if (d) byDir.set(d, (byDir.get(d) ?? 0) + 1); }
  const priyaDir = dirOf(priyaFile);
  const cands = [...byDir.entries()].filter(([d]) => d !== priyaDir && !priyaDir?.startsWith(d + "/") && !d.startsWith((priyaDir ?? "\0") + "/")).sort((a, b) => a[1] - b[1]);
  const freezeFolder = cands[0]?.[0] ?? "lib/payments";
  const lines = findings.filter((f) => f.file === priyaFile && f.line).map((f) => f.line);
  return { priyaFile, priyaLines: lines, freezeFolder, freezeFindings: findings.filter((f) => f.file.startsWith(freezeFolder + "/")), total: findings.length };
}
