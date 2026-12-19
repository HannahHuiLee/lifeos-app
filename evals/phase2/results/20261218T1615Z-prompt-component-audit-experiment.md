# Semantic Verifier V2 prompt component-audit experiment

Date: 2026-12-18

## Baseline preserved

- Baseline report: `20261212T192851Z-gpt-4.1-mini-review.md`
- Baseline raw summary: `20261212T192851Z-gpt-4.1-mini.json`
- Dataset: V2.0
- Dataset SHA-256: `d4eda603aa3bd6572eaaf4a67c056bd69ee85871b08e3723b5fc465db45bf790`
- Baseline requested model: `gpt-4.1-mini`
- Baseline resolved model: `gpt-4.1-mini-2025-04-14`
- Baseline prompt SHA-256: `827a282b0fc4845ff7569b5efb817796210a5ee9f7d02d40344873a6001bc7c1`
- Baseline result: 15/24 exact match, 21/24 returned verdicts, 15/21 accuracy among returned verdicts.

The baseline files and V2.0 fixtures were not overwritten.

## Hypothesis

The failures in `quantity-4`, `cause-1`, and `cause-4` are caused by incomplete
model-side claim decomposition and causal reasoning. A prompt-only component audit
should improve preservation of essential frequency and causal/motivational components
without changing the deterministic reducer or evaluation contract.

## Exact prompt change

Added to `VERIFIER_V2_PROMPT` after the existing core/detail instruction:

```text
Before assigning roles or findings, perform a component audit: enumerate every asserted
activity, subject, location, quantifier or frequency term, negation, conjunction, comparison,
and causal or motivational relationship. A component is core when removing it changes the
claim's truth conditions. Therefore terms such as often, usually, always, never, both, or
each, and relationships expressed by because, caused, improved by, or helped are core unless
the claim remains semantically complete without them. Do not treat a plausible motive or
causal explanation as supported merely because two facts co-occur or happen in sequence;
require a direct self-report, comparison, or other evidence that explicitly establishes the
relationship. Report missing support for the relationship itself.
```

This is additive. The existing instructions already said that essential quantifiers and
relationships are core and prohibited causal inference from timing/co-occurrence. The new
text makes the operation explicit: enumerate components first, use truth-condition impact
to assign `core`, and require direct evidence for causal relationships.

Experimental prompt SHA-256:
`ad90bc8b434ba6a7a3f254d8786da535e4407878fbc363b9222ed14eaa307d66`

No reducer, output schema, fixture, label, adapter, or scoring rule was changed.

## Offline verification

Command executed through the local Vitest binary because `npm` was not executable in
the environment:

```sh
OPENSSL_CONF=/dev/null ./node_modules/.bin/vitest run --configLoader runner --no-cache evals/phase2 lib/claim-support-verifier-v2.test.ts
```

Result: 2 test files passed, 30 tests passed, 1 live test skipped.

Command executed:

```sh
OPENSSL_CONF=/dev/null node --test evals/phase2/test.mjs
```

Result: 7 tests passed.

## Live evaluation attempt

Requested configuration:

```text
RUN_REAL_SEMANTIC_VERIFIER_PHASE2=true
OPENAI_MODEL=gpt-4.1-mini
OPENAI_API_KEY=present
dataset V2.0
```

The baseline resolved the model to `gpt-4.1-mini-2025-04-14`. The experimental run
could not resolve a model snapshot because all 24 calls returned `api_error`; therefore
no semantic comparison is valid.

Experimental aggregate:

```text
n = 24
returned = 0
coverage = 0
accuracyReturned = null
overallExactMatch = 0
scope_errors = 0
api_errors = 24
invalid_outputs = 0
```

Every expected class had zero predictions and all rows were counted as `api_error`.
The live Vitest assertion failed because it requires at least one returned verdict.
This is an external/configuration execution failure, not evidence of a prompt regression.

## Case-level comparison status

`quantity-4`, `cause-1`, and `cause-4` could not be compared in the experimental run:
the baseline has model assessments, but the experiment has no model outputs for any case.

Baseline failures remain:

- `quantity-4`: expected `insufficient_evidence`, actual `supported`; `often` was omitted.
- `cause-1`: expected `insufficient_evidence`, actual `supported`; co-occurrence was treated as causation.
- `cause-4`: expected `insufficient_evidence`, actual `partial`; frequency was omitted and causal motivation was demoted to `detail`.

## Recommendation

Do not accept or reject the prompt change from this run. The offline contract is green,
but the live experiment is not comparable because it produced 24 API errors. Re-run the
same command after the API/model access issue is resolved, then compare the saved baseline
against a separately captured experimental JSON result. Do not integrate the verifier into
the Reflection route based on this experiment.
