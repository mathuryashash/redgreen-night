// SonarQube Cloud helpers. URL builders and the classifier are pure. The client takes an injected
// fetch so tests never touch the network. Public projects need no token for these GET calls.

export const SONAR_BASE = "https://sonarcloud.io";

export function issuesUrl({ projectKey, base = SONAR_BASE, branch = "main", page = 1, pageSize = 100 }) {
  const q = new URLSearchParams({
    componentKeys: projectKey, branch, resolved: "false", types: "VULNERABILITY", ps: String(pageSize), p: String(page)
  });
  return `${base}/api/issues/search?${q}`;
}

export function pullRequestListUrl({ projectKey, base = SONAR_BASE }) {
  return `${base}/api/project_pull_requests/list?${new URLSearchParams({ project: projectKey })}`;
}

export function projectStatusUrl({ projectKey, pullRequest, base = SONAR_BASE }) {
  return `${base}/api/qualitygates/project_status?${new URLSearchParams({ projectKey, pullRequest: String(pullRequest) })}`;
}

// Raw Sonar issue to the small task shape the orchestrator uses.
export function issueToFinding(issue) {
  return {
    id: String(issue.key),
    ruleKey: issue.rule,
    file: String(issue.component ?? "").split(":").slice(1).join(":"),
    line: issue.line ?? null,
    message: issue.message,
    severity: issue.severity
  };
}

// Decide what SonarQube Cloud has said about one exact commit.
// input: { headSha, pullRequest, projectStatus, timedOut }
//   pullRequest: the entry from api/project_pull_requests/list for our PR, or null/undefined
//   projectStatus: body of api/qualitygates/project_status?pullRequest=N, or null/undefined
//   timedOut: true when the caller has stopped waiting
// Returns { state, detail } with state in ok | error | missing | stale | pending | timeout.
// Only "ok" can lead to a merge.
export function classifySonar(input) {
  if (input === null || typeof input !== "object" || typeof input.headSha !== "string" || input.headSha.length < 7) {
    return { state: "missing", detail: "no head SHA to compare against" };
  }
  const { headSha, pullRequest, projectStatus, timedOut } = input;
  // Still waiting: pending. Out of time: "missing" when there is nothing to judge, "timeout" when an entry
  // for this commit exists but its verdict never arrived. Neither is a pass.
  const waitingOutcome = (timeoutState, detail) => (timedOut ? { state: timeoutState, detail } : { state: "pending", detail });

  if (!pullRequest || typeof pullRequest !== "object") {
    return timedOut ? { state: "missing", detail: "no pull request analysis found before the time limit" } : { state: "pending", detail: "no pull request entry yet" };
  }
  const analysedSha = pullRequest.commit?.sha;
  if (typeof analysedSha !== "string" || analysedSha.length === 0) {
    return waitingOutcome("missing", "pull request entry has no commit SHA");
  }
  if (!sameSha(analysedSha, headSha)) {
    // An analysis of an older commit is never a pass. While still waiting it may catch up.
    return timedOut
      ? { state: "stale", detail: `analysed ${analysedSha.slice(0, 7)}, head is ${headSha.slice(0, 7)}` }
      : { state: "pending", detail: `analysis is for ${analysedSha.slice(0, 7)}, waiting for ${headSha.slice(0, 7)}` };
  }
  if (!projectStatus || typeof projectStatus !== "object" || Array.isArray(projectStatus.errors) || !projectStatus.projectStatus) {
    return waitingOutcome("timeout", "quality gate status not available for this pull request");
  }
  const status = projectStatus.projectStatus.status;
  if (status === "OK") {
    // The list entry carries its own copy of the gate result. If it says anything but OK, do not trust the pass.
    const listed = pullRequest.status?.qualityGateStatus;
    if (listed !== undefined && listed !== "OK") return { state: "error", detail: `list says ${listed}, status says OK` };
    return { state: "ok", detail: `OK for ${headSha.slice(0, 7)}` };
  }
  if (status === "ERROR") return { state: "error", detail: failedConditions(projectStatus.projectStatus) };
  return waitingOutcome("timeout", `unexpected gate status ${JSON.stringify(status)}`);
}

const sameSha = (a, b) => a.toLowerCase() === b.toLowerCase();

function failedConditions(ps) {
  const failed = (ps.conditions ?? []).filter((c) => c.status === "ERROR").map((c) => c.metricKey);
  return failed.length ? `failed conditions: ${failed.join(", ")}` : "gate status ERROR";
}

// Thin client. fetchImpl is globalThis.fetch in production and a fake in tests.
export function createSonarClient({ projectKey, base = SONAR_BASE, token, fetchImpl = globalThis.fetch }) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  async function getJson(url) {
    const res = await fetchImpl(url, { headers });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* keep null */ }
    return { ok: res.ok, httpStatus: res.status, body };
  }
  return {
    async fetchFindings({ branch = "main", maxPages = 5 } = {}) {
      const out = [];
      for (let page = 1; page <= maxPages; page += 1) {
        const r = await getJson(issuesUrl({ projectKey, base, branch, page }));
        if (!r.ok || !Array.isArray(r.body?.issues)) throw new Error(`issues/search failed: HTTP ${r.httpStatus}`);
        out.push(...r.body.issues.map(issueToFinding));
        if (page * 100 >= (r.body.total ?? 0)) break;
      }
      return out;
    },
    async snapshot({ pullNumber, headSha }) {
      const list = await getJson(pullRequestListUrl({ projectKey, base }));
      const entry = (list.body?.pullRequests ?? []).find((p) => String(p.key) === String(pullNumber)) ?? null;
      const status = entry ? await getJson(projectStatusUrl({ projectKey, base, pullRequest: pullNumber })) : { body: null };
      return { headSha, pullRequest: entry, projectStatus: status.body };
    }
  };
}
