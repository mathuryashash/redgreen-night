// Preloaded into every ava worker through NODE_OPTIONS (target repo untouched).
// Why: expressCart's test helper waits for the app's 'appStarted' event, but with a local in-memory
// mongod the app finishes starting before ava has run the test.before hook, so the event is missed and
// the suite hangs. This replays 'appStarted' to listeners that attach late.
const EventEmitter = require("node:events");
const NAME = "appStarted";
const flag = Symbol.for("redgreen.appStarted");
const emit = EventEmitter.prototype.emit;
EventEmitter.prototype.emit = function (name, ...args) {
  if (name === NAME) this[flag] = args;
  return emit.call(this, name, ...args);
};
const on = EventEmitter.prototype.on;
EventEmitter.prototype.on = function (name, fn) {
  const r = on.call(this, name, fn);
  if (name === NAME && this[flag]) setImmediate(() => fn.apply(this, this[flag]));
  return r;
};
