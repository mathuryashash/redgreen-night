// Safe process launching. Three rules, applied in one place so every call site gets them:
//   1. Callers name a tool id (TOOL_IDS), never a path. Each id maps to an absolute executable that was resolved
//      ONCE at module load (override env var, process.execPath for node, a fixed Tirion install path, System32 for
//      taskkill, or a manual search of the absolute PATH entries, honouring PATHEXT on Windows). Relative or empty
//      PATH entries are ignored, so the current directory is never searched. A tool that is not installed has null
//      in the table and spawning it throws an error with code NOT_FOUND.
//   2. Arguments are validated: strings only, no NUL. Values that must be a value and not an option (refs,
//      branch names, session ids) are checked with assertNotOption.
//   3. Paths are resolved with path.resolve and must stay inside an allowed root (path.relative check).
// Processes are always started with an argument array and shell:false.
//
// Allowed roots: the current directory, this project, the OS temp directory, roots added with allowRoot()
// (the CLI adds the run directory and the --target repo) and REDGREEN_ALLOWED_ROOTS (path-delimited list).
// Executable override: REDGREEN_EXE_<NAME>, e.g. REDGREEN_EXE_GIT=/opt/git/bin/git. It must be absolute.

import { spawn, spawnSync } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const extraRoots = new Set();
const exeCache = new Map();

export const NOT_FOUND = "ERR_EXECUTABLE_NOT_FOUND";

// ---------------------------------------------------------------- arguments
export function assertArg(value, label = "argument") {
  if (typeof value !== "string") throw new TypeError(`${label} must be a string`);
  if (value.includes("\0")) throw new TypeError(`${label} must not contain a NUL character`);
  return value;
}

// For a ref, branch name, session id or other value that must never be read as a command line option.
export function assertNotOption(value, label = "value") {
  assertArg(value, label);
  if (value === "") throw new TypeError(`${label} must not be empty`);
  if (value.startsWith("-")) throw new TypeError(`${label} must not start with "-": ${JSON.stringify(value)}`);
  return value;
}

export function assertArgs(args) {
  if (!Array.isArray(args)) throw new TypeError("arguments must be an array");
  return args.map((a, i) => assertArg(a, `argument ${i}`));
}

// ---------------------------------------------------------------- paths
export function allowRoot(dir) {
  extraRoots.add(resolve(assertArg(dir, "root")));
}

export function allowedRoots(env = process.env) {
  const fromEnv = String(env.REDGREEN_ALLOWED_ROOTS ?? "").split(delimiter).filter(Boolean);
  return [...new Set([process.cwd(), PROJECT_ROOT, tmpdir(), ...extraRoots, ...fromEnv].map((p) => resolve(p)))];
}

export function isInside(root, target, { strict = false } = {}) {
  const rel = relative(resolve(root), resolve(target));
  if (rel === "") return !strict;
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// Returns the absolute form of p (relative paths resolve against base) or throws when it leaves every root.
// strict:true also refuses a path equal to a root, for callers that delete or overwrite the directory.
export function resolveInside(p, { base = process.cwd(), roots, strict = false, label = "path" } = {}) {
  assertArg(p, label);
  if (p === "") throw new TypeError(`${label} must not be empty`);
  const abs = resolve(base, p);
  const allowed = roots ?? allowedRoots();
  if (!allowed.some((root) => isInside(root, abs, { strict }))) {
    throw new Error(`${label} ${JSON.stringify(abs)} is outside the allowed roots (set REDGREEN_ALLOWED_ROOTS to widen)`);
  }
  return abs;
}

// ---------------------------------------------------------------- executables
function isRunnableFile(file, platform) {
  try {
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
    if (platform !== "win32") accessSync(file, constants.X_OK);
    return true;
  } catch { return false; }
}

const envKey = (name) => `REDGREEN_EXE_${basename(name, extname(name)).toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

function pathEntries(env, platform) {
  const key = Object.keys(env).find((k) => (platform === "win32" ? k.toLowerCase() === "path" : k === "PATH"));
  return String(key ? env[key] : "").split(delimiter).map((d) => d.replace(/^"(.*)"$/, "$1")).filter((d) => d && isAbsolute(d));
}

function candidates(name, env, platform) {
  if (platform !== "win32") return [name];
  const exts = String(env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  const hasExt = exts.some((e) => name.toLowerCase().endsWith(e.toLowerCase()));
  return hasExt ? [name] : exts.map((e) => name + e);
}

function notFound(name) {
  return Object.assign(new Error(`executable not found: ${name}`), { code: NOT_FOUND });
}

export function resolveExecutable(name, { env = process.env, platform = process.platform, trustedDirs = [] } = {}) {
  assertArg(name, "executable");
  if (name === "") throw new TypeError("executable must not be empty");
  const override = env[envKey(name)];
  const cacheKey = JSON.stringify([name, platform, override ?? null, env.PATH ?? env.Path ?? null, trustedDirs]);
  const hit = exeCache.get(cacheKey);
  if (hit) return hit;

  let found = null;
  if (override) {
    if (!isAbsolute(override) || !isRunnableFile(override, platform)) throw new Error(`${envKey(name)} must be an absolute path to an existing file`);
    found = resolve(override);
  } else if (name === "node" || name === "node.exe") {
    found = process.execPath;
  } else if (name.includes("/") || name.includes("\\")) {
    const abs = resolve(name);
    if (isRunnableFile(abs, platform)) found = abs;
  } else {
    const dirs = [...trustedDirs.filter((d) => isAbsolute(d)), ...pathEntries(env, platform)];
    for (const dir of dirs) {
      found = candidates(name, env, platform).map((c) => join(dir, c)).find((f) => isRunnableFile(f, platform)) ?? null;
      if (found) break;
    }
  }
  if (!found) throw notFound(name);
  exeCache.set(cacheKey, found);
  return found;
}

// ---------------------------------------------------------------- tool table
export const TOOL_IDS = Object.freeze(["git", "node", "npm", "gh", "tirion", "taskkill"]);

export const TIRION_EXE = "C:/Users/yashash mathur/AppData/Local/Programs/tirion/tirion.exe";

function startupPath(name) {
  try { return resolveExecutable(name); } catch { return null; }
}

function fixedFile(file) {
  return file && isRunnableFile(file, process.platform) ? file : null;
}

function systemTool(name) {
  const root = process.env.SystemRoot ?? process.env.SYSTEMROOT;
  return process.platform === "win32" && root ? fixedFile(join(root, "System32", name)) : null;
}

export const TOOL_PATHS = Object.freeze({
  git: startupPath("git"),
  node: process.execPath,
  npm: startupPath("npm"),
  gh: startupPath("gh"),
  tirion: fixedFile(TIRION_EXE),
  taskkill: systemTool("taskkill.exe")
});

// Looks the id up by comparing it with each table key, so the spawned file always comes from the table.
function toolFile(toolId) {
  if (typeof toolId !== "string") throw new TypeError("tool id must be a string");
  for (const [id, file] of Object.entries(TOOL_PATHS)) {
    if (id !== toolId) continue;
    if (!file) throw notFound(id);
    return file;
  }
  throw new TypeError(`unknown tool id ${JSON.stringify(toolId.slice(0, 40))}; expected one of ${TOOL_IDS.join(", ")}`);
}

// ---------------------------------------------------------------- launching
function prepare(toolId, args, options) {
  const exe = toolFile(toolId);
  const argv = assertArgs(args);
  const opts = { ...options, shell: false };
  if (options.cwd !== undefined && options.cwd !== null) opts.cwd = resolveInside(options.cwd, { label: "cwd" });
  return { exe, argv, opts };
}

export function safeSpawnSync(toolId, args = [], options = {}) {
  const { exe, argv, opts } = prepare(toolId, args, options);
  return spawnSync(exe, argv, opts);
}

export function safeSpawn(toolId, args = [], options = {}) {
  const { exe, argv, opts } = prepare(toolId, args, options);
  return spawn(exe, argv, opts);
}
