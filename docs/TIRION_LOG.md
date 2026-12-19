# Tirion log (evidence that code was written with Tirion)

Every line below comes from a real `tirion.exe --prompt` run on this PC. Transcript summaries are kept in build/ (outside the repo) as `tirion_*.log` and `tirion_*.json`. Dollar figures are Tirion's notional estimates; the runs were covered by the Claude Code subscription.

| # | Date (IST) | Session id | Task | Duration | Model | Tool calls | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2026-12-18 | not recorded in the notes | Stage 1 smoke: red-writer prompt on the demo target (see docs/OMEGA_AND_TIRION_NOTES.md) | 53 s | claude-sonnet-5-5 | 6 | wrote a failing attack test |
| 2 | 2026-12-18 | sess_e9af5cedf10d7720 | Fix our own SonarQube issues: new src/safe-exec.mjs, call sites in git, testrun, tirion, plug-test, tirion-smoke, new tests | 6m 33s | claude-sonnet-5-5 | 21 (1 failed) | wrote the code. Tirion could not run `npm test` itself (non-interactive permission denied), so the suite was run by hand afterwards |
| 3 | 2026-12-18 | sess_ba13e20a2bd43b0a | live-local-1, expressCart S2083, red writer | 121 s | claude-sonnet-5-5 | 4 | wrote a failing attack test |
| 4 | 2026-12-18 | sess_e0b57415a81b2f43 | live-local-1, fixer | 494 s | claude-sonnet-5-5 | 8 (1 error) | wrote a correct fix (exit 1, not trusted); the local gate then hit a hung test harness and refused |
| 5 | 2026-12-18 | sess_ea2bd09d6c71e418 | live-local-2, red writer | 161 s | claude-sonnet-5-5 | 4 | test written; the run was killed by hand in the fixer step (session id of that fixer not recorded) |
| 6 | 2026-12-18 | sess_716e7c74bdf6e731 | live-local-3, red writer | 77 s | claude-sonnet-5-5 | 4 | wrote a failing attack test, proved on the unchanged code |
| 7 | 2026-12-18 | sess_97a75aaea9ef733d | live-local-3, fixer | 108 s | claude-sonnet-5-5 | 7 (1 error) | wrote the fix; local gate passed (attack test green, old suite 86 of 86) |

Runs 3 to 7 are from `runs/live-local-*/tirion/*.json` (result files written by Tirion). Run 2 above is the one that fixed our own SonarQube issues. One more fixer session in live-local-2 was started and killed by hand, so Tirion sessions started in stage 2 total 8 (1 own-repo, 7 expressCart rehearsal), 7 of them with a recorded result file.

Raw summary line for run 2:

`tirion: failed after 6m 33s, 21 tool calls, 1 failed, 14 files, claude-sonnet-5-5, 473,466 input and 23,139 output tokens, $0.56, session sess_e9af5cedf10d7720`

Honest notes
- Run 2 reported `failed` only because of the denied test-run permission. After it, one unit test in tests/safe-exec.test.mjs compared a Windows path with a case difference (`.CMD` vs `.cmd`); a human fixed that one assertion line. `npm test` then gave 83 pass, 0 fail.
- Whether SonarQube Cloud now reports these issues as closed is NOT VERIFIED until the commit is pushed and analysed.

| 8 | 2026-12-18 | sess_28ff2b85a98d8088 | Cut Sonar taint paths (S8707/S8705): frozen tool-id table in safe-exec, tirion-smoke without argv paths, readTirionResult by checked run id, git `--` separators, tests | 5m 37s | claude-sonnet-5-5 | 26 (3 incomplete) | wrote all 12 files; the provider stream dropped at the very end (exit failed), so Tirion did not report. `npm test` run by hand afterwards: 93 pass, 0 fail. No manual code edits. Sonar re-analysis NOT VERIFIED until pushed |

## Stage 3: patrol mode and merge fix

| # | Date (IST) | Session id | Task | Duration | Model | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 9 | 2026-12-19 | sess_92daa7a72c47ea16 | Patrol mode: new src/patrol.mjs (dedupe by id and by rule+file+line, remaining sleep), `--patrol-minutes`, durable patrol cycles in the orchestrator (patrol_idle, ledgered fetch, patrol_cycle, patrol_cycle_done), tests/patrol.test.mjs | 2m 51s | claude-sonnet-5-5 | wrote all code and 13 tests. Reported `cancelled` because it tried a shell command that fail-on-ask denied; the files were complete. Run by hand afterwards: 13 of 13 pass. No manual edits |
| 10 | 2026-12-19 | sess_655c988f36830d67 | Merge vs worktree: remove worktree first, merge without `--delete-branch`, delete remote branch through `gh api`, delete local branch; morning report "Patrol cycles" section; night config (S4502, maxFindings 40, patrolIntervalMs); tests | 2m 04s | claude-sonnet-5-5 | completed, 14 files. No manual code edits |
| 11 | 2026-12-19 | sess_7ec58b9cd7efa074 | Dry adapter honours findingRules (so a one-finding dry run can show patrol cycles inside a 1 minute wall clock); tests/dry-rules.test.mjs | 51 s | claude-sonnet-5-5 | completed. No manual edits |

After the three sessions `npm test` gives 119 pass, 0 fail (was 93). Humans wrote the README text for this stage and the session prompts only. Not run: a real `--live` patrol, a real merge with the new order.

## Stage 4: fresh base per finding

No Tirion session was used for this change: it was written by hand by the Hermes subagent in the `repo-fix` worktree (a Tirion run in the same machine as the live night was not worth the risk and cost for a small change). `npm test` gives 128 pass, 0 fail (was 119). Not run: a real `--live` night with the fix; the effect on SonarQube PR analysis is NOT VERIFIED.
