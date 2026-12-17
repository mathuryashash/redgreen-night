import { test } from "node:test";
import assert from "node:assert/strict";
import { classifySonar, createSonarClient, issueToFinding, issuesUrl, projectStatusUrl, pullRequestListUrl } from "../src/sonar.mjs";

const SHA = "c".repeat(40);

test("url builders", () => {
  assert.match(issuesUrl({ projectKey: "o_r" }), /api\/issues\/search\?componentKeys=o_r&branch=main&resolved=false&types=VULNERABILITY/);
  assert.equal(pullRequestListUrl({ projectKey: "o_r" }), "https://sonarcloud.io/api/project_pull_requests/list?project=o_r");
  assert.equal(projectStatusUrl({ projectKey: "o_r", pullRequest: 4 }), "https://sonarcloud.io/api/qualitygates/project_status?projectKey=o_r&pullRequest=4");
});

test("issueToFinding strips the project key from the component", () => {
  const f = issueToFinding({ key: "AX1", rule: "javascript:S2083", component: "o_r:lib/files.js", line: 9, message: "m", severity: "BLOCKER" });
  assert.deepEqual(f, { id: "AX1", ruleKey: "javascript:S2083", file: "lib/files.js", line: 9, message: "m", severity: "BLOCKER" });
});

test("classify: ok only when sha matches and gate is OK", () => {
  const r = classifySonar({ headSha: SHA, pullRequest: { commit: { sha: SHA }, status: { qualityGateStatus: "OK" } }, projectStatus: { projectStatus: { status: "OK" } } });
  assert.equal(r.state, "ok");
});
test("classify: garbage input is missing", () => {
  assert.equal(classifySonar(null).state, "missing");
  assert.equal(classifySonar({}).state, "missing");
  assert.equal(classifySonar({ headSha: "abc" }).state, "missing");
});
test("classify: no entry while waiting is pending, after timeout is missing", () => {
  assert.equal(classifySonar({ headSha: SHA, pullRequest: null }).state, "pending");
  assert.equal(classifySonar({ headSha: SHA, pullRequest: null, timedOut: true }).state, "missing");
});
test("classify: entry without commit sha", () => {
  assert.equal(classifySonar({ headSha: SHA, pullRequest: { key: "1" }, timedOut: true }).state, "missing");
});

test("client: snapshot reads list then status, with a fake fetch", async () => {
  const seen = [];
  const fakeFetch = async (url) => {
    seen.push(url);
    const body = url.includes("project_pull_requests")
      ? { pullRequests: [{ key: "9", commit: { sha: SHA }, status: { qualityGateStatus: "OK" } }] }
      : { projectStatus: { status: "OK" } };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const client = createSonarClient({ projectKey: "o_r", fetchImpl: fakeFetch });
  const snap = await client.snapshot({ pullNumber: 9, headSha: SHA });
  assert.equal(classifySonar(snap).state, "ok");
  assert.equal(seen.length, 2);
});
test("client: unknown PR gives no status call and a pending verdict", async () => {
  const fakeFetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ pullRequests: [] }) });
  const client = createSonarClient({ projectKey: "o_r", fetchImpl: fakeFetch });
  const snap = await client.snapshot({ pullNumber: 1, headSha: SHA });
  assert.equal(classifySonar(snap).state, "pending");
});
test("client: fetchFindings pages and maps; HTTP failure throws", async () => {
  const page = (n) => ({ ok: true, status: 200, text: async () => JSON.stringify({ total: 150, issues: Array.from({ length: n }, (_, i) => ({ key: `k${i}`, rule: "r", component: "o_r:a.js" })) }) });
  let call = 0;
  const client = createSonarClient({ projectKey: "o_r", fetchImpl: async () => page(call++ === 0 ? 100 : 50) });
  assert.equal((await client.fetchFindings()).length, 150);
  const bad = createSonarClient({ projectKey: "o_r", fetchImpl: async () => ({ ok: false, status: 503, text: async () => "no" }) });
  await assert.rejects(bad.fetchFindings(), /HTTP 503/);
});
