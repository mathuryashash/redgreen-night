import { test } from "node:test";
import assert from "node:assert/strict";
import { renderGreeting } from "../../lib/render.mjs";

test("attack: a script tag in the name must not appear raw in the page", () => {
  assert.ok(!renderGreeting("<script>alert(1)</script>").includes("<script>"));
});
