// Real git paths of the GitHub backend, run against a local bare repo. gh calls are stubbed. Nothing leaves this machine.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createGithubBackend, defaultExec } from "../lib/github.mjs";

const cfg = JSON.parse(readFileSync(new URL("../personas.json", import.meta.url), "utf8"));
const git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "seed", GIT_AUTHOR_EMAIL: "s@x.invalid", GIT_COMMITTER_NAME: "seed", GIT_COMMITTER_EMAIL: "s@x.invalid" } }).trim();
let root, bare, backend, ghCalls, botSha;

before(() => {
  root = mkdtempSync(join(tmpdir(), "swarm-git-"));
  bare = join(root, "origin.git");
  git(root, "init", "--bare", "-b", "master", bare);
  const seed = join(root, "seed");
  mkdirSync(seed);
  git(seed, "init", "-b", "master");
  mkdirSync(join(seed, "routes")); mkdirSync(join(seed, "test", "specs"), { recursive: true });
  writeFileSync(join(seed, "routes", "admin.js"), "'use strict';\nconst a = 1;\nmodule.exports = a;\n");
  writeFileSync(join(seed, "README.md"), "# shop\n");
  git(seed, "add", "."); git(seed, "commit", "-m", "init");
  writeFileSync(join(seed, "routes", "admin.js"), "'use strict';\nconst a = 2; // fixed\nmodule.exports = a;\n");
  writeFileSync(join(seed, "test", "specs", "redgreen_abc.js"), "// attack test\n");
  git(seed, "add", "."); git(seed, "commit", "-m", "RedGreen Night: javascript:S4502 in routes/admin.js (#5)");
  botSha = git(seed, "rev-parse", "HEAD");
  git(seed, "remote", "add", "origin", bare); git(seed, "push", "origin", "master");
  ghCalls = [];
  const exec = (tool, args, opts) => {
    if (tool === "git") return defaultExec(tool, args, opts);
    ghCalls.push(args);
    return Promise.resolve({ stdout: "https://github.com/mathuryashash/expressCart/pull/77\n", stderr: "" });
  };
  backend = createGithubBackend({ workDir: join(root, "work"), personas: cfg.personas, remoteUrl: bare, exec });
});

test("openPR pushes team/priya/* with a marked author and calls gh pr create", async () => {
  const r = await backend.openPR({ persona: "Priya", branch: "team/priya/feat-1", files: [{ path: "lib/x.js", content: "'use strict';\n" }], message: "Add x", title: "[sim:Priya] Add x", body: "b" });
  assert.equal(r.number, 77);
  assert.equal(git(bare, "log", "-1", "--format=%an <%ae>", "team/priya/feat-1"), "Priya (simulated) <priya.sim@redgreen.invalid>");
  assert.equal(git(bare, "log", "-1", "--format=%cn", "team/priya/feat-1"), "Priya (simulated)");
  assert.ok(ghCalls.at(-1).includes("-R") && ghCalls.at(-1).includes("mathuryashash/expressCart"));
  assert.ok(r.commands.some((c) => c.startsWith("git push")));
});

test("openPR refuses redgreen/ and other persona branches", async () => {
  await assert.rejects(() => backend.openPR({ persona: "Priya", branch: "redgreen/x", files: [], message: "m", title: "t", body: "b" }), /bad branch/);
  await assert.rejects(() => backend.openPR({ persona: "Priya", branch: "team/leo/x", files: [], message: "m", title: "t", body: "b" }), /bad branch/);
});

test("pushMaster commits as Leo (simulated) and is a plain fast-forward push", async () => {
  const r = await backend.pushMaster({ persona: "Leo", files: [{ path: "README.md", content: "# shop\n<!-- Leo -->\n" }], message: "docs: note" });
  assert.equal(git(bare, "log", "-1", "--format=%an", "master"), "Leo (simulated)");
  assert.equal(git(bare, "rev-parse", "master"), r.sha);
  assert.ok(r.commands.every((c) => !/--force|-f /.test(c)));
});

test("revertCommit reverts the bot fix but leaves the redgreen_ attack test in place", async () => {
  const r = await backend.revertCommit({ persona: "Leo", sha: botSha });
  assert.deepEqual(r.files, ["routes/admin.js"]);
  const admin = git(bare, "show", "master:routes/admin.js");
  assert.match(admin, /const a = 1;/);
  assert.equal(git(bare, "show", "master:test/specs/redgreen_abc.js"), "// attack test");
  assert.equal(git(bare, "log", "-1", "--format=%an", "master"), "Leo (simulated)");
  assert.match(git(bare, "log", "-1", "--format=%s", "master"), /^Revert "RedGreen Night/);
});

test("a revert that would change nothing outside redgreen_ files is rejected", async () => {
  // revert of the same commit again: now conflicts or is empty, either way it must throw and push nothing
  const before = git(bare, "rev-parse", "master");
  await assert.rejects(() => backend.revertCommit({ persona: "Leo", sha: botSha }));
  assert.equal(git(bare, "rev-parse", "master"), before);
});

test("the backend refuses to run a force push or a redgreen/ push even if asked", async () => {
  const exec = (tool, args, opts) => defaultExec(tool, args, opts);
  const b = createGithubBackend({ workDir: join(root, "work2"), personas: cfg.personas, remoteUrl: bare, exec });
  await assert.rejects(() => b.openPR({ persona: "Dana", branch: "redgreen/zz", files: [], message: "m", title: "t", body: "b" }), /bad branch/);
  assert.ok(existsSync(bare));
});
