# Tirion log (evidence that code was written with Tirion)

Every line below comes from a real `tirion.exe --prompt` run on this PC. Transcript summaries are kept in build/ (outside the repo) as `tirion_*.log` and `tirion_*.json`. Dollar figures are Tirion's notional estimates; the runs were covered by the Claude Code subscription.

| # | Date (IST) | Session id | Task | Duration | Model | Tool calls | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2026-12-18 | not recorded in the notes | Stage 1 smoke: red-writer prompt on the demo target (see docs/OMEGA_AND_TIRION_NOTES.md) | 53 s | claude-sonnet-5-5 | 6 | wrote a failing attack test |
| 2 | 2026-12-18 | sess_e9af5cedf10d7720 | Fix our own SonarQube issues: new src/safe-exec.mjs, call sites in git, testrun, tirion, plug-test, tirion-smoke, new tests | 6m 33s | claude-sonnet-5-5 | 21 (1 failed) | wrote the code. Tirion could not run `npm test` itself (non-interactive permission denied), so the suite was run by hand afterwards |

Raw summary line for run 2:

`tirion: failed after 6m 33s, 21 tool calls, 1 failed, 14 files, claude-sonnet-5-5, 473,466 input and 23,139 output tokens, $0.56, session sess_e9af5cedf10d7720`

Honest notes
- Run 2 reported `failed` only because of the denied test-run permission. After it, one unit test in tests/safe-exec.test.mjs compared a Windows path with a case difference (`.CMD` vs `.cmd`); a human fixed that one assertion line. `npm test` then gave 83 pass, 0 fail.
- Whether SonarQube Cloud now reports these issues as closed is NOT VERIFIED until the commit is pushed and analysed.
