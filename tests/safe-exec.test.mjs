import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import {
  NOT_FOUND, allowRoot, allowedRoots, assertArg, assertArgs, assertNotOption, isInside,
  TOOL_IDS, TOOL_PATHS, resolveExecutable, resolveInside, safeSpawn, safeSpawnSync
} from "../src/safe-exec.mjs";
import { git, revParse, ensureWorktree, changedFilesSince } from "../src/git.mjs";
import { runTests } from "../src/testrun.mjs";
import { RUNS_DIR, readTirionResult, resultFilePath, runTirion } from "../src/tirion.mjs";

const win = process.platform === "win32";
const scratch = () => mkdtempSync(join(tmpdir(), "rg-safe-"));

// ---- arguments
test("assertArg: strings only, no NUL", () => {
  assert.equal(assertArg("ok"), "ok");
  for (const bad of [1, null, undefined, {}, ["a"], "a\0b"]) assert.throws(() => assertArg(bad), TypeError);
  assert.throws(() => assertArgs("not an array"), TypeError);
  assert.throws(() => assertArgs(["a", 2]), /argument 1/);
  assert.deepEqual(assertArgs(["a", "-b", ""]), ["a", "-b", ""]);
});

test("assertNotOption: refuses a leading dash and empty values", () => {
  assert.equal(assertNotOption("origin/main"), "origin/main");
  for (const bad of ["-x", "--upload-pack=evil", "-", "", "a\0"]) assert.throws(() => assertNotOption(bad, "ref"), TypeError);
});

// ---- paths
test("isInside / resolveInside: stays under a root, rejects traversal and siblings", () => {
  const root = scratch();
  try {
    assert.ok(isInside(root, join(root, "a", "b")));
    assert.ok(isInside(root, root));
    assert.ok(!isInside(root, root, { strict: true }));
    assert.ok(!isInside(root, join(root, "..")));
    assert.ok(!isInside(root, `${root}-sibling`));
    assert.ok(isInside(root, join(root, "..foo")), "a folder merely named ..foo is inside");
    assert.equal(resolveInside("sub/file.txt", { base: root, roots: [root] }), join(root, "sub", "file.txt"));
    assert.throws(() => resolveInside("../escape", { base: root, roots: [root] }), /outside the allowed roots/);
    assert.throws(() => resolveInside(join(root, "..", "x"), { roots: [root] }), /outside/);
    assert.throws(() => resolveInside(root, { roots: [root], strict: true }), /outside/);
    assert.throws(() => resolveInside("", { roots: [root] }), TypeError);
    assert.throws(() => resolveInside("a\0b", { base: root, roots: [root] }), TypeError);
    assert.throws(() => resolveInside(42, { roots: [root] }), TypeError);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("allowedRoots: defaults, allowRoot and REDGREEN_ALLOWED_ROOTS", () => {
  const roots = allowedRoots({});
  assert.ok(roots.includes(resolve(tmpdir())) && roots.includes(resolve(process.cwd())));
  const extra = resolve(tmpdir(), "rg-extra-root");
  assert.ok(allowedRoots({ REDGREEN_ALLOWED_ROOTS: ["rg-x1", extra].join(delimiter) }).includes(extra));
  const added = resolve(tmpdir(), "rg-added-root");
  allowRoot(added);
  assert.ok(allowedRoots({}).includes(added));
});

// ---- executables
function fakeBin(dir, name) {
  const file = join(dir, win ? `${name}.cmd` : name);
  writeFileSync(file, win ? "@echo off\r\n" : "#!/bin/sh\n");
  if (!win) chmodSync(file, 0o755);
  return file;
}

test("resolveExecutable: finds a tool on an absolute PATH entry, honouring PATHEXT", () => {
  const dir = scratch();
  try {
    const file = fakeBin(dir, "rgtool");
    const env = { PATH: dir, Path: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
    assert.equal(resolveExecutable("rgtool", { env }).toLowerCase(), file.toLowerCase());
    assert.equal(resolveExecutable("rgtool", { env }).toLowerCase(), file.toLowerCase(), "second lookup is served from the cache");
    assert.ok(isAbsolute(file));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("resolveExecutable: ignores relative and empty PATH entries (no current-directory lookup)", () => {
  const dir = scratch();
  try {
    fakeBin(dir, "rgrel");
    const env = { PATH: ["", ".", "bin", `..${delimiter}x`].join(delimiter), Path: ["", ".", "bin"].join(delimiter) };
    const old = process.cwd();
    process.chdir(dir);
    try {
      assert.throws(() => resolveExecutable("rgrel", { env }), (e) => e.code === NOT_FOUND);
    } finally { process.chdir(old); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("resolveExecutable: node is process.execPath, overrides must be absolute files, bad names are refused", () => {
  assert.equal(resolveExecutable("node"), process.execPath);
  const dir = scratch();
  try {
    const file = fakeBin(dir, "rgover");
    assert.equal(resolveExecutable("rgover", { env: { REDGREEN_EXE_RGOVER: file } }), file);
    assert.throws(() => resolveExecutable("rgover2", { env: { REDGREEN_EXE_RGOVER2: "relative/path" } }), /absolute/);
    assert.throws(() => resolveExecutable("rgover3", { env: { REDGREEN_EXE_RGOVER3: join(dir, "missing") } }), /absolute/);
    assert.equal(resolveExecutable(file), file, "an absolute path is accepted when it exists");
    assert.throws(() => resolveExecutable(join(dir, "nope")), (e) => e.code === NOT_FOUND);
    assert.throws(() => resolveExecutable("definitely-not-installed-xyz", { env: { PATH: dir } }), (e) => e.code === NOT_FOUND);
    assert.throws(() => resolveExecutable(""), TypeError);
    assert.throws(() => resolveExecutable("a\0b"), TypeError);
    assert.throws(() => resolveExecutable(["node"]), TypeError);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- tool table
test("tool ids and the executable table are frozen and absolute", () => {
  assert.deepEqual([...TOOL_IDS], ["git", "node", "npm", "gh", "tirion", "taskkill"]);
  assert.ok(Object.isFrozen(TOOL_IDS) && Object.isFrozen(TOOL_PATHS));
  assert.deepEqual(Object.keys(TOOL_PATHS), [...TOOL_IDS]);
  assert.equal(TOOL_PATHS.node, process.execPath);
  for (const file of Object.values(TOOL_PATHS)) assert.ok(file === null || isAbsolute(file));
  assert.throws(() => { "use strict"; TOOL_PATHS.git = "/evil"; }, TypeError);
  assert.throws(() => { "use strict"; TOOL_IDS.push("evil"); }, TypeError);
});

test("safeSpawn / safeSpawnSync: unknown or non-string tool ids are rejected, a path is not a tool id", () => {
  for (const bad of ["definitely-not-a-tool", "", "GIT", process.execPath, "node ", "/usr/bin/git", "constructor", "__proto__", 1, null, undefined, ["node"]]) {
    assert.throws(() => safeSpawnSync(bad, ["-v"]), TypeError, String(bad));
    assert.throws(() => safeSpawn(bad, ["-v"]), TypeError, String(bad));
  }
});

test("safeSpawnSync: a tool that is not installed throws NOT_FOUND", () => {
  const missing = TOOL_IDS.find((id) => TOOL_PATHS[id] === null);
  if (!missing) return; // every tool is installed on this machine
  assert.throws(() => safeSpawnSync(missing, []), (e) => e.code === NOT_FOUND);
});

// ---- launching
test("safeSpawnSync / safeSpawn: argument array, never a shell", async () => {
  const marker = "a b; echo injected && $(x) `y` | z";
  const r = safeSpawnSync("node", ["-e", "process.stdout.write(process.argv[1])", marker], { encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, marker, "metacharacters arrive as one literal argument");
  const out = await new Promise((done) => {
    const c = safeSpawn("node", ["-p", "process.argv.length"], { stdio: ["ignore", "pipe", "ignore"], shell: true });
    let s = "";
    c.stdout.on("data", (d) => { s += d; });
    c.on("close", () => done(s.trim()));
  });
  assert.equal(out, "1", "a caller-supplied shell:true is overridden");
});

test("safeSpawnSync: refuses NUL, non-string args and a cwd outside the roots", () => {
  assert.throws(() => safeSpawnSync("node", ["a\0b"]), TypeError);
  assert.throws(() => safeSpawnSync("node", ["-e", 1]), TypeError);
  assert.throws(() => safeSpawnSync("node", ["-v"], { cwd: resolve(tmpdir(), "..", "..", "..", "..") }), /outside the allowed roots/);
  assert.equal(safeSpawnSync("node", ["-v"], { cwd: tmpdir(), encoding: "utf8" }).status, 0);
});

// ---- call sites
test("git helpers: refs that look like options and worktree dirs outside the roots are refused", () => {
  const dir = scratch();
  try {
    git(dir, ["init", "-q", "-b", "main"]);
    git(dir, ["commit", "-q", "--allow-empty", "-m", "base"]);
    assert.match(revParse(dir, "HEAD"), /^[0-9a-f]{40}$/);
    assert.throws(() => revParse(dir, "--output=evil"), /must not start with/);
    assert.throws(() => changedFilesSince(dir, "--oneline"), /must not start with/);
    assert.throws(() => ensureWorktree({ repo: dir, dir: join(dir, "wt"), branch: "-evil", base: "main" }), /must not start with/);
    assert.throws(() => ensureWorktree({ repo: dir, dir: join(dir, "wt"), branch: "ok", base: "--evil" }), /must not start with/);
    assert.throws(() => ensureWorktree({ repo: dir, dir: resolve(tmpdir(), "..", "..", "..", "..", "wt"), branch: "ok", base: "main" }), /outside/);
    assert.throws(() => git(dir, ["status", "a\0b"]), TypeError);
    const wt = ensureWorktree({ repo: dir, dir: join(dir, "wt"), branch: "feature", base: "main" });
    assert.equal(wt.created, true);
    assert.equal(ensureWorktree({ repo: dir, dir: join(dir, "wt"), branch: "feature", base: "main" }).created, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("runTests: runs through the resolved node; a missing command or bad cwd is an error result, not a throw", async () => {
  const dir = scratch();
  try {
    writeFileSync(join(dir, "a.test.mjs"), "import {test} from 'node:test'; test('x', () => {});\n");
    const ok = await runTests({ command: "node", args: ["--test", "a.test.mjs"], cwd: dir, timeoutMs: 60_000 });
    assert.equal(ok.status, "pass");
    const missing = await runTests({ command: "definitely-not-installed-xyz", args: [], cwd: dir });
    assert.equal(missing.status, "error");
    for (const notTestTool of ["git", process.execPath]) {
      const rejected = await runTests({ command: notTestTool, args: ["--version"], cwd: dir });
      assert.equal(rejected.status, "error", `${notTestTool} is not a test tool id`);
    }
    const bad = await runTests({ command: "node", args: ["a\0b"], cwd: dir });
    assert.equal(bad.status, "error");
    const outside = await runTests({ command: "node", args: ["-v"], cwd: resolve(tmpdir(), "..", "..", "..", "..") });
    assert.equal(outside.status, "error");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("runTirion: code 3 when the tool is missing, code 2 when the tool id, arguments or cwd are refused", async () => {
  const dir = scratch();
  try {
    if (TOOL_PATHS.tirion === null) assert.equal((await runTirion({ args: [], cwd: dir, timeoutMs: 1000 })).code, 3);
    const badTool = await runTirion({ toolId: join(dir, "no-such-tirion"), args: [], cwd: dir, timeoutMs: 1000 });
    assert.equal(badTool.code, 2);
    const badArgs = await runTirion({ toolId: "node", args: ["a\0b"], cwd: dir, timeoutMs: 1000 });
    assert.equal(badArgs.code, 2);
    const badCwd = await runTirion({ toolId: "node", args: ["-v"], cwd: resolve(tmpdir(), "..", "..", "..", ".."), timeoutMs: 1000 });
    assert.equal(badCwd.code, 2);
    const ran = await runTirion({ toolId: "node", args: ["-p", "42"], cwd: dir, timeoutMs: 30_000 });
    assert.equal(ran.code, 0);
    assert.match(ran.tail, /42/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

mkdirSync(tmpdir(), { recursive: true });
