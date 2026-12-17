# Omega and Tirion notes from stage 1 (18 Dec 2026)

Everything below was observed on this Windows 11 PC. Items marked NOT VERIFIED were not run.

## Can Omega use an LLM without an API key?

- `omega auth status` shows no model provider configured. Omega's own agents (`agentStep`) therefore have no model here.
- `omega login --reuse` found Claude Code at the user's `.local/bin/claude.exe` and printed a route that runs it as Omega's code worker: `omega code-worker chat --provider claude-code --task "..." --sandbox-root <dir> --permission-mode acceptEdits --allow-accept-edits`. It reads and stores no Claude credential. NOT VERIFIED: nobody ran that route in stage 1.
- Decision: Omega orchestrates with plain tool steps (`toolStep`), and every LLM step is a Tirion session (red-writer prompt, fixer prompt). This keeps one model route (Tirion on the Claude Code sign-in) and keeps the gate free of models.

## Omega library behaviour seen

- `@future-agi/omega-core` installed as 1.5.0 from the `^1.4.0` range. A workflow made only of tool steps runs with an empty provider registry.
- Importing the package takes about 15 seconds on this PC (measured with `node -e "import(...)"`: 15.6 s; plain `node -e 1` takes 0.16 s). Every restart pays this. The run log records it as `omega_loaded` and the morning report prints it under "What the crash cost".
- Resume works as the docs say: after a kill the saved checkpoint has `completed` and `next`; `runner.resume` starts at `next`, so the step that was in flight runs again and finished steps do not. Seen in `runs/plug-*/run.jsonl` as `workflow_resume` lines.
- Resuming prints the warning `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`. We silence it in `src/cli.mjs` on purpose because every step has its own ledger and every outside effect is keyed. We did not use Omega's tool journal: its docs say a call recorded as started but not succeeded is not run again and fails the run, which is the opposite of what an idempotent rerun needs.

## Tirion headless run (1 of 5 allowed runs used)

Command shape (built by `src/tirion.mjs`): `tirion.exe --prompt <text> -C <worktree> --access workspace --prompt-permission-mode fail-on-ask --session-id <id> --result-file <file> --timeout 240 --max-model-requests 15`, run with an allowlisted environment and telemetry and trace uploads switched off.

Run: red-writer prompt against the demo finding "path traversal in readUpload", in a throwaway copy of the demo target (`scripts/tirion-smoke.mjs`).

- Flags were all accepted. Result file written. Wall time 53 s. Provider `claude_code`, model `claude-sonnet-5-5`, 5 model steps, 6 tool calls (1 error), 0 permission denials.
- Tirion wrote one test file with two tests. Run on the unchanged code with `node --test`, it failed, and `evaluateRed` returned `proved`. So a real model route does produce a test the gate accepts as proof.
- Tirion exited 1 with `outcome: {status: "incomplete", reason: "recovery_exhausted"}` even though the work was done. Lesson: never treat the exit code as the verdict. The orchestrator records Tirion's exit code and outcome in a `tirion_run` event and lets the gate judge the files.
- Result JSON keys seen: schema_version, session_id, outcome, exit_code, exit_classification, turn_ids, final_text, stop_reason, incomplete, tools, permissions, usage, provider, configured_model, model_steps, sandbox_degraded, approval_bypass, effective_restrictions. `usage` holds notional dollar estimates only.
- NOT VERIFIED: the fixer role, `--resume` after a kill, behaviour of `tirion.exe` children when the parent is killed with `taskkill /T` during a real Tirion run, Vortex.
