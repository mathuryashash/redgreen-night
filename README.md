# RedGreen Night

Overnight agents that fix only the security issues they can prove: a failing attack test first, a Tirion fix, and a plain-code gate (attack test green, old tests green, SonarQube Cloud gate passing). Built for WeMakeDevs Night Shift (17-23 Dec 2026).

Status: stage 1 is built and runs in dry-run mode only. Nothing here has been pointed at a real target, a real SonarQube Cloud project or a real merge yet. See "What is NOT VERIFIED" below.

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

Useful flags for `node src/cli.mjs`: `--run-id <id>` (restart with the same id to resume), `--max-findings N`, `--max-model-requests N`, `--wall-clock-minutes N`, `--poll-interval-ms`, `--sonar-timeout-ms`, `--step-delay-ms`, `--config file.json`.

Live mode (`--live --i-understand-this-pushes --target <repo>`) exists in code and is not enabled or verified in stage 1.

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
- Omega on Windows is partial and has no network sandbox. We do not claim one.
- Tirion's exit code is not trusted as a verdict: in one real run Tirion exited 1 ("incomplete, recovery exhausted") after writing a correct failing test. The gate judges the files, not the exit code. See `docs/OMEGA_AND_TIRION_NOTES.md`.

## What is NOT VERIFIED

- Live mode: pushing, `gh pr create`, `gh pr merge --match-head-commit`, the SonarQube polling against a real pull request. Only unit tested with fakes.
- Real fix quality of any model. One Tirion red-writer run was done (see notes), no Tirion fixer run.
- Whether SonarQube Cloud reports the same findings the local scan estimated.
- A 6 hour unattended run. Nothing has run longer than a few minutes.
- Token and dollar numbers. The log records Tirion model steps only.

## Built during the hackathon

- Event: WeMakeDevs Night Shift, 17 Dec 2026 to 23 Dec 2026 23:59 IST.
- First commit: 18 Dec 2026. No code from before the event.
- License: MIT.
