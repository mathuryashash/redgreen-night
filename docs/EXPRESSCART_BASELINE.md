# expressCart local baseline (18 Dec 2026)

Target: github.com/mathuryashash/expressCart (fork of mrvautin/expressCart), clone at D:/hackathons/nightshift/targets/expressCart-fork, branch master, head d32aa4d.

Setup (nothing installed system-wide, target files untouched)
- `npm install --ignore-scripts --no-audit --no-fund` in the target (950 packages, 2m19s).
- mongodb-memory-server (dev dependency of THIS repo) downloads and starts a private mongod on a random port.
- expressCart reads every settings key from the environment, so the wrapper only sets `databaseConnectionString` and `NODE_ENV=test`.
- Two problems found and solved in the wrapper, not in the target:
  1. ava starts one worker per test file, all on port 1111 and one shared database. Fix: `--concurrency=1`.
  2. The test helper waits for the `appStarted` event, but a local in-memory DB lets the app start before ava runs the `before` hook, so the event is missed and the suite hangs ("Timed out while running tests"). Fix: `scripts/ec-preload.cjs`, loaded through NODE_OPTIONS, replays `appStarted` to late listeners.

Command: `npm run expresscart-tests` (= `node scripts/run-expresscart-tests.mjs`, defaults to the fork path; extra ava args after `--`). The full command the gate uses: `node scripts/run-expresscart-tests.mjs <target> -- --concurrency=1 --timeout=60s --tap`.

Result (real run, log in build/ec_full.tap): `# tests 86`, `# pass 86`, `# fail 0`, wall time 187.8 s (about 3 min, incl. 1.3 s mongod start). Known failures on the unchanged code: none.
Single file (pages.js, 4 tests): 23 s.
