# Scope–Sufficiency Boundary experiment

The control uses the exact December 27 prompt from commit 53b9652. The candidate replaces only the approved scope instruction at runtime inside a separate temporary module tree. Both arms use the existing verifier, Phase 2 adapter, structured assessment schema, reducer, scorer, and Observability V1 snapshots. The experiment requires Node.js 24 and the installed OpenAI SDK version 7.4.0.

## Offline preflight

Run from the isolated experiment worktree:

    node evals/phase2/scope-boundary/experiment.mjs
    npm test -- --configLoader runner --no-cache evals/phase2/scope-boundary/experiment.test.mjs

The preflight hashes both prompts, validates all frozen fixtures, and validates the three separate synthetic controls. It checks that serialized requests outside the system prompt are identical across arms and that the three original control request hashes match the December 27 artifact. Diagnostics on and off yield the same mocked outcomes and requests. Given identical mock responses, both arms produce the same diagnostic snapshots. Mocks verify mechanics. Semantic effectiveness requires the proposed live comparison.

## Planned targeted run

After approval, use the following command with an absolute artifact directory and the path to an existing local environment file. The harness reads only the OpenAI API key from that file and never prints it.

    RUN_REAL_SEMANTIC_VERIFIER_PHASE2=true node evals/phase2/scope-boundary/experiment.mjs \
      --live-targeted /absolute/path/to/results /absolute/path/to/.env

Each round pairs the arms for each of the six cases. Round one runs control then candidate, and round two reverses that order. The maximum planned count is 24 verifier calls with SDK retries counted separately. Both arms request gpt-4.1-mini-2025-04-14 with the same structured format and SDK defaults. The runner stops on API errors, an unavailable or unverified snapshot, invalid output, missing or truncated diagnostics, or a harness failure. It does not switch models or rerun cases. A scope rejection is an observed semantic outcome and stays in the paired comparison.

Artifacts go under the selected directory in unique run directories, with separate files for each round and arm. They store prompt and dataset hashes, Observability V1 snapshots, outcomes, replay results when available, and allowlisted transport metadata. Full prompts, raw responses, credentials, and exception bodies are excluded. Each completed or handled-abort round publishes only its observed cases. Forced termination can lose the active round.

The unsupported-event control states that the author drew a city map during the session described in H1, which mentions only LifeOS work. It should pass scope alignment and yield a missing core, followed by insufficient_evidence. All three synthetic controls are separate from evaluation dataset V2.0. Targeted automation checks scope/reducer outcomes and returns a manual-review decision for component quality. Full frozen-set regression and holdout runs require separate approval.
