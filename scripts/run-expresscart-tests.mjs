// Runs the expressCart test suite (ava) against an in-memory MongoDB. Nothing is installed system-wide
// and nothing is written into the target repo (only throwaway worktrees get a node_modules junction). expressCart reads any settings key from the environment, so we only
// set databaseConnectionString. Usage:
//   node scripts/run-expresscart-tests.mjs [--target DIR] [--modules-from DIR] [--old-suite] [-- extra ava args]
// --target        the expressCart checkout or worktree (default: current directory)
// --modules-from  checkout whose node_modules a worktree without its own node_modules should use
// --old-suite     run only the project's own specs: every test/specs/*.js except redgreen_*.js attack tests
// Output is TAP (--tap is always added) so the orchestrator's parser can read it. One worker at a time,
// because every spec file boots the app on the same port and uses the same database.
import { MongoMemoryServer } from "mongodb-memory-server";
import { existsSync, readdirSync, symlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { allowRoot, resolveInside, safeSpawn } from "../src/safe-exec.mjs";

const argv = process.argv.slice(2);
const sep = argv.indexOf("--");
const extra = sep >= 0 ? argv.slice(sep + 1) : [];
const own = sep >= 0 ? argv.slice(0, sep) : argv;
const opt = (name) => { const i = own.indexOf(name); return i >= 0 ? own[i + 1] : undefined; };
const oldSuite = own.includes("--old-suite");

const target = path.resolve(opt("--target") ?? process.cwd());
allowRoot(target); // the operator named it on the command line
const modulesFrom = opt("--modules-from");
if (modulesFrom) allowRoot(modulesFrom);
const fail = (msg) => { console.error(msg); process.exit(2); };

// A worktree has no node_modules. Link the main checkout's packages in with a directory junction (NODE_PATH was
// tried first and made ava hang). The orchestrator removes this link before it removes the worktree (see
// removeWorktree in src/git.mjs), because deleting a worktree through a junction would empty the real node_modules.
const nm = path.join(target, "node_modules");
if (!existsSync(path.join(nm, "ava", "cli.js")) && modulesFrom) {
  if (!existsSync(nm)) symlinkSync(resolveInside(path.join(modulesFrom, "node_modules"), { label: "modules-from" }), nm, "junction");
}
const ava = path.join(nm, "ava", "cli.js");
if (!existsSync(ava)) fail("ava not found; run npm install --ignore-scripts in the target, or pass --modules-from");

const specs = oldSuite
  ? readdirSync(path.join(target, "test", "specs")).filter((f) => f.endsWith(".js") && !f.startsWith("redgreen_")).sort().map((f) => `test/specs/${f}`)
  : [];

const preload = path.join(path.dirname(fileURLToPath(import.meta.url)), "ec-preload.cjs");
const started = Date.now();
const mongod = await MongoMemoryServer.create({ instance: { dbName: "expresscart-test" } });
const uri = mongod.getUri();
console.error(`in-memory mongod up at ${uri} after ${Date.now() - started} ms`);
const child = safeSpawn(process.execPath, [ava, "--concurrency=1", "--timeout=60s", "--tap", ...specs, ...extra], {
  cwd: target, stdio: "inherit", windowsHide: true,
  env: { ...process.env, NODE_ENV: "test", databaseConnectionString: uri, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${JSON.stringify(preload)}`.trim() }
});
const code = await new Promise((res) => child.on("exit", (c) => res(c ?? 1)));
await mongod.stop();
console.error(`expressCart tests finished with exit code ${code} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exit(code);
