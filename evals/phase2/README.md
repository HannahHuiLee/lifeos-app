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
and per-case predictions, reasons, and parsed assessments when available.
The live test checks that a report was produced and at least one verdict was
returned. Read the report to assess semantic performance.

## Evaluation diagnostics V1

Set `PHASE2_DIAGNOSTICS_DIR` to a writable local directory when opting in to the
live command above. Leave it unset for the existing stdout-only behavior. The
diagnostics directory flag alone does not enable live evaluation. Collection
runs only on the frozen synthetic Phase 2 dataset.

Each run writes a unique `phase2-<runId>.diagnostics.v1.json` file. A complete
temporary file is published to that name without replacing an existing file.
The destination filesystem must support hard links. The artifact contains:

- `schemaVersion`, `runId`, dataset version and SHA-256, requested model when
  safe to record, start and finish timestamps, and evaluation `runStatus`.
- A `cases` array identified by `caseId`, with the observed `verifier` stage, gate outcome,
  reducer status, schema-valid assessment, and verdict where available. An API
  failure can include the numeric HTTP status. The `outcome` field comes from
  the same evaluation row used by the existing scorer.

Resolve inputs and expected labels from the dataset version, hash, and case ID.
Successful and rejected assessments retain the model's scope decision and
parsed components when available. SDK parse failures may have no assessment.
An empty array represents an observed empty array. Unavailable fields are
omitted. The artifact stores no raw provider response, full prompt, request
body, headers, or raw exceptions. Read the diagnostic state as follows:

- `stage` is the last verifier stage reached. `input` and `configuration`
  cover input validation and credential setup. `request` covers the SDK call,
  and `sdk_parse` identifies a parse error from that call. The remaining stages
  are the application checks in order: `assessment_schema`, `claim_id`,
  `scope_alignment`, and `core_required`.
- `gate: stopped` means the verifier exited before clearing all checks.
  `gate: passed` means it cleared them. A successful case records
  `stage: core_required` because that is the last gate reached, together with
  `gate: passed` and `reducer: completed`.
- `reducer: not_run` means the reducer was never invoked. `completed` means it
  returned a verdict. `failed` means execution entered the reducer and did not
  return a verdict. Only `completed` records a verifier `verdict`.

Diagnostic text is redacted, then capped at 2,000 characters plus a truncation
marker. `reasonTruncated: true` marks a capped reason on the assessment or on
the individual component. `claimIdTruncated: true` marks a capped assessment
ID. `componentsTruncated: true` marks an incomplete component array. Only the
first 32 components are included. Absent flags mean the corresponding value
was not capped, though strings can still contain redactions. Treat a flagged
array as a prefix, even when the artifact includes the original verdict. The
evaluator computes its verdict and score from the original values.

Handled aborts save observations collected so far, without outcome rows for
unexecuted cases. Forced termination before publication can lose the artifact
and leave a temporary directory. Collector and writer failures are reported
separately without replacing the evaluation score or original exception.

## Metrics

The matrix uses expected labels as rows and predicted verdicts or error kinds as
columns. Coverage divides returned verdicts by all cases. `accuracyReturned`
divides exact matches by returned verdicts; `overallExactMatch` divides exact
matches by all cases. Precision uses predicted verdicts, and recall counts errors
as misses for the expected class. Ratios with a zero denominator are `null`.
`severe` counts `contradicted` cases predicted as `supported`; `severeRate` divides
that count by all expected `contradicted` cases. Review this error class first.
The adjudicated V2.0 labels are the scoring baseline. Results from 24 synthetic cases are diagnostic.
