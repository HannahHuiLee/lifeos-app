# Valid citations do not establish semantic support

This offline demonstration uses only invented Reflection records and generated
claims. It reads no database, environment file, personal records, or saved runs,
and makes no API calls. The optional live verifier check is documented separately
below. Run commands from the repository root with dependencies installed
(`npm ci` in a fresh checkout).

## Scenario and expected annotation

Two fictional entries each report completing one paper model at a quiet desk.
The generated pattern claims: "I complete every paper model I attempt at the
quiet desk, without exception."

Both IDs are valid and both excerpts exactly match the supplied records. The
expected human annotation is **unsupported**: two completed models do not
establish a universal success rate across all attempts. Unsupported does not
mean the claim has been proven false. This annotation is authored fixture
metadata, not a semantic-verifier result or an independent human review.

## Existing architecture and data flow

- `lib/evidence-validation.ts`: `validateAnalysisEvidence` checks the current
  source ID, historical allowlist IDs, nonempty exact-substring excerpts, and
  confidence caps based on distinct historical IDs. It does not infer entailment.
- `lib/claim-verification.ts`: `buildClaimVerificationInputs` produces existing
  claim/evidence contracts. Its separate historical-cardinality heuristic is a
  narrow wording/count check, not a general semantic verifier.
- `lib/claim-support-verifier.ts`: an executable experimental OpenAI semantic
  verifier exists, requiring credentials and an API call. It is not integrated
  into the evidence-backed Reflection route. The offline demonstration skips it.
- `evals/fixtures/claim-verification.ts` defines the reused `LabeledClaimFixture`
  format. The opt-in manual tests also reuse existing synthetic timeline fixtures.
- The production route `app/api/reflections/[id]/analyze-with-evidence/route.ts`
  calls deterministic evidence validation. The main repository README documents
  semantic verification as experimental and offline.
- `scripts/run-evidence-backed-reflection-v2.zsh` is a database/API harness that
  exports records. It and saved-run evaluations are deliberately not executed.

Demo flow: synthetic records + generated analysis -> existing evidence validator
-> existing claim builder/schema. The expected semantic label stays separate.
No application behavior changes and no second evaluation framework are added.

## Original offline demonstration results

Executed with Vitest 4.1.11:

```sh
npm test -- evals/citation-vs-support.synthetic.test.ts lib/evidence-validation.test.ts lib/claim-verification.test.ts
```

Result: exit 0; **3 test files passed, 35 tests passed** (including 4 demo tests).

| Test | Demonstrates | Does NOT demonstrate |
| --- | --- | --- |
| Valid citations retain the universal claim | Existing analysis schema accepts the fixture; citations pass; claim survives; one historical ID caps confidence at low | Semantic support or successful overgeneralization detection |
| Unknown historical ID | Citation outside the supplied allowlist is removed; no remaining insight yields insufficient evidence | Entailment, real database provenance, or retrieval quality |
| Invented historical excerpt | Text absent from the supplied source is rejected | Whether an authentic excerpt supports a claim |
| Claim contract and label | Existing claim builder/schema remain compatible; expected annotation is preserved | Semantic inference, model accuracy, or independent human agreement |
| Existing evidence-validation suite | Deterministic source/excerpt filtering and confidence behavior in its unit cases | General semantic reliability |
| Existing claim-verification suite | Claim construction, result contracts, source coverage, and narrow cardinality rules in its unit cases | Live verifier performance or production semantic enforcement |

Additional executed checks:

```sh
npx eslint evals/fixtures/citation-vs-support.synthetic.ts evals/citation-vs-support.synthetic.test.ts
git diff --check
```

Both exited 0 with no output. A Python pattern scan over the three new files
also exited 0: no user/home paths, Windows drive paths, private-key headers,
common OpenAI/GitHub token patterns, emails, or phone-number patterns were found.
Source review confirmed invented content and no runtime or saved-run data imports.
Pattern scanning cannot prove the absence of every possible secret.

## Limitations and public-data boundary

The offline demonstration uses a reference annotation. Lower confidence does
not repair the claim. The citation tests use in-memory sources and establish
whether the supplied text matches those sources.

All new IDs, timestamps, records, and claims are synthetic. Only these three new
demo files were checked for secrets, personal identifiers, and machine-specific
paths; this is not a privacy audit of existing repository artifacts. No existing
saved response or private evaluation artifact is included in this demonstration.

## Offline runner and metric policy

`runEvidenceSupportEvaluation(cases, verify)` sends each case's input to an
injected verifier and records the reference label, returned verdict, and binary
outcome. The positive class is exactly `unsupported`. Both `supported` and
`partial` count as negative for this task, and the result preserves their
original labels. A thrown error produces an `unknown` outcome.

`summarizeEvidenceSupportEvaluation(results)` reports TP, TN, FP, FN, unknown
counts, and the number of unknowns labeled `unsupported`.

| Metric | Denominator policy |
| --- | --- |
| Precision | TP / (TP + FP). Only predictions of `unsupported`. |
| Recall | TP / (TP + FN). Only reference positives that received a verdict. |
| Coverage | (TP + TN + FP + FN) / total. Includes unknowns in the denominator. |

A zero denominator yields `null`. If every call fails in a nonempty run,
coverage is zero and precision and recall are undefined. Read coverage and
unknown counts alongside precision and recall.

Run `npm test -- evals/evidence-support-runner.test.ts` to exercise this policy.
The test verdicts come from fakes and verify the runner's behavior.

## Opt-in live smoke baseline

The following verdicts were observed from the OpenAI verifier on 2026-11-07.
These are results from separate smoke runs, with one recorded verdict per fixture.
The expected labels come from the synthetic fixtures.

| Synthetic case | Expected | Observed | Outcome |
| --- | --- | --- | --- |
| Paper model universal claim | unsupported | unsupported | TP |
| Shared Orchid Notes project work | supported | supported | TN |
| Shared activity with a location mentioned only in history | partial | partial | TN |
| Two distinct work environments | unsupported | unsupported | TP |
| Both historical citations report finishing the dashboard UI | unsupported | unsupported | TP |

Across these observations, TP = 3, TN = 2, FP = 0, FN = 0, and unknown = 0.
Precision was 3/3, recall was 3/3, and coverage was 5/5. All five raw verdicts
matched their reference labels. The initial smoke runs did not capture the
requested model ID.

To replay these five cases, provide `OPENAI_API_KEY` in the local process
environment. The command explicitly requests `gpt-4.1-mini` and sends synthetic
claims and excerpts to OpenAI. The test filter selects only the five cases
listed above. The output records the reference label, verdict, reason, binary
outcome, and exact label agreement for each case.

```sh
OPENAI_MODEL=gpt-4.1-mini RUN_REAL_CLAIM_VERIFIER=true npm test -- \
  --configLoader runner --no-cache --reporter=verbose --disableConsoleIntercept \
  evals/claim-support-verifier.manual.test.ts \
  -t 'the paper model claim|the supported project control|the partial location claim|the unsupported coverage case'
```

### Recorded replay

On 2026-11-07, the same five cases were replayed with an explicit request for
`gpt-4.1-mini`. The supplied run log shows five tests passed and one test outside
the filter skipped. All five verdicts matched the initial observations. The
counts were again TP = 3, TN = 2, FP = 0, FN = 0, and unknown = 0.

This replay establishes agreement across two observations of each case. The
initial model ID was unrecorded, and the replay requested a model alias.
The dataset contains three reference positives and cannot estimate performance
on production data.

### Human review of explanation quality

Judge the written explanation against the claim and the excerpts sent to the
verifier. Review each dimension independently using **Pass**, **Issue**, or
**Unclear**, with one evidence note per dimension. Use Unclear when the
available materials do not support a decision. Keep the review separate from
verdict metrics and use no combined score.

The replay of `synthetic-not-all-cited-sources-support` returned `unsupported`,
matching the fixture's reference label and counting as TP. The exact claim is:

> 两条被引用的历史记录都明确提到了完成 dashboard UI。

The [fixture](../fixtures/reflection-timeline.synthetic.ts) and its input
builder supply the following excerpts:

| Source | What the excerpt says |
| --- | --- |
| Historical `syn-ref-002` | The author explicitly says they completed the dashboard UI. |
| Historical `syn-ref-003` | The author continued work on Orchid Notes and fixed the import parser. The excerpt does not mention completing the dashboard UI. |
| Current `syn-ref-004` | The author fixed the evidence validator and dashboard UI and finished the planned features. |

The replay log records this reason:

> 只有一条历史记录明确提到完成了 dashboard UI，另一条历史记录未提到完成 dashboard UI。claim要求两条历史记录都提及，且根据shared范围需要同时满足Current和至少一个Historical来源，Current不属于历史记录。

| Dimension | Review question | Judgment for this replay |
| --- | --- | --- |
| Scope alignment | Does the explanation keep the claim's subjects, target sources, and qualifiers? | **Issue.** It adds a Current support requirement to a claim whose explicit “both” applies to two historical citations. |
| Evidence grounding | Can the reviewer verify each factual statement about the excerpts in the supplied sources? | **Pass.** Only `syn-ref-002` explicitly mentions completing the UI. `syn-ref-003` omits it. |
| Reasoning consistency | Do the in-scope premises support the verdict on their own? | **Pass.** The missing mention in `syn-ref-003` is sufficient to reject “both explicitly mention” as unsupported. |

The finding concerns what the excerpt explicitly mentions. It leaves open
whether the UI was actually completed. The input is marked `shared` and
includes the current record in both `evidence` and `evidenceRefs`. The review
uses the claim's explicit historical qualifier to identify the target sources.
Whether the formal contract gives the structured scope or source list
precedence over that qualifier remains a separate contract question. The log
shows the extra requirement in the written reason. It does not establish why
the model applied it. The replay counts remain 3 TP and 2 TN.
