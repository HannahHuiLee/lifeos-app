# Semantic Verifier V2 Phase 2: Evaluation Dataset V2.0

The package contains 24 synthetic cases in six groups. `cases.mjs` is the source
of the adjudicated labels. See the [rubric and decisions](label-review.md) for
the final interpretations, wording changes, and provisional V1 comparisons. `review.csv` is for human annotation.
The legacy `proposed` column contains the frozen labels. Hide it and the
`check` column for blinded review. The
standalone `review.mjs` generator overwrites `review.csv` in its working directory.

Each historical ID represents a separate occurrence, even when excerpts have
identical wording. This evaluation bypasses retrieval and its deduplication.
Text cases target the supplied excerpts. Event cases concern what happened.

## Dataset freeze

`dataset-version.mjs` records the version and SHA-256 digest. The digest covers
all fixture fields, including IDs, claims, evidence, labels, and check notes.
Canonical serialization uses UTF-8 JSON with recursively sorted object keys and
preserves array order. CSV annotations and source formatting are outside the
hash. The runner checks the digest before invoking the verifier. Changes to
frozen fixture contents require a new version and digest.

## Offline checks

```sh
npm test -- --configLoader runner --no-cache evals/phase2 lib/claim-support-verifier-v2.test.ts
node --test evals/phase2/test.mjs
```

`adapter.ts` validates the entire fixture set using the actual V2 schema before
running the suite. The adapter maps `current-and-history` to `cross-source` and
`history` to `historical`, and constructs `evidenceRefs` from the cited excerpts.
The case ID is the claim ID. The claim level and source text are passed through.
All included claims assert support, so the adapter sets `relationship` to
`supports` independently of the proposed verdict. Only the V2 input goes to the
verifier. Proposed labels and check notes stay in the evaluator.

The result supplies a verdict, reason, and the verifier's component assessments
under `parts`. Component reasons remain as returned; the verifier does not supply
structured citation spans. Known scope errors, API errors, and invalid model
outputs are counted separately. Invalid fixture inputs and unrecognized exceptions
abort the run. The same scorer in `runner.mjs` powers standalone checks and Vitest.

## Opt-in live run

The live Vitest suite is skipped by default. Provide `OPENAI_API_KEY` to the
process and explicitly enable the suite to run paid requests:

```sh
RUN_REAL_SEMANTIC_VERIFIER_PHASE2=true OPENAI_MODEL=gpt-4.1-mini \
  npm test -- --configLoader runner --no-cache --disableConsoleIntercept evals/phase2/live.test.ts
```

`RUN_REAL_SEMANTIC_VERIFIER_PHASE2=true` and `OPENAI_API_KEY` are required.
`OPENAI_MODEL` is optional; the requested default is `gpt-4.1-mini`. A complete
run invokes the verifier sequentially 24 times, with one Responses API call per
case at the application level. SDK retries may issue additional HTTP requests.

The run prints the dataset version and digest, requested model, aggregate metrics,
and per-case predictions, reasons, and parsed assessments when available. It does
not write a report file or retain the raw provider response. Capture stdout if
per-case predictions and reasons are needed for later analysis. The live test checks that a report was produced and at least one verdict
was returned. It does not require labels to match to pass. Read the report to
assess semantic performance.

## Metrics

The matrix uses expected labels as rows and predicted verdicts or error kinds as
columns. Coverage divides returned verdicts by all cases. `accuracyReturned`
divides exact matches by returned verdicts; `overallExactMatch` divides exact
matches by all cases. Precision uses predicted verdicts, and recall counts errors
as misses for the expected class. Ratios with a zero denominator are `null`.
`severe` counts `contradicted` cases predicted as `supported`; `severeRate` divides
that count by all expected `contradicted` cases. Review this error class first.
The adjudicated V2.0 labels are the scoring baseline. Results from 24 synthetic cases are diagnostic.
