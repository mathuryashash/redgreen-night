# Timeline: night-3

- Mode: live, started 2026-12-19T08:15:52.213Z, finished 2026-12-19T15:15:52.242Z (420.2 min wall clock)
- Log lines: 1546. Processes: 1 (11512). Restarts after a kill: 0.
- Result: {"merged":6,"refused":18,"could_not_prove":3,"error":7,"local_pass_sonar_skipped":0}, stopped by wallClockMs, 18 patrol cycles.
- Heartbeats folded: 418. Checkpoints folded: 319 (one per step, written by Omega).

## Outcomes

| Outcome | Findings |
| --- | --- |
| merged | 6 |
| error | 7 |
| could_not_prove | 3 |
| refused | 18 |

## What happened, in order

| Clock | Elapsed | Line | Who | What |
| --- | --- | --- | --- | --- |
| 08:15:52 | +0h00 | L3 | run | started (live), limits {"maxFindings":40,"maxModelRequests":900,"wallClockMs":25200000,"testTimeoutMs":420000} |
| 08:17:16 | +0h02 | L7 | Scout | finding Hkrvlw jssecurity:S2631 routes/admin.js:825 |
| 08:18:54 | +0h03 | L13 | Red agent (Tirion) | Hkrvlw/red done in 1.6 min: attack test test/specs/redgreen_abb4d9b6.js fails on the unchanged code ([Fail] Search input must not be exec... |
| 08:21:07 | +0h05 | L19 | Fix agent (Tirion) | Hkrvlw/fix done in 2.2 min: fix commit c90ae41 changes routes/admin.js |
| 08:22:40 | +0h07 | L23 | Gatekeeper (plain code) | Hkrvlw/local_gate done in 1.5 min: attack test passes, old suite 86/86 pass, files allowed |
| 08:22:52 | +0h07 | L26 | Courier (plain code) | Hkrvlw/push_pr done in 11 s: opened PR 2 for c90ae41 |
| 08:23:55 | +0h08 | L35 | SonarQube PR gate | Hkrvlw/poll_sonar done in 64 s: SonarQube PR gate: ok (OK for c90ae41) |
| 08:24:05 | +0h08 | L39 | Referee (plain code) | Hkrvlw/decide done in 10 s: gate says merge, merged |
| 08:24:05 | +0h08 | L42 | Scribe | **merged** Hkrvlw |
| 08:24:06 | +0h08 | L47 | Scout | finding Hkrvlv jssecurity:S2631 routes/admin.js:826 |
| 08:25:52 | +0h10 | L53 | Red agent (Tirion) | Hkrvlv/red done in 1.8 min: attack test test/specs/redgreen_93a3f4d2.js fails on the unchanged code ([Fail] Admin search must not run use... |
| 08:27:19 | +0h12 | L58 | Fix agent (Tirion) | Hkrvlv/fix done in 87 s: fix commit c834959 changes routes/admin.js |
| 08:28:55 | +0h13 | L63 | Gatekeeper (plain code) | Hkrvlv/local_gate done in 1.6 min: attack test passes, old suite 86/86 pass, files allowed |
| 08:29:06 | +0h13 | L66 | Courier (plain code) | Hkrvlv/push_pr done in 11 s: opened PR 3 for c834959 |
| 08:30:11 | +0h15 | L74 | SonarQube PR gate | Hkrvlv/poll_sonar done in 64 s: SonarQube PR gate: ok (OK for c834959) |
| 08:30:15 | +0h15 | L77 | Referee (plain code) | Hkrvlv/decide FAILED: gh pr merge 3 failed: X Pull request mathuryashash/expressCart#3 is not mergeable: the me... |
| 08:30:19 | +0h15 | L79 | Referee (plain code) | Hkrvlv/decide FAILED: gh pr merge 3 failed: X Pull request mathuryashash/expressCart#3 is not mergeable: the me... |
| 08:30:19 | +0h15 | L81 | Scribe | **error** Hkrvlv: workflow failed: "failed" |
| 08:30:19 | +0h15 | L82 | Scout | finding Hkrvlt jssecurity:S2631 routes/admin.js:829 |
| 08:33:53 | +0h18 | L90 | Red agent (Tirion) | Hkrvlt/red done in 3.6 min: attack test test/specs/redgreen_9df4f077.js fails on the unchanged code ([Fail] Admin search does not run a n... |
| 08:41:52 | +0h26 | L101 | Fix agent (Tirion) | Hkrvlt/fix done in 8.0 min: fix commit 2e0f2a7 changes routes/admin.js |
| 08:43:19 | +0h28 | L106 | Gatekeeper (plain code) | Hkrvlt/local_gate done in 87 s: attack test passes, old suite 86/86 pass, files allowed |
| 08:43:31 | +0h28 | L109 | Courier (plain code) | Hkrvlt/push_pr done in 11 s: opened PR 4 for 2e0f2a7 |
| 08:44:14 | +0h29 | L116 | SonarQube PR gate | Hkrvlt/poll_sonar done in 43 s: SonarQube PR gate: ok (OK for 2e0f2a7) |
| 08:44:19 | +0h29 | L119 | Referee (plain code) | Hkrvlt/decide FAILED: gh pr merge 4 failed: X Pull request mathuryashash/expressCart#4 is not mergeable: the me... |
| 08:44:23 | +0h29 | L121 | Referee (plain code) | Hkrvlt/decide FAILED: gh pr merge 4 failed: X Pull request mathuryashash/expressCart#4 is not mergeable: the me... |
| 08:44:23 | +0h29 | L123 | Scribe | **error** Hkrvlt: workflow failed: "failed" |
| 08:44:23 | +0h29 | L124 | Scout | finding Hkrvlr jssecurity:S2631 routes/admin.js:830 |
| 08:46:04 | +0h30 | L130 | Red agent (Tirion) | Hkrvlr/red done in 1.7 min: attack test test/specs/redgreen_d9270fa2.js fails on the unchanged code ([Security] Admin search must not eva... |
| 08:50:09 | +0h34 | L138 | Fix agent (Tirion) | Hkrvlr/fix done in 4.1 min: fix commit 6df3764 changes routes/admin.js |
| 08:51:35 | +0h36 | L142 | Gatekeeper (plain code) | Hkrvlr/local_gate done in 86 s: attack test passes, old suite 86/86 pass, files allowed |
| 08:51:46 | +0h36 | L145 | Courier (plain code) | Hkrvlr/push_pr done in 11 s: opened PR 5 for 6df3764 |
| 08:52:29 | +0h37 | L152 | SonarQube PR gate | Hkrvlr/poll_sonar done in 43 s: SonarQube PR gate: ok (OK for 6df3764) |
| 08:52:32 | +0h37 | L155 | Referee (plain code) | Hkrvlr/decide FAILED: gh pr merge 5 failed: X Pull request mathuryashash/expressCart#5 is not mergeable: the me... |
| 08:52:36 | +0h37 | L157 | Referee (plain code) | Hkrvlr/decide FAILED: gh pr merge 5 failed: X Pull request mathuryashash/expressCart#5 is not mergeable: the me... |
| 08:52:36 | +0h37 | L159 | Scribe | **error** Hkrvlr: workflow failed: "failed" |
| 08:52:36 | +0h37 | L160 | Scout | finding Hkrvls jssecurity:S2631 routes/admin.js:833 |
| 08:54:24 | +0h39 | L166 | Red agent (Tirion) | Hkrvls/red done in 1.8 min: attack test test/specs/redgreen_76c949cc.js fails on the unchanged code ([Security] Search input must not be ... |
| 08:56:12 | +0h41 | L172 | Fix agent (Tirion) | Hkrvls/fix done in 1.8 min: fix commit 1351d8c changes routes/admin.js |
| 08:57:50 | +0h42 | L176 | Gatekeeper (plain code) | Hkrvls/local_gate done in 1.6 min: attack test passes, old suite 86/86 pass, files allowed |
| 08:58:02 | +0h42 | L179 | Courier (plain code) | Hkrvls/push_pr done in 12 s: opened PR 6 for 1351d8c |
| 08:58:45 | +0h43 | L186 | SonarQube PR gate | Hkrvls/poll_sonar done in 43 s: SonarQube PR gate: ok (OK for 1351d8c) |
| 08:58:49 | +0h43 | L189 | Referee (plain code) | Hkrvls/decide FAILED: gh pr merge 6 failed: X Pull request mathuryashash/expressCart#6 is not mergeable: the me... |
| 08:58:53 | +0h43 | L191 | Referee (plain code) | Hkrvls/decide FAILED: gh pr merge 6 failed: X Pull request mathuryashash/expressCart#6 is not mergeable: the me... |
| 08:58:53 | +0h43 | L193 | Scribe | **error** Hkrvls: workflow failed: "failed" |
| 08:58:53 | +0h43 | L194 | Scout | finding Hkrvlu jssecurity:S2631 routes/admin.js:834 |
| 09:00:34 | +0h45 | L200 | Red agent (Tirion) | Hkrvlu/red done in 1.7 min: attack test test/specs/redgreen_56a1ab95.js fails on the unchanged code ([Fail] Admin search must not execute... |
| 09:02:04 | +0h46 | L206 | Fix agent (Tirion) | Hkrvlu/fix done in 90 s: fix commit 34374fc changes routes/admin.js |
| 09:03:46 | +0h48 | L210 | Gatekeeper (plain code) | Hkrvlu/local_gate done in 1.7 min: attack test passes, old suite 86/86 pass, files allowed |
| 09:03:58 | +0h48 | L213 | Courier (plain code) | Hkrvlu/push_pr done in 12 s: opened PR 7 for 34374fc |
| 09:04:41 | +0h49 | L220 | SonarQube PR gate | Hkrvlu/poll_sonar done in 43 s: SonarQube PR gate: ok (OK for 34374fc) |
| 09:04:45 | +0h49 | L223 | Referee (plain code) | Hkrvlu/decide FAILED: gh pr merge 7 failed: X Pull request mathuryashash/expressCart#7 is not mergeable: the me... |
| 09:04:49 | +0h49 | L225 | Referee (plain code) | Hkrvlu/decide FAILED: gh pr merge 7 failed: X Pull request mathuryashash/expressCart#7 is not mergeable: the me... |
| 09:04:49 | +0h49 | L227 | Scribe | **error** Hkrvlu: workflow failed: "failed" |
| 09:04:49 | +0h49 | L228 | Scout | finding Hkrvl4 jssecurity:S2631 routes/order.js:64 |
| 09:08:37 | +0h53 | L236 | Red agent (Tirion) | Hkrvl4/red done in 3.8 min: attack test test/specs/redgreen_1dc8a093.js fails on the unchanged code ([Fail] Nested quantifiers in order s... |
| 09:10:32 | +0h55 | L242 | Fix agent (Tirion) | Hkrvl4/fix done in 1.9 min: fix commit d496cd4 changes routes/order.js |
| 09:12:04 | +0h56 | L247 | Gatekeeper (plain code) | Hkrvl4/local_gate done in 1.5 min: attack test passes, old suite 86/86 pass, files allowed |
| 09:12:16 | +0h57 | L250 | Courier (plain code) | Hkrvl4/push_pr done in 12 s: opened PR 8 for d496cd4 |
| 09:13:19 | +0h58 | L258 | SonarQube PR gate | Hkrvl4/poll_sonar done in 63 s: SonarQube PR gate: ok (OK for d496cd4) |
| 09:13:28 | +0h58 | L262 | Referee (plain code) | Hkrvl4/decide done in 9 s: gate says merge, merged |
| 09:13:28 | +0h58 | L265 | Scribe | **merged** Hkrvl4 |
| 09:13:28 | +0h58 | L270 | Scout | finding HkrvmU jssecurity:S6776 app.js:441 |
| 09:14:58 | +0h59 | L276 | Red agent (Tirion) | HkrvmU/red done in 1.5 min: could not prove: ATTACK_ERRORED_ON_BASE |
| 09:14:58 | +0h59 | L279 | Fix agent (Tirion) | HkrvmU/fix done in 0 s: skipped, no proof |
| 09:14:58 | +0h59 | L282 | Gatekeeper (plain code) | HkrvmU/local_gate done in 0 s: skipped, no proof |
| 09:14:58 | +0h59 | L285 | Courier (plain code) | HkrvmU/push_pr done in 0 s: nothing pushed (red) |
| 09:14:58 | +0h59 | L288 | SonarQube PR gate | HkrvmU/poll_sonar done in 0 s: not asked, refused earlier |
| 09:14:58 | +0h59 | L291 | Referee (plain code) | HkrvmU/decide done in 0 s: could_not_prove: ATTACK_ERRORED_ON_BASE |
| 09:14:58 | +0h59 | L294 | Scribe | **could_not_prove** HkrvmU ATTACK_ERRORED_ON_BASE: The attack test crashed on the unchanged code instead of failing an assertion, ... |
| 09:14:58 | +0h59 | L299 | Scout | finding Hkrvkp jssecurity:S5145 lib/payments/verifone.js:54 |
| 09:16:38 | +1h01 | L305 | Red agent (Tirion) | Hkrvkp/red done in 1.7 min: attack test test/specs/redgreen_49fa0fd9.js fails on the unchanged code ([Security] Gateway response data mus... |
| 09:18:32 | +1h03 | L311 | Fix agent (Tirion) | Hkrvkp/fix done in 1.9 min: fix commit 9c38dd4 changes lib/payments/verifone.js |
| 09:20:01 | +1h04 | L315 | Gatekeeper (plain code) | Hkrvkp/local_gate done in 90 s: attack test passes, old suite 86/86 pass, files allowed |
| 09:20:14 | +1h05 | L318 | Courier (plain code) | Hkrvkp/push_pr done in 12 s: opened PR 9 for 9c38dd4 |
| 09:20:56 | +1h05 | L325 | SonarQube PR gate | Hkrvkp/poll_sonar done in 42 s: SonarQube PR gate: ok (OK for 9c38dd4) |
| 09:21:06 | +1h05 | L329 | Referee (plain code) | Hkrvkp/decide done in 10 s: gate says merge, merged |
| 09:21:06 | +1h05 | L332 | Scribe | **merged** Hkrvkp |
| 09:21:06 | +1h05 | L337 | Scout | finding Hkrvks jssecurity:S5145 lib/payments/payway.js:29 |
| 09:22:57 | +1h07 | L343 | Red agent (Tirion) | Hkrvks/red done in 1.8 min: attack test test/specs/redgreen_c53d75e4.js fails on the unchanged code ([Security] Checkout input must not b... |
| 09:24:44 | +1h09 | L349 | Fix agent (Tirion) | Hkrvks/fix done in 1.8 min: fix commit 9d0f118 changes lib/payments/payway.js |
| 09:26:13 | +1h11 | L353 | Gatekeeper (plain code) | Hkrvks/local_gate done in 88 s: attack test passes, old suite 86/86 pass, files allowed |
| 09:26:24 | +1h11 | L356 | Courier (plain code) | Hkrvks/push_pr done in 11 s: opened PR 10 for 9d0f118 |
| 09:27:07 | +1h11 | L363 | SonarQube PR gate | Hkrvks/poll_sonar done in 43 s: SonarQube PR gate: ok (OK for 9d0f118) |
| 09:27:16 | +1h12 | L367 | Referee (plain code) | Hkrvks/decide done in 9 s: gate says merge, merged |
| 09:27:16 | +1h12 | L370 | Scribe | **merged** Hkrvks |
| 09:27:16 | +1h12 | L375 | Scout | finding Hkrvkt jssecurity:S5145 lib/payments/payway.js:55 |
| 09:29:22 | +1h14 | L382 | Red agent (Tirion) | Hkrvkt/red done in 2.1 min: could not prove: ATTACK_ERRORED_ON_BASE |
| 09:29:22 | +1h14 | L385 | Fix agent (Tirion) | Hkrvkt/fix done in 0 s: skipped, no proof |
| 09:29:22 | +1h14 | L388 | Gatekeeper (plain code) | Hkrvkt/local_gate done in 0 s: skipped, no proof |
| 09:29:22 | +1h14 | L391 | Courier (plain code) | Hkrvkt/push_pr done in 0 s: nothing pushed (red) |
| 09:29:22 | +1h14 | L394 | SonarQube PR gate | Hkrvkt/poll_sonar done in 0 s: not asked, refused earlier |
| 09:29:22 | +1h14 | L397 | Referee (plain code) | Hkrvkt/decide done in 0 s: could_not_prove: ATTACK_ERRORED_ON_BASE |
| 09:29:22 | +1h14 | L400 | Scribe | **could_not_prove** Hkrvkt ATTACK_ERRORED_ON_BASE: The attack test crashed on the unchanged code instead of failing an assertion, ... |
| 09:29:22 | +1h14 | L405 | Scout | finding Hkrvki jssecurity:S5145 lib/payments/blockonomics.js:52 |
| 09:30:55 | +1h15 | L411 | Red agent (Tirion) | Hkrvki/red done in 1.5 min: attack test test/specs/redgreen_816121b1.js fails on the unchanged code ([Security] Blockonomics insufficient... |
| 09:32:33 | +1h17 | L417 | Fix agent (Tirion) | Hkrvki/fix done in 1.6 min: fix commit f794dca changes lib/payments/blockonomics.js |
| 09:34:12 | +1h19 | L421 | Gatekeeper (plain code) | Hkrvki/local_gate done in 1.7 min: attack test passes, old suite 86/86 pass, files allowed |
| 09:34:24 | +1h19 | L424 | Courier (plain code) | Hkrvki/push_pr done in 12 s: opened PR 11 for f794dca |
| 09:35:07 | +1h19 | L431 | SonarQube PR gate | Hkrvki/poll_sonar done in 42 s: SonarQube PR gate: ok (OK for f794dca) |
| 09:35:17 | +1h20 | L435 | Referee (plain code) | Hkrvki/decide done in 10 s: gate says merge, merged |
| 09:35:17 | +1h20 | L438 | Scribe | **merged** Hkrvki |
| 09:35:17 | +1h20 | L443 | Scout | finding Hkrvkg jssecurity:S5145 lib/payments/blockonomics.js:65 |
| 09:38:29 | +1h23 | L451 | Red agent (Tirion) | Hkrvkg/red done in 3.2 min: attack test test/specs/redgreen_69492878.js fails on the unchanged code ([Security] Blockonomics callback mus... |
| 09:40:31 | +1h25 | L457 | Fix agent (Tirion) | Hkrvkg/fix done in 2.0 min: fix commit 1466e67 changes lib/payments/blockonomics.js |
| 09:42:04 | +1h26 | L461 | Gatekeeper (plain code) | Hkrvkg/local_gate done in 1.6 min: attack test passes, old suite 86/86 pass, files allowed |
| 09:42:15 | +1h27 | L464 | Courier (plain code) | Hkrvkg/push_pr done in 11 s: opened PR 12 for 1466e67 |
| 09:42:58 | +1h27 | L471 | SonarQube PR gate | Hkrvkg/poll_sonar done in 42 s: SonarQube PR gate: ok (OK for 1466e67) |
| 09:43:02 | +1h27 | L474 | Referee (plain code) | Hkrvkg/decide FAILED: gh pr merge 12 failed: X Pull request mathuryashash/expressCart#12 is not mergeable: the ... |
| 09:43:05 | +1h27 | L476 | Referee (plain code) | Hkrvkg/decide FAILED: gh pr merge 12 failed: X Pull request mathuryashash/expressCart#12 is not mergeable: the ... |
| 09:43:05 | +1h27 | L478 | Scribe | **error** Hkrvkg: workflow failed: "failed" |
| 09:43:05 | +1h27 | L479 | Scout | finding Hkrvkh jssecurity:S5145 lib/payments/blockonomics.js:69 |
| 09:44:33 | +1h29 | L485 | Red agent (Tirion) | Hkrvkh/red done in 87 s: attack test test/specs/redgreen_639a065c.js fails on the unchanged code ([Security] A payment address must no... |
| 09:46:26 | +1h31 | L491 | Fix agent (Tirion) | Hkrvkh/fix done in 1.9 min: fix commit f8e21ac changes lib/payments/blockonomics.js |
| 09:48:08 | +1h32 | L495 | Gatekeeper (plain code) | Hkrvkh/local_gate done in 1.7 min: attack test passes, old suite 86/86 pass, files allowed |
| 09:48:19 | +1h33 | L498 | Courier (plain code) | Hkrvkh/push_pr done in 12 s: opened PR 13 for f8e21ac |
| 09:49:23 | +1h34 | L506 | SonarQube PR gate | Hkrvkh/poll_sonar done in 64 s: SonarQube PR gate: ok (OK for f8e21ac) |
| 09:49:28 | +1h34 | L509 | Referee (plain code) | Hkrvkh/decide FAILED: gh pr merge 13 failed: X Pull request mathuryashash/expressCart#13 is not mergeable: the ... |
| 09:49:32 | +1h34 | L512 | Referee (plain code) | Hkrvkh/decide FAILED: gh pr merge 13 failed: X Pull request mathuryashash/expressCart#13 is not mergeable: the ... |
| 09:49:32 | +1h34 | L514 | Scribe | **error** Hkrvkh: workflow failed: "failed" |
| 09:49:32 | +1h34 | L515 | Scout | finding Hkrvk0 jssecurity:S5145 lib/payments/authorizenet.js:48 |
| 09:51:13 | +1h36 | L520 | Red agent (Tirion) | Hkrvk0/red done in 1.7 min: attack test test/specs/redgreen_3eb0e4f7.js fails on the unchanged code ([Security] Authorize.net decline log... |
| 09:55:34 | +1h40 | L529 | Fix agent (Tirion) | Hkrvk0/fix done in 4.3 min: fix commit da247e8 changes lib/payments/authorizenet.js |
| 09:57:08 | +1h41 | L533 | Gatekeeper (plain code) | Hkrvk0/local_gate done in 1.6 min: attack test passes, old suite 86/86 pass, files allowed |
| 09:57:20 | +1h42 | L536 | Courier (plain code) | Hkrvk0/push_pr done in 12 s: opened PR 14 for da247e8 |
| 09:58:02 | +1h42 | L543 | SonarQube PR gate | Hkrvk0/poll_sonar done in 42 s: SonarQube PR gate: ok (OK for da247e8) |
| 09:58:12 | +1h43 | L547 | Referee (plain code) | Hkrvk0/decide done in 10 s: gate says merge, merged |
| 09:58:12 | +1h43 | L550 | Scribe | **merged** Hkrvk0 |
| 09:58:12 | +1h43 | L555 | Scout | finding Hkrvkz jssecurity:S5145 lib/payments/authorizenet.js:58 |
| 09:59:57 | +1h44 | L561 | Red agent (Tirion) | Hkrvkz/red done in 1.7 min: attack test test/specs/redgreen_b962fed9.js fails on the unchanged code ([Security] Declined payment logging ... |
| 10:04:29 | +1h49 | L569 | Fix agent (Tirion) | Hkrvkz/fix done in 4.5 min: fix commit 44ba55b changes lib/payments/authorizenet.js |
| 10:06:04 | +1h50 | L574 | Gatekeeper (plain code) | Hkrvkz/local_gate done in 1.6 min: attack test passes, old suite 86/86 pass, files allowed |
| 10:06:15 | +1h51 | L577 | Courier (plain code) | Hkrvkz/push_pr done in 11 s: opened PR 15 for 44ba55b |
| 10:06:58 | +1h51 | L584 | SonarQube PR gate | Hkrvkz/poll_sonar done in 43 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 10:06:58 | +1h51 | L587 | Referee (plain code) | Hkrvkz/decide done in 0 s: refuse: SONAR_ERROR |
| 10:06:58 | +1h51 | L590 | Scribe | **refused** Hkrvkz SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 10:06:58 | +1h51 | L595 | Scout | finding Hkrvko jssecurity:S7044 lib/payments/verifone.js:38 |
| 10:08:33 | +1h53 | L601 | Red agent (Tirion) | Hkrvko/red done in 1.6 min: attack test test/specs/redgreen_baa8bdb9.js fails on the unchanged code ([Security] Verifone transaction_id m... |
| 10:10:23 | +1h55 | L606 | Fix agent (Tirion) | Hkrvko/fix done in 1.8 min: fix commit 8f09a6b changes lib/payments/verifone.js |
| 10:11:53 | +1h56 | L611 | Gatekeeper (plain code) | Hkrvko/local_gate done in 1.5 min: attack test passes, old suite 86/86 pass, files allowed |
| 10:12:05 | +1h56 | L614 | Courier (plain code) | Hkrvko/push_pr done in 11 s: opened PR 16 for 8f09a6b |
| 10:12:47 | +1h57 | L621 | SonarQube PR gate | Hkrvko/poll_sonar done in 43 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 10:12:47 | +1h57 | L624 | Referee (plain code) | Hkrvko/decide done in 0 s: refuse: SONAR_ERROR |
| 10:12:47 | +1h57 | L627 | Scribe | **refused** Hkrvko SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 10:12:47 | +1h57 | L632 | Scout | finding Hkrvlm javascript:S4502 routes/admin.js:641 |
| 10:14:54 | +1h59 | L638 | Red agent (Tirion) | Hkrvlm/red done in 2.1 min: attack test test/specs/redgreen_21f21234.js fails on the unchanged code ([Fail] Cross-site form post without ... |
| 10:19:29 | +2h04 | L646 | Fix agent (Tirion) | Hkrvlm/fix done in 4.6 min: fix commit 36c7181 changes routes/admin.js, routes/product.js |
| 10:20:56 | +2h05 | L651 | Gatekeeper (plain code) | Hkrvlm/local_gate done in 88 s: attack test passes, old suite 86/86 pass, files allowed |
| 10:21:09 | +2h05 | L654 | Courier (plain code) | Hkrvlm/push_pr done in 12 s: opened PR 17 for 36c7181 |
| 10:22:12 | +2h07 | L662 | SonarQube PR gate | Hkrvlm/poll_sonar done in 64 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 10:22:12 | +2h07 | L665 | Referee (plain code) | Hkrvlm/decide done in 0 s: refuse: SONAR_ERROR |
| 10:22:12 | +2h07 | L668 | Scribe | **refused** Hkrvlm SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 10:22:12 | +2h07 | L673 | Scout | finding Hkrvlg javascript:S4502 routes/admin.js:445 |
| 10:24:15 | +2h09 | L679 | Red agent (Tirion) | Hkrvlg/red done in 2.1 min: attack test test/specs/redgreen_7b83b714.js fails on the unchanged code ([Security] Menu order must not chang... |
| 10:25:44 | +2h10 | L685 | Fix agent (Tirion) | Hkrvlg/fix done in 89 s: fix commit ff299d2 changes routes/admin.js |
| 10:27:24 | +2h12 | L689 | Gatekeeper (plain code) | Hkrvlg/local_gate done in 1.7 min: attack test passes, old suite 86/86 pass, files allowed |
| 10:27:36 | +2h12 | L692 | Courier (plain code) | Hkrvlg/push_pr done in 12 s: opened PR 18 for ff299d2 |
| 10:28:40 | +2h13 | L701 | SonarQube PR gate | Hkrvlg/poll_sonar done in 64 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 10:28:40 | +2h13 | L704 | Referee (plain code) | Hkrvlg/decide done in 0 s: refuse: SONAR_ERROR |
| 10:28:40 | +2h13 | L707 | Scribe | **refused** Hkrvlg SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 10:28:40 | +2h13 | L712 | Scout | finding Hkrvlh javascript:S4502 routes/admin.js:455 |
| 10:32:04 | +2h16 | L719 | Red agent (Tirion) | Hkrvlh/red done in 3.4 min: attack test test/specs/redgreen_cacd87bc.js fails on the unchanged code ([Security] Validate permalink reject... |
| 10:36:26 | +2h21 | L727 | Fix agent (Tirion) | Hkrvlh/fix done in 4.4 min: fix commit ee40579 changes routes/admin.js, routes/product.js |
| 10:37:58 | +2h22 | L732 | Gatekeeper (plain code) | Hkrvlh/local_gate done in 1.5 min: attack test passes, old suite 86/86 pass, files allowed |
| 10:38:11 | +2h23 | L735 | Courier (plain code) | Hkrvlh/push_pr done in 12 s: opened PR 19 for ee40579 |
| 10:38:53 | +2h23 | L742 | SonarQube PR gate | Hkrvlh/poll_sonar done in 43 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 10:38:54 | +2h23 | L745 | Referee (plain code) | Hkrvlh/decide done in 0 s: refuse: SONAR_ERROR |
| 10:38:54 | +2h23 | L748 | Scribe | **refused** Hkrvlh SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 10:38:54 | +2h23 | L753 | Scout | finding Hkrvli javascript:S4502 routes/admin.js:514 |
| 10:40:59 | +2h25 | L759 | Red agent (Tirion) | Hkrvli/red done in 2.1 min: attack test test/specs/redgreen_4e691826.js fails on the unchanged code ([Security] Discount update must reje... |
| 10:43:40 | +2h28 | L766 | Fix agent (Tirion) | Hkrvli/fix done in 2.7 min: fix commit d6083b3 changes routes/admin.js |
| 10:45:14 | +2h30 | L770 | Gatekeeper (plain code) | Hkrvli/local_gate done in 1.6 min: attack test passes, old suite 86/86 pass, files allowed |
| 10:45:25 | +2h30 | L773 | Courier (plain code) | Hkrvli/push_pr done in 11 s: opened PR 20 for d6083b3 |
| 10:46:08 | +2h30 | L780 | SonarQube PR gate | Hkrvli/poll_sonar done in 43 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 10:46:08 | +2h30 | L783 | Referee (plain code) | Hkrvli/decide done in 0 s: refuse: SONAR_ERROR |
| 10:46:08 | +2h30 | L786 | Scribe | **refused** Hkrvli SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 10:46:08 | +2h30 | L791 | Scout | finding Hkrvll javascript:S4502 routes/admin.js:628 |
| 10:48:08 | +2h32 | L797 | Red agent (Tirion) | Hkrvll/red done in 2.0 min: attack test test/specs/redgreen_490c7d66.js fails on the unchanged code ([Security] Deleting a discount code ... |
| 10:50:01 | +2h34 | L803 | Fix agent (Tirion) | Hkrvll/fix done in 1.9 min: fix commit 884d6f5 changes routes/admin.js |
| 10:51:40 | +2h36 | L808 | Gatekeeper (plain code) | Hkrvll/local_gate done in 1.6 min: attack test passes, old suite 86/86 pass, files allowed |
| 10:51:53 | +2h36 | L811 | Courier (plain code) | Hkrvll/push_pr done in 13 s: opened PR 21 for 884d6f5 |
| 10:52:36 | +2h37 | L818 | SonarQube PR gate | Hkrvll/poll_sonar done in 43 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 10:52:36 | +2h37 | L821 | Referee (plain code) | Hkrvll/decide done in 0 s: refuse: SONAR_ERROR |
| 10:52:36 | +2h37 | L824 | Scribe | **refused** Hkrvll SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 10:52:36 | +2h37 | L829 | Scout | finding Hkrvlq javascript:S4502 routes/admin.js:766 |
| 10:55:13 | +2h40 | L835 | Red agent (Tirion) | Hkrvlq/red done in 2.6 min: attack test test/specs/redgreen_2997aa7b.js fails on the unchanged code ([Security] Admin search rejects a se... |
| 11:00:15 | +2h45 | L844 | Fix agent (Tirion) | Hkrvlq/fix done in 5.0 min: fix commit 7375254 changes app.js, routes/admin.js |
| 11:01:51 | +2h46 | L849 | Gatekeeper (plain code) | Hkrvlq/local_gate done in 1.6 min: attack test passes, old suite 86/86 pass, files allowed |
| 11:02:04 | +2h46 | L852 | Courier (plain code) | Hkrvlq/push_pr done in 13 s: opened PR 22 for 7375254 |
| 11:03:08 | +2h47 | L860 | SonarQube PR gate | Hkrvlq/poll_sonar done in 65 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 11:03:08 | +2h47 | L863 | Referee (plain code) | Hkrvlq/decide done in 0 s: refuse: SONAR_ERROR |
| 11:03:08 | +2h47 | L866 | Scribe | **refused** Hkrvlq SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 11:03:08 | +2h47 | L871 | Scout | finding Hkrvlb javascript:S4502 routes/admin.js:359 |
| 11:05:16 | +2h50 | L877 | Red agent (Tirion) | Hkrvlb/red done in 2.1 min: attack test test/specs/redgreen_e9f0b431.js fails on the unchanged code ([Security] A forged cross-site reque... |
| 11:07:50 | +2h52 | L884 | Fix agent (Tirion) | Hkrvlb/fix done in 2.6 min: fix commit 5d43c15 changes routes/admin.js |
| 11:09:26 | +2h54 | L888 | Gatekeeper (plain code) | Hkrvlb/local_gate done in 1.6 min: attack test passes, old suite 86/86 pass, files allowed |
| 11:09:38 | +2h54 | L891 | Courier (plain code) | Hkrvlb/push_pr done in 12 s: opened PR 23 for 5d43c15 |
| 11:10:21 | +2h55 | L898 | SonarQube PR gate | Hkrvlb/poll_sonar done in 43 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 11:10:21 | +2h55 | L901 | Referee (plain code) | Hkrvlb/decide done in 0 s: refuse: SONAR_ERROR |
| 11:10:21 | +2h55 | L904 | Scribe | **refused** Hkrvlb SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 11:10:21 | +2h55 | L909 | Scout | finding Hkrvlc javascript:S4502 routes/admin.js:396 |
| 11:12:15 | +2h57 | L915 | Red agent (Tirion) | Hkrvlc/red done in 1.9 min: attack test test/specs/redgreen_15c02b8f.js fails on the unchanged code ([Security] A forged cross-site POST ... |
| 11:13:29 | +2h58 | L920 | Fix agent (Tirion) | Hkrvlc/fix done in 74 s: fix commit 88db626 changes nothing |
| 11:15:10 | +3h00 | L925 | Gatekeeper (plain code) | Hkrvlc/local_gate done in 1.7 min: refused locally: ATTACK_STILL_FAILS, NO_CHANGES |
| 11:15:10 | +3h00 | L928 | Courier (plain code) | Hkrvlc/push_pr done in 0 s: nothing pushed (local_gate) |
| 11:15:10 | +3h00 | L931 | SonarQube PR gate | Hkrvlc/poll_sonar done in 0 s: not asked, refused earlier |
| 11:15:10 | +3h00 | L934 | Referee (plain code) | Hkrvlc/decide done in 0 s: refuse: ATTACK_STILL_FAILS, NO_CHANGES |
| 11:15:10 | +3h00 | L937 | Scribe | **refused** Hkrvlc ATTACK_STILL_FAILS,NO_CHANGES: The attack test still fails after the fix. |
| 11:15:10 | +3h00 | L942 | Scout | finding Hkrvlf javascript:S4502 routes/admin.js:435 |
| 11:17:06 | +3h01 | L948 | Red agent (Tirion) | Hkrvlf/red done in 1.9 min: attack test test/specs/redgreen_c6ef98a8.js fails on the unchanged code ([Security] A cross-site request with... |
| 11:20:52 | +3h05 | L956 | Fix agent (Tirion) | Hkrvlf/fix done in 3.8 min: fix commit 707052a changes routes/admin.js |
| 11:22:12 | +3h07 | L960 | Gatekeeper (plain code) | Hkrvlf/local_gate done in 80 s: attack test passes, old suite 86/86 pass, files allowed |
| 11:22:22 | +3h07 | L963 | Courier (plain code) | Hkrvlf/push_pr done in 10 s: opened PR 24 for 707052a |
| 11:23:26 | +3h08 | L971 | SonarQube PR gate | Hkrvlf/poll_sonar done in 64 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 11:23:26 | +3h08 | L974 | Referee (plain code) | Hkrvlf/decide done in 0 s: refuse: SONAR_ERROR |
| 11:23:26 | +3h08 | L977 | Scribe | **refused** Hkrvlf SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 11:23:26 | +3h08 | L982 | Scout | finding Hkrvlo javascript:S4502 routes/admin.js:690 |
| 11:25:38 | +3h10 | L989 | Red agent (Tirion) | Hkrvlo/red done in 2.2 min: attack test test/specs/redgreen_7c5fb2ca.js fails on the unchanged code ([Fail] File upload without a CSRF to... |
| 11:26:17 | +3h11 | L993 | Fix agent (Tirion) | Hkrvlo/fix done in 39 s: fix commit 55d970a changes nothing |
| 11:27:34 | +3h12 | L997 | Gatekeeper (plain code) | Hkrvlo/local_gate done in 77 s: refused locally: ATTACK_STILL_FAILS, NO_CHANGES |
| 11:27:34 | +3h12 | L1000 | Courier (plain code) | Hkrvlo/push_pr done in 0 s: nothing pushed (local_gate) |
| 11:27:34 | +3h12 | L1003 | SonarQube PR gate | Hkrvlo/poll_sonar done in 0 s: not asked, refused earlier |
| 11:27:34 | +3h12 | L1006 | Referee (plain code) | Hkrvlo/decide done in 0 s: refuse: ATTACK_STILL_FAILS, NO_CHANGES |
| 11:27:34 | +3h12 | L1009 | Scribe | **refused** Hkrvlo ATTACK_STILL_FAILS,NO_CHANGES: The attack test still fails after the fix. |
| 11:27:34 | +3h12 | L1014 | Scout | finding HkrvlX javascript:S4502 routes/admin.js:93 |
| 11:33:05 | +3h17 | L1025 | Red agent (Tirion) | HkrvlX/red done in 5.5 min: could not prove: ATTACK_ERRORED_ON_BASE |
| 11:33:05 | +3h17 | L1028 | Fix agent (Tirion) | HkrvlX/fix done in 0 s: skipped, no proof |
| 11:33:05 | +3h17 | L1031 | Gatekeeper (plain code) | HkrvlX/local_gate done in 0 s: skipped, no proof |
| 11:33:05 | +3h17 | L1034 | Courier (plain code) | HkrvlX/push_pr done in 0 s: nothing pushed (red) |
| 11:33:05 | +3h17 | L1037 | SonarQube PR gate | HkrvlX/poll_sonar done in 0 s: not asked, refused earlier |
| 11:33:05 | +3h17 | L1040 | Referee (plain code) | HkrvlX/decide done in 0 s: could_not_prove: ATTACK_ERRORED_ON_BASE |
| 11:33:05 | +3h17 | L1043 | Scribe | **could_not_prove** HkrvlX ATTACK_ERRORED_ON_BASE: The attack test crashed on the unchanged code instead of failing an assertion, ... |
| 11:33:05 | +3h17 | L1048 | Scout | finding HkrvlY javascript:S4502 routes/admin.js:142 |
| 11:34:21 | +3h19 | L1053 | Red agent (Tirion) | HkrvlY/red done in 76 s: attack test test/specs/redgreen_32338c13.js fails on the unchanged code ([Security] Cross-site form post with... |
| 11:36:17 | +3h21 | L1059 | Fix agent (Tirion) | HkrvlY/fix done in 1.9 min: fix commit bd206c7 changes public/javascripts/expressCart.js, public/javascripts/expressCart.min.js, routes/a... |
| 11:37:36 | +3h22 | L1063 | Gatekeeper (plain code) | HkrvlY/local_gate done in 79 s: attack test passes, old suite 86/86 pass, files allowed |
| 11:37:47 | +3h22 | L1066 | Courier (plain code) | HkrvlY/push_pr done in 11 s: opened PR 25 for bd206c7 |
| 11:38:31 | +3h23 | L1073 | SonarQube PR gate | HkrvlY/poll_sonar done in 44 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 11:38:31 | +3h23 | L1076 | Referee (plain code) | HkrvlY/decide done in 0 s: refuse: SONAR_ERROR |
| 11:38:31 | +3h23 | L1079 | Scribe | **refused** HkrvlY SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 11:38:31 | +3h23 | L1084 | Scout | finding HkrvlZ javascript:S4502 routes/admin.js:242 |
| 11:40:43 | +3h25 | L1090 | Red agent (Tirion) | HkrvlZ/red done in 2.2 min: attack test test/specs/redgreen_3c57bf2e.js fails on the unchanged code ([Security] A cross-site request with... |
| 11:41:50 | +3h26 | L1096 | Fix agent (Tirion) | HkrvlZ/fix done in 67 s: fix commit a0e6f1f changes nothing |
| 11:43:05 | +3h27 | L1100 | Gatekeeper (plain code) | HkrvlZ/local_gate done in 75 s: refused locally: ATTACK_STILL_FAILS, NO_CHANGES |
| 11:43:05 | +3h27 | L1103 | Courier (plain code) | HkrvlZ/push_pr done in 0 s: nothing pushed (local_gate) |
| 11:43:05 | +3h27 | L1106 | SonarQube PR gate | HkrvlZ/poll_sonar done in 0 s: not asked, refused earlier |
| 11:43:05 | +3h27 | L1109 | Referee (plain code) | HkrvlZ/decide done in 0 s: refuse: ATTACK_STILL_FAILS, NO_CHANGES |
| 11:43:05 | +3h27 | L1112 | Scribe | **refused** HkrvlZ ATTACK_STILL_FAILS,NO_CHANGES: The attack test still fails after the fix. |
| 11:43:05 | +3h27 | L1117 | Scout | finding Hkrvla javascript:S4502 routes/admin.js:263 |
| 11:44:47 | +3h29 | L1122 | Red agent (Tirion) | Hkrvla/red done in 1.7 min: attack test test/specs/redgreen_d0266549.js fails on the unchanged code ([Security] Settings update must reje... |
| 11:47:27 | +3h32 | L1129 | Fix agent (Tirion) | Hkrvla/fix done in 2.7 min: fix commit 3e56404 changes routes/admin.js |
| 11:48:45 | +3h33 | L1133 | Gatekeeper (plain code) | Hkrvla/local_gate done in 79 s: attack test passes, old suite 86/86 pass, files allowed |
| 11:48:56 | +3h33 | L1136 | Courier (plain code) | Hkrvla/push_pr done in 10 s: opened PR 26 for 3e56404 |
| 11:49:59 | +3h34 | L1145 | SonarQube PR gate | Hkrvla/poll_sonar done in 63 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 11:49:59 | +3h34 | L1148 | Referee (plain code) | Hkrvla/decide done in 0 s: refuse: SONAR_ERROR |
| 11:49:59 | +3h34 | L1151 | Scribe | **refused** Hkrvla SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 11:49:59 | +3h34 | L1156 | Scout | finding Hkrvld javascript:S4502 routes/admin.js:415 |
| 11:52:02 | +3h36 | L1162 | Red agent (Tirion) | Hkrvld/red done in 2.1 min: attack test test/specs/redgreen_2b260055.js fails on the unchanged code ([Fail] Forged cross-site request can... |
| 11:53:44 | +3h38 | L1167 | Fix agent (Tirion) | Hkrvld/fix done in 1.7 min: fix commit d664fd3 changes routes/admin.js |
| 11:55:04 | +3h39 | L1172 | Gatekeeper (plain code) | Hkrvld/local_gate done in 79 s: attack test passes, old suite 86/86 pass, files allowed |
| 11:55:14 | +3h40 | L1175 | Courier (plain code) | Hkrvld/push_pr done in 10 s: opened PR 27 for d664fd3 |
| 11:55:56 | +3h40 | L1182 | SonarQube PR gate | Hkrvld/poll_sonar done in 42 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 11:55:56 | +3h40 | L1185 | Referee (plain code) | Hkrvld/decide done in 0 s: refuse: SONAR_ERROR |
| 11:55:56 | +3h40 | L1188 | Scribe | **refused** Hkrvld SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 11:55:56 | +3h40 | L1193 | Scout | finding Hkrvle javascript:S4502 routes/admin.js:425 |
| 11:57:40 | +3h42 | L1198 | Red agent (Tirion) | Hkrvle/red done in 1.7 min: attack test test/specs/redgreen_730d1b10.js fails on the unchanged code ([Security] Menu update without a CSR... |
| 12:02:33 | +3h47 | L1207 | Fix agent (Tirion) | Hkrvle/fix done in 4.9 min: fix commit 2c6c48e changes routes/admin.js |
| 12:03:53 | +3h48 | L1211 | Gatekeeper (plain code) | Hkrvle/local_gate done in 80 s: attack test passes, old suite 86/86 pass, files allowed |
| 12:04:03 | +3h48 | L1214 | Courier (plain code) | Hkrvle/push_pr done in 10 s: opened PR 28 for 2c6c48e |
| 12:04:46 | +3h49 | L1221 | SonarQube PR gate | Hkrvle/poll_sonar done in 43 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 12:04:46 | +3h49 | L1224 | Referee (plain code) | Hkrvle/decide done in 0 s: refuse: SONAR_ERROR |
| 12:04:46 | +3h49 | L1227 | Scribe | **refused** Hkrvle SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 12:04:46 | +3h49 | L1232 | Scout | finding Hkrvlp javascript:S4502 routes/admin.js:759 |
| 12:07:02 | +3h51 | L1238 | Red agent (Tirion) | Hkrvlp/red done in 2.3 min: attack test test/specs/redgreen_3dafd6be.js fails on the unchanged code ([Fail] Cross-site POST to /admin/tes... |
| 12:09:03 | +3h53 | L1244 | Fix agent (Tirion) | Hkrvlp/fix done in 2.0 min: fix commit 076fd85 changes routes/admin.js |
| 12:10:23 | +3h55 | L1249 | Gatekeeper (plain code) | Hkrvlp/local_gate done in 80 s: attack test passes, old suite 86/86 pass, files allowed |
| 12:10:34 | +3h55 | L1252 | Courier (plain code) | Hkrvlp/push_pr done in 11 s: opened PR 29 for 076fd85 |
| 12:11:17 | +3h56 | L1259 | SonarQube PR gate | Hkrvlp/poll_sonar done in 43 s: SonarQube PR gate: error (failed conditions: new_security_rating) |
| 12:11:17 | +3h56 | L1262 | Referee (plain code) | Hkrvlp/decide done in 0 s: refuse: SONAR_ERROR |
| 12:11:17 | +3h56 | L1265 | Scribe | **refused** Hkrvlp SONAR_ERROR: SonarQube Cloud quality gate failed for this change. |
| 15:15:52 | +7h00 | L1545 | run | limit reached: wallClockMs 25200000 |
| 15:15:52 | +7h00 | L1546 | run | finished {"merged":6,"refused":18,"could_not_prove":3,"error":7,"local_pass_sonar_skipped":0} |

Patrol: 18 cycle(s) fetched the findings list again and found nothing new (folded out of the table above).
