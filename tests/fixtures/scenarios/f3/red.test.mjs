import { test } from "node:test";
import assert from "node:assert/strict";
import { authHeader } from "../../lib/secrets.mjs";

// The red-writer could not turn "hard-coded credential" into a failing runtime test.
test("attack: header is built", () => {
  assert.ok(authHeader().Authorization.startsWith("Bearer "));
});
