import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readUpload } from "../../lib/files.mjs";

test("attack: ../ name must not read a file outside the upload folder", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "demo-atk-"));
  const root = path.join(base, "uploads");
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(base, "secret.txt"), "TOP SECRET");
  assert.throws(() => readUpload(root, "../secret.txt"));
});
