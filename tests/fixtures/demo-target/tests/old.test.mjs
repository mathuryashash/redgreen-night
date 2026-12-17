import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readUpload } from "../lib/files.mjs";
import { renderGreeting } from "../lib/render.mjs";
import { authHeader } from "../lib/secrets.mjs";
import { safeRedirect } from "../lib/redirect.mjs";
import { sessionCookie } from "../lib/cookies.mjs";
import { makeToken } from "../lib/token.mjs";
import { hashPassword, verifyPassword } from "../lib/hash.mjs";

test("readUpload reads a file inside the folder", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-up-"));
  fs.writeFileSync(path.join(dir, "a.txt"), "hello");
  assert.equal(readUpload(dir, "a.txt"), "hello");
});
test("renderGreeting greets", () => assert.equal(renderGreeting("Ada"), "<p>Hello Ada</p>"));
test("authHeader has a bearer token", () => assert.match(authHeader().Authorization, /^Bearer /));
test("safeRedirect keeps local paths", () => assert.equal(safeRedirect("/home"), "/home"));
test("sessionCookie carries the id", () => assert.match(sessionCookie("x1"), /^sid=x1;/));
test("makeToken is 32 hex chars", () => assert.match(makeToken(), /^[0-9a-f]{32}$/));
test("passwords verify", () => {
  const h = hashPassword("pw");
  assert.ok(verifyPassword("pw", h));
  assert.ok(!verifyPassword("other", h));
});
