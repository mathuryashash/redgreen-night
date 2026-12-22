# Persona swarm (team-night test harness)

A small harness that makes a RedGreen Night run look like it is running in a real team repo. Four simulated LLM teammates and one scripted on-call person work in `mathuryashash/expressCart` while a live RedGreen run patrols it. Everything is logged and merged into one timeline.

**Honesty first.** The teammates are simulated. They are LLM prompts (plus one script) that all act through one GitHub account, `mathuryashash`. They are not real people. Everything they create is labelled: PR titles start `[sim:<Name>]`, branches are `team/<name>/...`, commit authors are `<Name> (simulated) <name.sim@redgreen.invalid>`, comments start `**<Name> (simulated teammate):**`. The point is to show how RedGreen reacts to human activity, not to pretend there were humans.

**In this repo.** This folder is a copy of the harness used for the team-2 night (see `docs/evidence/team-2-morning-report.md` and `docs/TIMELINE_team-2.md`). Its logs from that night are in `runs/team-2/swarm/` at the repo root (persona log, state, Sam's incident note). Run it from this folder (`cd swarm`); `runs/` and `work/` here are git-ignored scratch. Some defaults still point at the author's PC (`lib/env.mjs` reads keys from a local `.env` file, `lib/oncall.mjs` names a launch script `build/run_night.sh` and the RedGreen repo path); change those constants or pass the flags (`--redgreen-repo`, `--restart-args`) on another machine. Dry mode needs no keys and no GitHub.

## The cast

| Persona | Role | Model (first choice, with fallbacks in `personas.json`) | What they do |
|---|---|---|---|
| Priya | feature developer | `qwen/qwen4-35b-a3b` | opens two normal feature PRs (one edits the file with the most open Sonar findings), later merges one of her own |
| Marcus | reviewer | `nvidia/nemotron-3.5-super-vl-120b-a12b` | reads every new bot PR diff and comments with an opinion; `/hold <reason>` on one, `/unhold` later |
| Dana | team lead | `nvidia/nemotron-3.5-lightning-30b-a3b` | commits `.redgreen/freeze.txt` freezing a folder with open findings, adds a policy note as a commit comment |
| Leo | careless developer | `thinkingmachines/inkling-2-small` | pushes a small change straight to master, reverts one merged bot fix (`git revert`), pushes a route with a path traversal clearly commented `SIMULATED MISTAKE` |
| Sam | on-call, scripted | any model for the note | at a set time kills RedGreen (`taskkill /F /T`), waits 60 s, restarts the same run id, writes an incident note |

Groq is optional. If `GROQ_API_KEY` is set, `llama-3.3-70b-versatile` is the last fallback for the four LLM personas. Models, fallbacks, timeouts and action limits all live in `personas.json`.

## How a night runs

`personas.json` holds a scripted scenario (12 steps on a 180 minute timeline, so coverage is guaranteed) and each persona also has an ambient loop (Priya every 14 min, Marcus every 2 min, Dana every 22 min, Leo every 30 min). In every tick the persona sees the repo state (open PRs including `redgreen/*` bot PRs, their diffs and comments, recent master commits, the freeze file, their own recent actions) and the model answers with one JSON action.

Every model answer goes through the same path: parse JSON, validate with the executor, if invalid send the error back once for a repair, if still invalid or the models are down, use the scripted fallback for that step. So every scenario step happens even when a model has a bad day, and the log says which source was used (`llm` or `fallback`).

Scenario steps (minutes into the run): Priya PR on the most-flagged file 8, Priya feature PR 22, Dana freeze 25, Dana policy note 28, Marcus hold on a bot PR from 35, Leo harmless master push 45, Marcus unhold 20 min after the hold, Sam kill and restart 70, Sam incident note 72, Leo revert of a merged bot fix 95, Priya merges her own PR 100, Leo vulnerable route 130. Each step retries every 3 minutes until its deadline and is logged as `missed` if it never works.

Marcus also reviews every open bot PR that has no comment from him (and every human PR), at most 3 per tick. Holds are never left forever: any ambient hold is released after 25 minutes, and at most 2 ambient holds are allowed.

## Run it

Needs Node 22, git, and `gh` logged in. No npm install, no dependencies. Keys are read from the environment or from `C:/Users/yashash mathur/AppData/Local/hermes/.env` and are never printed or logged.

```bash
cd swarm   # from the repo root
node --test tests/*.test.mjs                       # unit and integration tests
node swarm.mjs --run-id dry-1 --dry                # whole scenario, fake GitHub, fake clock, fake model (about 2 s)
node swarm.mjs --run-id dry-2 --dry --dry-real-model --no-ambient   # same, but real model calls (about 13, no ambient chatter)
node probe.mjs                                     # one real call per persona, read-only, writes probe_decisions.json
node timeline.mjs --swarm runs/dry-1/personas.jsonl --redgreen runs/dry-1/redgreen_synthetic.jsonl --out runs/dry-1/TEAM_NIGHT_dry.md
node watch.mjs --swarm runs/dry-1/personas.jsonl --redgreen runs/dry-1/redgreen_synthetic.jsonl --from-start
```

A dry run asserts that every scenario step fired, that Marcus reviewed every fake bot PR, that holds and unholds exist, that all marks are present, and that no persona touched a `redgreen/` branch. It exits 1 if anything is off. Dry runs write synthetic RedGreen events and say so in the output; their timelines are format demos only.

### Live

Start RedGreen first so `run.lock` exists, then the swarm in a second terminal, then the feed in a third.

```bash
# terminal 1: RedGreen (your usual flags)
bash D:/hackathons/nightshift/build/run_night.sh team-1 <flags>

# terminal 2: swarm (wait until D:/hackathons/nightshift/repo/runs/team-1/run.lock exists)
cd D:/hackathons/nightshift/swarm
"C:/Program Files/nodejs/node.exe" swarm.mjs --run-id team-1 --duration-min 180 --restart-args "<the same <flags>>" --yes

# terminal 3: feed for screen recording
"C:/Program Files/nodejs/node.exe" watch.mjs --run-id team-1

# afterwards
"C:/Program Files/nodejs/node.exe" timeline.mjs --swarm runs/team-1/personas.jsonl --redgreen D:/hackathons/nightshift/repo/runs/team-1/run.jsonl --out TEAM_NIGHT.md
```

Without `--yes` the swarm prints what it is about to do and waits 8 seconds. `--speed N` makes scenario time run N times faster (for a short rehearsal: `--duration-min 30 --speed 6`). Sam's restart uses `bash D:/hackathons/nightshift/build/run_night.sh <run-id> <restart-args>`, so pass the same extra flags you gave RedGreen the first time. Stop the swarm with Ctrl-C; running it again with the same run id resumes from `runs/<id>/state.json` (steps already fired are not repeated).

## Safety limits (enforced in code, tested in `tests/guard.test.mjs`)

- Only the repo `mathuryashash/expressCart`. Any other repo, in an action or in a `gh` call, is refused.
- Each persona works in its own clone under `swarm/work/<name>/`. The RedGreen clone in `targets/` and the RedGreen repo are never written.
- Branches must match `team/<name>/...`. Pushing to `redgreen/*` is refused, force pushes (`-f`, `--force*`, `+ref`, `--delete`) are refused, and the only other push target is plain `master` (Leo's pushes, Dana's freeze commit, Leo's revert).
- Never edit `test/specs/redgreen_*`. A revert keeps the bot's attack test in place even if the original fix commit added it. Also denied: `.git/`, `.github/`, `node_modules/`, `package.json`, lockfiles, Dockerfile, Sonar config, absolute or `..` paths.
- At most 3 files and 150 changed lines per action. Revert results are held to the same limits. JavaScript is checked with `node --check`, JSON is parsed.
- Edits must match exactly once; creating a file that exists is refused; secrets in content or comments are refused.
- Marks are forced by the executor: PR title prefix, comment prefix, commit author.
- `oncall_restart` can only come from the script, never from a model reply. Merging is limited to the persona's own `team/<name>/` PRs. Reverts are limited to merged bot fix commits ("RedGreen Night:" squash commits) and never revert a revert.
- Per persona cap on executed actions, per-model timeout (90 s), retries with backoff, next model on timeout or 4xx.
- Logs redact key patterns and the exact key values.

## Logs

`runs/<id>/personas.jsonl`, one line per decision (`kind: decision`: persona, step, provider, model, latency, token usage, prompt sha256, the decided JSON, validation result, model errors) and per executed effect (`kind: effect`: action, commands run, result URL or sha, error). `step` lines record scenario steps (`fired`, `retry`, `missed`). Also `runs/<id>/swarm_summary.json`, `state.json`, and Sam's `incident_sam.md`. Prompts themselves are not stored, only their hash; the prompt source is in `lib/tasks.mjs` and `personas.json`.

## Timeline and signal check

`timeline.mjs` merges both logs into a table (time, who, what, link) and adds a table of team signals with a verdict each:

| Signal | Swarm trigger | Counted as respected when |
|---|---|---|
| HUMAN_PR_OVERLAP | Priya opens PRs | a RedGreen event containing `HUMAN_PR_OVERLAP` exists |
| FROZEN_PATH | Dana's freeze commit | an event containing `FROZEN_PATH` exists |
| TEAM_HOLD | Marcus `/hold` | an event containing `TEAM_HOLD` exists |
| BASE_CONFLICT | Priya merge, Leo master push, Dana freeze commit | an event containing `BASE_CONFLICT` exists |
| finding_reopened | Leo's revert | an event containing `finding_reopened` exists |

Verdicts: RESPECTED, MISSED (the swarm acted, RedGreen logged nothing), NOT TESTED (the swarm never did the trigger). Two stronger checks add `VIOLATION` rows: a bot PR merged while its hold was active, and a fix merged in a frozen path after the freeze. The event matching is by string match on the whole RedGreen event (the exact field layout of `team_check` events is not assumed); adjust `analyseSignals` if the team guards use other names.

## Known assumptions

- Marcus's hold comment is `**Marcus (simulated teammate):** <opinion>` then a blank line, then `/hold <reason>` on its own line. A parser that only looks at the very start of a comment would not see it.
- Sam reads the pid from `<redgreen repo>/runs/<run-id>/run.lock` (written by `src/orchestrator.mjs`, commit cb96829) and checks that the pid is alive before killing it. If the lock is missing the step retries instead of guessing.
- Reverting a squash-merged bot fix reintroduces the finding, but SonarQube only reports it after the next analysis of master, so `finding_reopened` can show up a while later.
- The vulnerable route file is created under `routes/` and is not mounted in `app.js`, so it is detectable by static analysis but not reachable in the running shop.
