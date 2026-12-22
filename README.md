# RedGreen Night

Overnight agents that fix only the security issues they can prove: a failing attack test first, a Tirion fix, and a plain-code gate (attack test green, old tests green, SonarQube Cloud gate passing). Built for WeMakeDevs Night Shift (17-23 Dec 2026).

Status: entry for WeMakeDevs Night Shift. The full `--live` pipeline (fetch, red, fix, local gate, push, pull request, SonarQube Cloud pull request gate, merge) has run for real against [our fork of expressCart](https://github.com/mathuryashash/expressCart) in four long runs:

| Run | Length | What it showed | Result |
| --- | --- | --- | --- |
| `night-3` | 7.00 h, 18 patrol cycles, one process, no restart | a long patrol run, and a real bug (see "Patrol mode") | merged 6, refused 18, could not prove 3, error 7 |
| `night-4` | 3.13 h | a live pull-the-plug: killed with `taskkill /F /T` in the middle of a fix, then resumed | merged 1, refused 7 (all `SONAR_STALE`, a closed-pull-request reuse bug, fixed), could not prove 3 |
| `night-5` | 2.50 h, 4 patrol cycles | the same code after both fixes | merged 10, refused 8, could not prove 3 |
| `team-2` | 7.00 h wall clock (includes a 3.6 h outage), 4 patrol cycles | a team night: simulated teammates working in the repo, a hold, a freeze, a kill and a resume (see "Team night (team-2)") | merged 4, refused 3, could not prove 4, error 1, held 1 |

22 pull requests are merged on the fork by RedGreen: #1 from the earlier short run `live-check-3`, plus 6 (night-3), 1 (night-4), 10 (night-5) and 4 (team-2: #47, #50, #51, #52). Each was merged only after the SonarQube Cloud pull request gate was green for that exact commit. 4 pull requests (#34, #36, #38, #40, from night-5) are still open because SonarQube refused them, and #49 (team-2) is open because a teammate put a hold on it. The logs are in `runs/` (the same files are in `docs/evidence/`), each night has a morning report there, and `docs/TIMELINE_night-3.md`, `docs/TIMELINE_night-4.md` and `docs/TIMELINE_team-2.md` are readable tables made from the logs.

This repo's own SonarQube Cloud project (`mathuryashash_redgreen-night`): quality gate OK, 0 open issues. 21 issues were closed. 19 of them were closed by code changes. 2 (S4790 in `tests/fixtures/demo-target/lib/hash.mjs` and S2245 in `tests/fixtures/demo-target/lib/token.mjs`) were closed by excluding the intentionally vulnerable demo target from analysis in `.sonarcloud.properties`, not by fixing them. The target project, `mathuryashash_expressCart`, still has open issues on master. The claim is about the pull request gates, not about master. See "What is NOT VERIFIED" below.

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

## Roles and hand-offs

RedGreen Night is one Omega durable workflow per finding, run as a relay of named roles. Each role hands the next one a file or a record, not a promise:

| Role | Who | Receives | Hands on |
| --- | --- | --- | --- |
| Scout | plain code | SonarQube Cloud findings | one finding |
| Team guard | plain code | the finding, before red; the green pull request, before merge | go on, or skip, hold or refuse with a reason code |
| Red agent | Tirion session | the finding | a committed attack test that fails on the base |
| Fix agent | Tirion session, own git worktree | the failing test | a fix commit |
| Gatekeeper | plain code | the fix commit | pass, or a reason code |
| Courier | plain code | a passing fix | one branch, one pull request |
| Referee | plain code | the SonarQube pull request gate for that exact commit | merge, or refuse with a reason code |
| Scribe | plain code | the decision | one line in `run.jsonl` |

Only the Red agent and the Fix agent are models, and both are Tirion sessions. They are not Omega agents. Omega runs the relay and saves it after every step, but it does not run the models here: the workflow is made of plain tool steps and Omega had no model provider on this PC (see `docs/OMEGA_AND_TIRION_NOTES.md`). The role names are labels for the steps; the roles do not talk to each other freely. The workflow passes artifacts through saved step results, which is what lets a kill be survived. The same names are used by `npm run timeline`.

## Working next to people

A real team does not stop working while a bot patrols the repository, so RedGreen Night checks for people before it spends a model call or merges anything. All of this is plain code in the `team_guard` and `merge_guard` steps, saved and replayed like every other step. It is on by default and can be switched off with `team.enabled` in the config or `--no-team`.

1. Open pull requests from people. Any open pull request whose head branch does not start with the bot's prefix (`redgreen/`) is a human one. If it changes the file a finding is about, the finding is skipped before the red step with `HUMAN_PR_OVERLAP` and the pull request number. Tirion is not called.
2. Frozen paths. The file `.redgreen/freeze.txt` on the fresh base branch lists globs, one per line, `#` for comments. A finding in a matching file is skipped with `FROZEN_PATH`.
3. Holds. After the SonarQube gate is green and before the merge, the bot's pull request is checked for the label `redgreen:hold` or for a `/hold` comment with no later `/unhold`. If there is one, nothing is merged, the outcome is `held` with `TEAM_HOLD`, the pull request stays open, and the bot leaves exactly one comment explaining why. The comment is keyed in the effect ledger and carries a marker, so a restart does not post it twice.
4. A base that moved. If the pull request is behind the base branch, the bot calls GitHub's update-branch once, waits for SonarQube to judge the new head commit, and merges only that commit. If the update fails or conflicts, it refuses with `BASE_CONFLICT` and leaves the pull request open.

Patrol also notices a merged finding that comes back (same rule and file, a line within three lines, a new SonarQube key). It logs `finding_reopened` with the earlier pull request number and processes the finding again. The morning report has a "Team signals" section listing what was skipped, held, updated or reopened, with links to the pull requests. The dry run shows two skips, one hold and one branch update on fixtures. That is a demo of the plumbing; the checks against GitHub are exercised in the tests with a fake `gh`.

A held pull request is left for people: once the finding is recorded as held, the run does not come back to merge it after an `/unhold`.

## Team night (team-2)

To see the team guard against something more than test fixtures, I ran one live night (`team-2`, 22 Dec, 13:18 IST start, 7.00 h wall clock) while a small harness, `swarm/`, played teammates in the expressCart fork. They are simulated: language-model prompts plus one script, all acting through my single GitHub account, labelled `[sim:<Name>]` or "(simulated teammate)". No real person took part.

Result: merged 4 (#47, #50, #51, #52), refused 3, could not prove 4, error 1, held 1. What happened:

- Marcus (simulated reviewer) put a `/hold` on bot PR #49. SonarQube had passed it. RedGreen's check said `TEAM_HOLD` and did not merge. The PR is still open.
- Dana (simulated lead) froze `lib/payments` in `.redgreen/freeze.txt` and pushed to master. RedGreen saw its base move and rebased a fix onto it.
- Sam (simulated on-call) killed the RedGreen process tree during a fix step and restarted the same run id. The log's `run_resumed` names the step (`fix`); the finished steps were not redone.
- Leo (simulated careless developer) pushed to master, reverted a merged bot fix, and pushed a path traversal in `routes/sim-download.js`. After the resume, patrol found it, wrote a failing attack test, fixed it, and merged #52 once SonarQube said OK.

The night also found a real bug in RedGreen. After the base moved, it rebased a fix and then refused it as `FORBIDDEN_FILES` because it counted its own attack test as a changed file. Fixed in `7e897bb` with a regression test. The refused finding was not re-run.

Honest gaps:

- The teammates are simulated and on one account. This shows how the guard reacts to human-like activity, not real teamwork.
- An earlier attempt, `team-1`, was aborted after about 10 minutes (leftover `night-5` worktrees held branches, and a simulated PR on `routes/admin.js` would have parked most of the backlog). It did log one live `HUMAN_PR_OVERLAP` skip on PR #45. In `team-2` no finding was skipped: the overlap and frozen-path skips were not seen live in that run.
- The 1 error in `team-2` came from leftover `night-5` remote branches (push rejected).
- The host's background-process cleanup stopped RedGreen and the swarm at about 15:43 IST (not RedGreen itself). I resumed the run at 19:21 IST with the same run id, after about 3.6 h of downtime. Wall clock counts from the first start. The swarm was not restarted, so its plan ended early.

Evidence: [report](docs/evidence/team-2-morning-report.md), [timeline](docs/TIMELINE_team-2.md) (made by `tools/team_timeline.mjs`), the swarm harness and how to run it dry or live in [swarm/](swarm/README.md), and its logs in `runs/team-2/swarm/`.

## Run it

Needs Node 22.18 or newer. Windows 11 is the tested platform.

```
npm ci                        # or npm install
npm test                      # unit and integration tests (node --test), 154 tests, about 4 minutes
npm run dry-run               # whole pipeline on the built-in demo target, nothing leaves the machine (about 1 minute)
npm run report                # builds MORNING_REPORT.md from the latest run's log
npm run timeline -- runs/night-3/run.jsonl   # readable table of a run: who did what, when, which log line
npm run plug-test             # kills the orchestrator twice mid-step and checks it resumes (about 1 to 1.5 minutes, dry run)
```

`npm run dry-run` passes `--poll-interval-ms 500 --sonar-timeout-ms 10000`. Without those two flags the scripted "stale SonarQube analysis" finding waits for the default 20 minute timeout (21.7 minutes measured in a clean clone), which looks like a hang. The result is the same either way: merged 2, refused 4, could not prove 1.

Useful flags for `node src/cli.mjs`: `--run-id <id>` (restart with the same id to resume), `--max-findings N`, `--max-model-requests N`, `--wall-clock-minutes N`, `--patrol-minutes N`, `--only-rule a,b`, `--poll-interval-ms`, `--sonar-timeout-ms`, `--step-delay-ms`, `--config file.json`.

Only one process may write a run at a time. A `run.lock` file in the run folder holds the pid; a second start on the same run id is refused while that pid is alive, and a lock left by a killed process is ignored.

## Pull the plug yourself

Automatic: `npm run plug-test`. It ends with `plug test PASSED: 21/21 checks`. It is a dry run: the model steps and SonarQube verdicts are scripted, the worktrees, tests, gate, checkpoints and kills are real. On macOS and Linux it uses `SIGKILL` instead of `taskkill`, but only Windows 11 has been tested.

By hand, two terminals, from the repo root, after `npm ci`:

1. Terminal A: `node src/cli.mjs --dry-run --run-id my-plug --max-findings 3 --step-delay-ms 1500 --poll-interval-ms 500 --sonar-timeout-ms 10000`
2. Terminal B: wait until `runs/my-plug/run.jsonl` has a `step_started` line for `fix` or `push_pr`. Take the node pid from the `process_started` line and kill it hard. In cmd or PowerShell: `taskkill /F /T /PID <pid>`. In Git Bash: `MSYS_NO_PATHCONV=1 taskkill /F /T /PID <pid>`. Without that variable Git Bash rewrites `/F` and the kill silently fails, the first process keeps running, and the second start is then refused by the lock. Check that terminal A has stopped.
3. Terminal A: run the same command again with the same `--run-id my-plug`.
4. Look for: one `run_resumed` line naming the step that was in flight, `step_replayed` lines for finished work, the interrupted step started again as attempt 2, earlier steps started once, and one `run_finished`. `npm run timeline -- runs/my-plug/run.jsonl` prints this as a table.
5. Open `runs/my-plug/effects.jsonl`: each `pr:` and `merge:` key appears once.

### Real target, local only

```
npm run expresscart-tests     # expressCart's own suite against an in-memory MongoDB (no MongoDB install)
node src/cli.mjs --live-local --config config/expresscart.night.json --only-rule jssecurity:S2083 --max-findings 1 --run-id try-1
```

`--live-local` is the safe rehearsal: real SonarQube findings are fetched, a real Tirion session writes the attack test, a real Tirion session writes the fix, and the real local gate runs the attack test and the old suite. It never pushes, never opens a pull request, never merges, and the SonarQube step is recorded as SKIPPED. A change that passes the local gate ends as `local_pass_sonar_skipped`, which is explicitly not a pass. Needs the target cloned at the path in the config and `npm install --ignore-scripts` run once inside it.

`--live` needs more than a clone of this repo: the fork cloned at the path in the config, `gh` logged in with push rights to it, a `SONAR_TOKEN` environment variable for SonarQube Cloud, and Tirion installed and signed in. The path to `tirion.exe` is hard coded in `src/safe-exec.mjs` for this PC, so the live path will not run on another machine without editing it. A judge can verify the live runs from the logs and the public pull requests, and can run everything else (tests, dry run, plug test) from a clean clone.

`config/expresscart.night.json` is the config for the real night (target path, project key `mathuryashash_expressCart`, branch prefix `redgreen/`, attack test location, old suite command, rules S2083, S2631, S6776, S5145, S7044 and javascript:S4502 (CSRF) in that order, at most 40 findings, 7 hour wall clock, patrol every 10 minutes). The real night is `node src/cli.mjs --live --i-understand-this-pushes --config config/expresscart.night.json`.

### Patrol mode

Without patrol the run ends when the findings queue is empty, which is about 8 minutes per finding. With `--patrol-minutes N` (config key `patrolIntervalMs`, 0 = off) a drained queue is not the end: the run records `patrol_idle`, sleeps N minutes, fetches the SonarQube findings again (a fresh analysis after each merge), and works only on findings it has not seen in this run. A finding counts as seen when its key OR its rule, file and line match one already started or finished, so an issue that SonarQube re-keys after a merge is not redone. This repeats until `limits.wallClockMs`, then the run stops cleanly with `run_finished stopped=wallClockMs`. `maxFindings` and `maxModelRequests` also end a patrol.

Each cycle is durable. `patrol_idle` holds the wake-up time and is written before the sleep, so a kill during the sleep resumes with the remaining time, not from zero. The fetch of a cycle is saved in the ledger, so a restart in the middle of a cycle works on the same list and never repeats a finished finding. The morning report has a "Patrol cycles" section: cycles completed, interval, new findings per cycle, and any cycle that was interrupted while sleeping. Dry-run check: `node src/cli.mjs --dry-run --only-rule javascript:S2083 --patrol-minutes 0.05 --wall-clock-minutes 1 --run-id patrol-dry`. Patrol is covered by unit tests with a fake clock, and the live run `night-3` patrolled for real: 7.00 hours in one process against the expressCart fork, 18 patrol cycles, stopped at the wall clock. Its full log and morning report are in `docs/evidence/`.

What `night-3` got wrong. Of its 34 findings, 18 were refused: 15 because the SonarQube Cloud gate failed on the pull request (`SONAR_ERROR`, pull requests #15 to #29) and 3 because the attack test still failed after a fix that changed no files (`ATTACK_STILL_FAILS`, no pull request). 7 more ended as `error`: GitHub reported the pull request as not mergeable (#3 to #7, #12, #13). My diagnosis is that finding branches were cut from the run-start base, so they were stale and SonarQube flagged already-fixed code. The log does not prove that cause by itself; what supports it is that the fresh-base change (commit e24203b) was followed by no `SONAR_ERROR` in `night-4` and by 10 merges in `night-5`. `night-5` still had 4 `SONAR_ERROR` refusals, which are new, unexplained failures and are listed below.

Pull-the-plug, live: in run `night-4` the orchestrator was killed with `taskkill /F /T` while Tirion was writing a fix. The restart with the same run id logged `run_resumed` naming the interrupted `fix` step (attempt 1, 70.9 s of downtime), did not repeat the attack step, and ran the `fix` step again as attempt 2. Be careful what "again" means here: in the log (line 54) that second Tirion call exited with code 2 and 0 model steps, yet a fix commit was made. The commit step takes whatever is in the worktree, so the commit most likely came from edits the first Tirion call had already written before the kill (my assumption; I did not verify that the first Tirion process outlived the kill). The gate then judged those files by itself (attack test green, 86 of 86 old tests, SonarQube PR gate green) and the finding merged as expressCart PR #30, so the merge was earned, but Tirion did not redo the work. Log: `docs/evidence/night-4.run.jsonl`, readable form: `docs/TIMELINE_night-4.md`.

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

A step that was in flight is run again from its start. That is the honest cost of a hard kill and the report states it. Importing Omega takes about 9 to 16 seconds on this PC (8.6 s in the night-4 log, 15.6 s measured by hand), and every restart pays it.

`npm run plug-test` starts a dry run, kills the process tree with `taskkill /F /T` twice (once right after the pull request effect was written but before the step was saved, once in the middle of the fixer step), restarts each time with the same run id, and then checks from the log: the restart names the exact step that was in flight, Omega resumes at that step, that step is started again as attempt 2, earlier steps are not repeated, no step finished twice, each finding is recorded once, and there is exactly one pull request effect per finding.

## The gate

`src/gate.mjs` is a pure module (no files, no network, no clock, no model) with `node --test` cases for every refusal path: attack test passes on base, attack test crashes or times out on base, attack test still fails after the fix, old tests fail, old tests not run or timed out, empty change, forbidden files (including `..`, absolute paths, Windows separators and case tricks), too many files, Sonar status ERROR, analysis missing, analysis for a stale commit, pending, timeout, and Sonar never consulted. Any missing or malformed input is a refusal.

## Would you leave it running?

Short answer: on a fork or a scratch branch, yes. Pointed straight at a production repo with merge rights, not yet.

What makes it safe to leave alone:
- Nothing is merged on the model's say-so. Merging is plain code that needs the attack test to fail before the fix and pass after it, all 86 expressCart tests to pass, no test, CI or Sonar config touched, and a green SonarQube Cloud pull request gate on the exact commit.
- It refuses by default. In night-5, 11 of 21 findings were not merged, each with a reason code in the log.
- It survives being killed. A kill mid-step is logged as `run_resumed`, the step is run again, and outside effects are keyed so a pull request is never opened twice (night-4, PR #30).
- The log is readable. Every line in the morning report cites its source line in `run.jsonl`.

What a team lead should still worry about:
- The checks prove that one attack test now passes and the old suite still passes. They do not prove the fix is the one a human would write, or that screens outside the test suite still work. The 86 tests do not click through the admin UI.
- Merges go to a fork, with no human review. For a real repo I would turn the final merge into "approve and leave the pull request open" and let a person press the button.
- The SonarQube gate checks the quality of new code. It does not check behaviour.
- Some fixes are strict by design. For example the Verifone fix (PR #33) rejects any gateway transaction id that is not letters, digits, underscore or dash. If a real gateway sends another character, payments would fail loudly rather than silently.
- Attack tests that wait on a timer (500 ms in the CSRF tests) can be flaky on a slow machine.
- Cost per night is not measured. Token and dollar numbers are NOT VERIFIED.
- Night-3 found a stale-base bug that sent 15 pull requests to a failed gate and left 7 unmergeable. A long run will find more bugs like that, which is why the log matters.

## Honest limits

- Dry run replaces the red-writer, the fixer and SonarQube with scripted answers from `tests/fixtures/scenarios`. The git worktrees, the `node --test` runs, the gate, the checkpoints and the kills are real. The model steps and the Sonar verdicts are not. The report says so.
- The demo target in `tests/fixtures/demo-target` exists only for tests and the dry run. It is not the showcase target. The shortlist in `docs/TARGETS.md` is the 18 Dec plan; the run used expressCart.
- Tirion cannot run the target's tests itself in headless mode (the permission prompt is denied under `fail-on-ask`), so the red writer cannot check its own test. The gate does that, in plain code.
- Omega on Windows is partial and has no network sandbox. We do not claim one.
- Tirion's exit code is not trusted as a verdict: in one real run Tirion exited 1 ("incomplete, recovery exhausted") after writing a correct failing test. The gate judges the files, not the exit code. See `docs/OMEGA_AND_TIRION_NOTES.md`.
- `npm audit` reports 3 critical advisories, all in the MongoDB driver pulled in by the dev dependency `mongodb-memory-server`. It is used only by the local test harness for expressCart. It is not upgraded here because the fix is a breaking major version that I have not tested.

## What is NOT VERIFIED

- "Unattended". The `night-3` log shows one process for 7.00 hours with no restart. It does not show who was at the keyboard.
- Token and dollar numbers. The log records Tirion model steps and requests only.
- Fix quality across many findings. The gate proves an attack test passes and 86 old tests pass, and only a sample of the merged diffs (7 of the 22, among them #1, #2, #8, #31, #33, #35 and #44) was read by a reviewer, who found them sensible. The other diffs (including the 4 from team-2), and the admin pages that call the CSRF-protected routes in a browser, were not checked.
- The target `mathuryashash_expressCart` still has open SonarQube issues on master (102 open on 22 Dec). The merged pull requests passed their gates; master as a whole is not clean.
- Why 4 of night-5's pull requests failed the SonarQube gate (#34, #36, #38, #40, still open). The log does not record which gate condition failed.
- The effect of the stale-base fix beyond `night-4` and `night-5`.
- The session ids of Tirion session 1, of one killed fixer, and of the 22 Dec Tirion Desktop session (not recorded, see `docs/TIRION_LOG.md`).
- Anything on macOS or Linux.

## Built with Tirion and other AI tools

**Tirion** (WeMakeDevs Night Shift tool, signed in with a Claude Code subscription, model claude-sonnet-5-5).
- At runtime Tirion does every model step of the product. Each finding gets one headless `tirion --prompt` session to write the attack test and one to write the fix. The run logs in `runs/` record 131 `tirion_run` events: night-3 65, night-4 19, night-5 39, and 8 in earlier rehearsals.
- At build time Tirion wrote five sessions of this repo's own code (sessions 2, 8, 9, 10 and 11 in `docs/TIRION_LOG.md`) and, on 22 Dec, one live Tirion Desktop session fixed the last two SonarQube issues in this repo (S7773 and S8786, commit a4378a7). Counted from git, the four commits that say they were written with Tirion (3c58b7d, 355d15c, e1a3fbc, a4378a7) add 1,191 of the 4,180 lines of code, tests and config in `src`, `scripts`, `tests` and `config`, which is 28 percent.

**Claude, through the Hermes agent and Claude Code** (claude-sonnet-5-5), acting as my builder agent on my PC and working under my direction.
- It wrote most of the rest of the code: the Omega workflow and checkpoints, the gate, the dry-run adapter, the run log and morning report, the live adapter, the expressCart test harness, the fresh-base change (commit e24203b, no Tirion session) and the stale pull request fix. That is the larger share of the code (the other 72 percent of added lines, by the same count, sit in commits that are not Tirion sessions), and it was not written inside Tirion. I wrote the Tirion prompts with it, and I reviewed and ran everything.
- It also helped draft the README text, the form answers and the video edit.

**Omega** (`@future-agi/omega-core`) runs the durable workflow and its checkpoints.

**Whisper** (faster-whisper) was used only to time the video captions. **edge-tts** (a Microsoft Edge voice) was used only for an earlier draft of the video. The final video is in my own voice.

Not used: Vortex (the WeMakeDevs team said it is not needed, so Tirion was not connected to it), and no other code generator.

Every Tirion session, its session id, its result and what had to be done by hand afterwards (for example running `npm test`, because Tirion cannot run it under `fail-on-ask`) is in `docs/TIRION_LOG.md`.

## Third-party

- This repo is MIT licensed (`LICENSE`). Its npm dependencies are permissive (MIT, Apache-2.0 including `@future-agi/omega-core`, ISC, BSD-2-Clause, 0BSD).
- The expressCart target is MIT. It is not copied into this repo.
- `mongodb-memory-server` downloads a MongoDB server binary when the expressCart tests first run. That binary is licensed under the Server Side Public License (SSPL). It is downloaded to the local machine for tests and is not distributed with this repo.
- Tirion and Claude are tools used from the local machine and are not redistributed.

## Built during the hackathon

- Event: WeMakeDevs Night Shift, 17 Dec 2026 to 23 Dec 2026 23:59 IST.
- First commit: 18 Dec 2026. No code from before the event.
- License: MIT.
