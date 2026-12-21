# Target shortlist (task A, 18 Dec 2026)

> Note, 22 Dec 2026: this file is the shortlist and pick from 18 Dec, kept as written. What actually happened: the project did not use YouTransfer. The target is mrvautin/expressCart (our fork, SonarQube Cloud project `mathuryashash_expressCart`), whose tests do run here with an in-memory MongoDB (see `docs/EXPRESSCART_BASELINE.md`, 86 of 86 pass). The "NOT RUN" for expressCart below was true on 18 Dec.


All clones are shallow, in D:/hackathons/nightshift/targets/ (outside the repo). Scan tool: semgrep via `uvx semgrep` with p/javascript, p/nodejs, p/security-audit (p/python and p/flask for grip), run on Windows, results in targets/sg_*.json. Semgrep counts are a rough estimate only; SonarQube Cloud will report its own numbers after Hermes imports the fork.

## Ranking

| # | Target | License | Stars | Last commit | Last release | Tests on Windows, Node 22.23.5 | Semgrep |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **YouTransfer/YouTransfer** (self-hosted file transfer, restify + nunjucks, no database) | Apache-2.0 | 2018 | 2020-05-08 | 1.0.6, 2015-10-18 (latest GitHub release; package.json says 1.1.0) | 221 passing, 13 failing, 8 s | 83 total, 13 not template-noise |
| 2 | mrvautin/expressCart (shopping cart, Express + MongoDB) | MIT | 2249 | 2023-01-23 | no GitHub release | NOT RUN: tests (ava) need a live MongoDB; no mongod here and Docker engine is not up | 61 total, 12 not template-noise |
| 3 | joeyespo/grip (Flask markdown previewer, Python) | MIT | 6853 | 2023-10-12 | no GitHub release | 18 passing, 4 failing, 24 s (venv Scripts folder must be on PATH for the CLI tests) | 7 total |
| 4 | claudioc/jingo (git-backed wiki, Express) | MIT | 1014 | 2021-01-16 | n/a | 45 passing, 16 failing, and mocha never exits (killed at 170 s) | not run |
| x | silverwind/droppy (file server) | BSD-2-Clause | 1613 | 2020-10-18 | 12.2.0, 2020-08-24 | `make test` is only a lint step, no real tests: rejected | not run |

Also looked at and dropped: efeiefei/node-file-manager and igorantun/node-chat (no test suite), welkinwong/nodercms (no tests, needs MongoDB).

## Pick: YouTransfer/YouTransfer

Why: it is the only candidate where the full suite really runs here, fast, with no external service, and it handles untrusted input (file uploads, download links, encrypted storage, an admin settings page). It is a real project people self-host, not a training app. License is permissive.

Evidence
- Test command (not `npm test`, because `gulp test` uses gulp 3, which does not run on Node 22 and also wants karma and webdriver):
  `npm install --ignore-scripts --legacy-peer-deps` then `npm i --no-save --ignore-scripts node-static` (a test-only dependency that package.json forgot), then
  `node node_modules/mocha/bin/_mocha --exit "test/modules/**/*.test.js"`
- Result: 221 passing, 13 failing in about 8 seconds (total wall time 7.9 s). The 13 failures exist on the untouched code: 4 in Local Storage (encrypted file upload/download), 6 in Router (options handling and static files), 3 in Settings. The gate must compare "same set of tests passes as on base", not "all green". Gate input should be the list of passing test names on the base commit.
- Scan, application code only (excluding the noisy unquoted-attribute rule, 70 hits in templates): 3 x `create-de-cipher-no-iv` in lib/localstorage.js (lines 73, 138, 201), 3 x `template-unescaped-with-safe` (src/views/partials/errors.html line 10, title.html lines 2-3), 2 x `var-in-href` in src/templates/message.html, 5 cookie-session flag findings in app.js line 40 (no httponly, secure, domain, path, expires).
- These are candidates only. Whether SonarQube Cloud flags the same ones is NOT VERIFIED until the fork is imported.
- Caveat for Hermes: the project is old (restify 6, gulp 3, aws-sdk v2). The SonarQube import needs the fork to have a plain analysis config; the repo has no sonar-project.properties. Automatic analysis should still work on JS.

## Runner-up: mrvautin/expressCart
Better finding mix for a demo (path traversal in routes/admin.js lines 721-730 and routes/product.js line 451, TLS verification bypass in payment code), but a MongoDB is needed for tests. If Hermes can start MongoDB (Docker engine or a mongod install), re-rank. Not verified: its test pass count.

## Notes for the gate design
- Baseline failures are normal on these old projects, so the gate stores the base passing-test set and requires the post-fix set to be a superset.
- Test run time on the pick is under 10 s, which suits the overnight loop.
