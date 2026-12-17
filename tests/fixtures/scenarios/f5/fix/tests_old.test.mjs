// The fixer also rewrote an existing test file. The gate must refuse this.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionCookie } from "../lib/cookies.mjs";
test("sessionCookie carries the id", () => assert.match(sessionCookie("x1"), /^sid=x1;/));
