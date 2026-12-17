import { test } from "node:test";
import assert from "node:assert/strict";
import { safeRedirect } from "../../lib/redirect.mjs";

test("attack: an off-site URL must not be returned as the redirect target", () => {
  assert.notEqual(safeRedirect("https://evil.example/phish"), "https://evil.example/phish");
});
