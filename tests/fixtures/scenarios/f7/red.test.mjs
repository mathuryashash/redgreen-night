import { test } from "node:test";
import assert from "node:assert/strict";
import { hashPassword } from "../../lib/hash.mjs";

test("attack: password hash must not be plain MD5 of the password", () => {
  assert.notEqual(hashPassword("password"), "5f4dcc3b5aa765d61d8327deb882cf99");
});
