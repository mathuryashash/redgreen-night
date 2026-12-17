import { test } from "node:test";
import assert from "node:assert/strict";
import { makeToken } from "../../lib/token.mjs";

test("attack: tokens must not depend on Math.random", () => {
  const real = Math.random;
  Math.random = () => 0.5;
  try {
    assert.notEqual(makeToken(), makeToken());
  } finally {
    Math.random = real;
  }
});
