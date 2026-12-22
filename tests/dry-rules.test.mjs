// The dry adapter honours config.findingRules the same way the live adapter does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDryAdapter } from "../src/adapters/dry.mjs";
import { buildConfig } from "../src/config.mjs";

const log = { emit() {} };

async function findingIds(t, findingRules) {
  const runsDir = mkdtempSync(join(tmpdir(), "rg-rules-"));
  t.after(() => rmSync(runsDir, { recursive: true, force: true, maxRetries: 3 }));
  const config = buildConfig({ "runs-dir": runsDir, "run-id": "rules" }, { findingRules });
  const found = await createDryAdapter(config, { log }).listFindings();
  return found.map((f) => f.id);
}

test("dry listFindings: no findingRules returns all eleven findings", async (t) => {
  for (const rules of [null, []]) {
    assert.deepEqual(await findingIds(t, rules), ["demo-f1", "demo-f2", "demo-f3", "demo-f4", "demo-f5", "demo-f6", "demo-f7", "demo-t1", "demo-t2", "demo-t3", "demo-t4"]);
  }
});

test("dry listFindings: one rule returns only its finding", async (t) => {
  assert.deepEqual(await findingIds(t, ["javascript:S2083"]), ["demo-f1"]);
});

test("dry listFindings: findings follow the order of the rules", async (t) => {
  assert.deepEqual(await findingIds(t, ["javascript:S4790", "javascript:S2083"]), ["demo-f7", "demo-f1"]);
});

test("dry listFindings: an unknown rule returns an empty list", async (t) => {
  assert.deepEqual(await findingIds(t, ["javascript:S0000"]), []);
});
