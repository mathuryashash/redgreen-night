import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionCookie } from "../../lib/cookies.mjs";

test("attack: session cookie must be HttpOnly", () => {
  assert.match(sessionCookie("abc"), /HttpOnly/);
});
