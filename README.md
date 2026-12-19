# RedGreen Night

Overnight agents that fix only the security issues they can prove: a failing attack test first, a Tirion fix, and a plain-code gate (attack test green, old tests green, SonarQube Cloud gate passing). Built for WeMakeDevs Night Shift (17-23 Dec 2026).

Status: stage 2. The pipeline runs in dry-run mode on a demo target, and in `--live-local` mode on a real target (our fork of expressCart) with real Tirion sessions and a real local gate, but nothing is pushed, no pull request is opened and the SonarQube Cloud step is skipped. The full `--live` night (push, pull request, SonarQube gate, merge) has not been run. See "What is NOT VERIFIED" below.

## What the agents do

For every security finding SonarQube Cloud reports on the target code, one durable workflow runs these steps:

| Step | Who does it | What it must show |
| --- | --- | --- |
| fetch | plain code | findings from SonarQube Cloud, and which old tests already fail on the base commit |
| red | Tirion session, "attack-test writer" prompt | a new test that FAILS on the unchanged code. Plain code runs it and checks. If it does not fail, the finding gets a note for a human: "could not prove". |
| fix | Tirion session, "fixer" prompt, separate git worktree and branch | a small change |
| local gate | plain code, no model | the attack test now passes, the old suite still passes (only tests that were already failing on base are forgiven), and the change touches no test, CI, manifest or Sonar config file |
| push and PR | plain code | one branch and one pull request per finding, safe to repeat |
| poll Sonar | plain code | SonarQube Cloud's pull request quality gate for the exact head commit |
| decide | plain code, no model | merge only if every check above is green. A missing, stale, pending or failed analysis is never a pass. |
| record | plain code | one line in the run log |

The merge call is ordinary code. No model can skip the gate. Refusals are logged with the reason.

Every night produces `run.jsonl` (one JSON event per line) and `npm run report` turns it into `MORNING_REPORT.md`: fixed, refused, could not prove, my mistakes, what the crash cost, time and model usage. Every line in the report cites the log line it came from. See `docs/sample-morning-report-dry-run.md` for a real dry-run example that includes two kills.

## Run it

Needs Node 22.18 or newer. Windows 11 is the tested platform.

```
npm install
npm test                      # unit and integration tests (node --test)
npm run dry-run               # whole pipeline on the built-in demo target, nothing leaves the machine
npm run report                # builds MORNING_REPORT.md from the latest run's log
npm run plug-test             # kills the orchestrator twice mid-step and checks it resumes (about 2 minutes)
```

Useful flags for `node src/cli.mjs`: `--run-id <id>` (restart with the same id to resume), `--max-findings N`, `--max-model-requests N`, `--wall-clock-minutes N`, `--patrol-minutes N`, `--only-rule a,b`, `--poll-interval-ms`, `--sonar-timeout-ms`, `--step-delay-ms`, `--config file.json`.

### Real target, local only

```
npm run expresscart-tests     # expressCart's own suite against an in-memory MongoDB (no MongoDB install)
node src/cli.mjs --live-local --config config/expresscart.night.json --only-rule jssecurity:S2083 --max-findings 1 --run-id try-1
```

`--live-local` is the safe rehearsal: real SonarQube findings are fetched, a real Tirion session writes the attack test, a real Tirion session writes the fix, and the real local gate runs the attack test and the old suite. It never pushes, never opens a pull request, never merges, and the SonarQube step is recorded as SKIPPED. A change that passes the local gate ends as `local_pass_sonar_skipped`, which is explicitly not a pass. Needs the target cloned at the path in the config and `npm install --ignore-scripts` run once inside it.

`config/expresscart.night.json` is the config for the real night (target path, project key `mathuryashash_expressCart`, branch prefix `redgreen/`, attack test location, old suite command, rules S2083, S2631, S6776, S5145, S7044 and javascript:S4502 (CSRF) in that order, at most 40 findings, 7 hour wall clock, patrol every 10 minutes). The real night is `node src/cli.mjs --live --i-understand-this-pushes --config config/expresscart.night.json`. One short live run (`live-check-3`, one finding, pull request #1 on our expressCart fork) has gone through fetch, red, fix, local gate, push, SonarQube PR gate and merge; the long night has not been run yet.

### Patrol mode

Without patrol the run ends when the findings queue is empty, which is about 8 minutes per finding. With `--patrol-minutes N` (config key `patrolIntervalMs`, 0 = off) a drained queue is not the end: the run records `patrol_idle`, sleeps N minutes, fetches the SonarQube findings again (a fresh analysis after each merge), and works only on findings it has not seen in this run. A finding counts as seen when its key OR its rule, file and line match one already started or finished, so an issue that SonarQube re-keys after a merge is not redone. This repeats until `limits.wallClockMs`, then the run stops cleanly with `run_finished stopped=wallClockMs`. `maxFindings` and `maxModelRequests` also end a patrol.

Each cycle is durable. `patrol_idle` holds the wake-up time and is written before the sleep, so a kill during the sleep resumes with the remaining time, not from zero. The fetch of a cycle is saved in the ledger, so a restart in the middle of a cycle works on the same list and never repeats a finished finding. The morning report has a "Patrol cycles" section: cycles completed, interval, new findings per cycle, and any cycle that was interrupted while sleeping. Dry-run check: `node src/cli.mjs --dry-run --only-rule javascript:S2083 --patrol-minutes 0.05 --wall-clock-minutes 1 --run-id patrol-dry`. Patrol is covered by unit tests with a fake clock, and the live run `night-3` patrolled for real: 7 hours unattended against the expressCart fork, 18 patrol cycles, stopped at the wall clock. Its full log and morning report are in `docs/evidence/`. That run also exposed the stale-base bug described below (finding branches cut from the run-start base, so SonarQube flagged already-fixed code and refused 18 pull requests); the fix landed in e24203b.

Pull-the-plug, live: in run `night-4` the orchestrator was killed with `taskkill /F /T` while Tirion was writing a fix. The restart with the same run id logged `run_resumed` naming the interrupted `fix` step, ran it again as attempt 2 without repeating the attack step, and the finding went on to pass the local gate, the SonarQube PR gate and merge (expressCart PR #30). Log: `docs/evidence/night-4.run.jsonl`.

Every finding branch is created from a freshly fetched `origin/<baseBranch>` (its `baseSha` is saved so a resume keeps it), and before the push the branch is rebased onto the new base if the base moved, with the local gate run again; a rebase conflict is aborted and the finding is refused as `BASE_MOVED_CONFLICT`. Dry-run check: `node src/cli.mjs --dry-run --run-id fresh-base-dry`.

Merging removes the finding's worktree first, then runs `gh pr merge --squash --match-head-commit <sha>` without `--delete-branch`, then deletes the remote branch through `gh api` and the local branch with a forced local branch delete. All cleanup steps are safe to repeat. (A live run showed that `--delete-branch` fails while the branch is checked out in the worktree.)

What the rehearsal showed (run `live-local-3`, report in `docs/sample-morning-report-live-local.md`): finding jssecurity:S2083 (path traversal in `routes/product.js`) got a Tirion-written attack test that fails on the unchanged code, a Tirion-written fix (path resolved and kept inside `public/`), and the local gate passed: attack test green, old suite 86 of 86. Total 9 minutes. That is a local pass only. SonarQube was skipped, so it is not counted as fixed. Two earlier rehearsals went wrong and are described here: a hung test harness made the gate refuse a good fix, and a harness timeout was once misread as proof that the attack test fails. Both are fixed and covered by unit tests.

How expressCart tests run here: `scripts/run-expresscart-tests.mjs` starts a private in-memory mongod (mongodb-memory-server), sets `databaseConnectionString` for the app, runs ava one worker at a time, and replays the app's `appStarted` event to late listeners (`scripts/ec-preload.cjs`), because with a fast local database the app starts before ava's `before` hook listens and the suite would hang. Details and numbers: `docs/EXPRESSCART_BASELINE.md`.

## How it survives a power cut

Built on Omega (`@future-agi/omega-core`). Four layers, each cheap:

1. Omega's workflow runner saves a checkpoint after every step. We write it to disk with an atomic rename.
2. Each step also saves its own result in a small ledger file, so a step that finished just before the kill is answered from the ledger, not redone.
3. Outside effects (push, pull request, merge) are keyed by finding id, so doing one twice does it once.
4. The run log says which step started and never finished. On restart that becomes a `run_resumed` line, which the report and the plug test read.

A step that was in flight is run again from its start. That is the honest cost of a hard kill and the report states it.

`npm run plug-test` starts a dry run, kills the process tree with `taskkill /F /T` twice (once right after the pull request effect was written but before the step was saved, once in the middle of the fixer step), restarts each time with the same run id, and then checks from the log: the restart names the exact step that was in flight, Omega resumes at that step, that step is started again as attempt 2, earlier steps are not repeated, no step finished twice, each finding is recorded once, and there is exactly one pull request effect per finding.

## The gate

`src/gate.mjs` is a pure module (no files, no network, no clock, no model) with `node --test` cases for every refusal path: attack test passes on base, attack test crashes or times out on base, attack test still fails after the fix, old tests fail, old tests not run or timed out, empty change, forbidden files (including `..`, absolute paths, Windows separators and case tricks), too many files, Sonar status ERROR, analysis missing, analysis for a stale commit, pending, timeout, and Sonar never consulted. Any missing or malformed input is a refusal.

## Honest limits

- Dry run replaces the red-writer, the fixer and SonarQube with scripted answers from `tests/fixtures/scenarios`. The git worktrees, the `node --test` runs, the gate, the checkpoints and the kills are real. The model steps and the Sonar verdicts are not. The report says so.
- The demo target in `tests/fixtures/demo-target` exists only for tests and the dry run. It is not the showcase target. The shortlist of real targets is in `docs/TARGETS.md`.
- Tirion cannot run the target's tests itself in headless mode (the permission prompt is denied under `fail-on-ask`), so the red writer cannot check its own test. The gate does that, in plain code.
- Omega on Windows is partial and has no network sandbox. We do not claim one.
- Tirion's exit code is not trusted as a verdict: in one real run Tirion exited 1 ("incomplete, recovery exhausted") after writing a correct failing test. The gate judges the files, not the exit code. See `docs/OMEGA_AND_TIRION_NOTES.md`.

## What is NOT VERIFIED

- Live mode beyond one finding: one real pull request (#1) was pushed, gated by SonarQube and merged. The new merge order (worktree removed first, no `--delete-branch`, remote branch deleted through `gh api`) is unit tested with fakes and has not met a real merge yet.
- Whether SonarQube Cloud now reports our own repo's findings as closed after the Tirion fixes (needs a push and an analysis).
- Fix quality across many findings. The local rehearsal covered one expressCart finding; see `docs/TIRION_LOG.md` for what happened.
- Most expressCart taint findings (log injection, DOM XSS, stack trace) are expected to end as "could not prove". The plan and reasons are in `docs/FINDINGS_PLAN.md`.
- A 6 hour unattended run and a real patrol cycle against SonarQube Cloud. Nothing has run longer than a few minutes.
- Token and dollar numbers. The log records Tirion model steps only.

## Built during the hackathon

- Event: WeMakeDevs Night Shift, 17 Dec 2026 to 23 Dec 2026 23:59 IST.
- First commit: 18 Dec 2026. No code from before the event.
- License: MIT.
