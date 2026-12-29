# Scope–Sufficiency Boundary experiment closeout

**Decision: reject the current candidate at Phase 3A. Stop Phase 3B.** The candidate reduced false scope rejections on the selected cases. It failed the required component and verdict checks.

## WHAT

On December 29, 2026, we compared two prompt variants on six synthetic cases over two paired rounds. Three cases came from the frozen dataset. The other three exercised genuine scope conflict, mixed-level ambiguity, and an entirely unsupported but aligned event. The separate controls did not contribute to frozen-dataset scoring.

## WHY

The [December 27 reproduction](../20261227-targeted-diagnostic-reproduction-review.md) showed the verifier treating missing evidence about happiness and duration as scope conflict. The hypothesis was that a scope-only clarification would separate **scope alignment** (whether the intended targets and claim level agree with the declared scope) from **evidence sufficiency** (what the in-scope excerpts support, leave unresolved, or contradict). Acceptance also required correct component roles and final verdicts. More cases reaching the reducer would be insufficient on its own.

## HOW

| Item | Configuration |
| --- | --- |
| Source | Experiment worktree based on `03a5b30`. The control restores the exact `53b9652` prompt. Both arms use Observability V1 from `2d1dfa7`. |
| Control prompt SHA-256 | `ad90bc8b434ba6a7a3f254d8786da535e4407878fbc363b9222ed14eaa307d66` |
| Candidate prompt SHA-256 | `6e4f4711a9363cd8de227b11f29488ad1e5a66f0c0dce73635b6ffe304c1f34c` |
| Frozen V2.0 SHA-256 | `d4eda603aa3bd6572eaaf4a67c056bd69ee85871b08e3723b5fc465db45bf790` |
| Model and client | `gpt-4.1-mini-2025-04-14`, OpenAI SDK `7.4.0`, Node.js `24.18.1`. Temperature, top-p, and maximum output tokens were omitted in both arms. |
| Pairing | For each case, control then candidate in round one, candidate then control in round two. One verifier call per case, arm, and round. |

Mock transport preflight verified that the serialized requests differed only in system prompt content and that identical mock responses produced identical diagnostics. Control request hashes for the three December 27 cases matched the earlier run. The component-role instructions, schema, reducer, scorer, adapter, and frozen fixtures stayed fixed. The [runner instructions](../../scope-boundary/README.md) and [manifest](manifest.json) record how to reproduce the configuration and verify file hashes.

## VERIFY

In the table, `conflict` and `ambiguous` both mean `scope_error` at `scope_alignment`, with the gate stopped and the reducer unrun. A returned verdict means scope was `aligned`, the gate passed at `core_required`, and the reducer completed. Offline replay matched every returned verdict.

| Case | Expected scope and outcome | Round 1 control | Round 1 candidate | Round 2 control | Round 2 candidate |
| --- | --- | --- | --- | --- | --- |
| `basic-4` | aligned, partial | conflict | insufficient_evidence | ambiguous | insufficient_evidence |
| `duration-1` | aligned, partial | conflict | insufficient_evidence | conflict | insufficient_evidence |
| `role-1` | aligned, partial | conflict | partial | conflict | insufficient_evidence |
| `scope-control-conflict` | conflict, scope_error | conflict | conflict | conflict | conflict |
| `scope-control-ambiguous` | ambiguous, scope_error | ambiguous | ambiguous | ambiguous | ambiguous |
| `scope-control-unsupported` | aligned, insufficient_evidence | insufficient_evidence | insufficient_evidence | contradicted | insufficient_evidence |

- **Scope judgment.** Across the three expected-`partial` cases, false scope rejections fell from 6/6 in control to 0/6 in candidate. The control reproduced both target failures. Both legitimate rejection controls retained the expected category and stopped before the reducer in all four observations per case. The candidate's first-round ambiguity reason invoked first-person perspective as a hint of current knowledge. That inference was unsupported and unnecessary to establish the mixed text/event scope.
- **Component roles.** The candidate marked happiness and exact duration as `core / missing` in both rounds. The [frozen rubric](../../label-review.md#L37) treats these details as contextual here. The control also labeled happiness `core / missing` in both rounds before the scope gate stopped. In `role-1`, the candidate classified coffee as `detail / missing` in round one and `core / missing` in round two. The evidence shows a role-classification failure in these assessments. It does not establish which prompt instruction caused it or that the candidate introduced the failure.
- **Evidence findings and reducer.** On the unsupported map-drawing claim, the candidate returned `core / missing` and `insufficient_evidence` twice. Round-two control returned `core / contradicted` although its reason cited only silence about drawing the map. This is an evidence-assessment error. The [reducer](../../../../lib/claim-verification-v2.ts#L68) applied its rules consistently to the recorded inputs.

All 24 calls resolved to the requested snapshot and returned HTTP 200, with zero SDK retries. Usage was **20,672 input tokens + 2,684 output tokens = 23,356 total**.

| Artifact | Input tokens | Output tokens |
| --- | ---: | ---: |
| [Round 1 control](round-1-control.diagnostics.v1.json) | 5,045 | 597 |
| [Round 1 candidate](round-1-candidate.diagnostics.v1.json) | 5,291 | 730 |
| [Round 2 control](round-2-control.diagnostics.v1.json) | 5,045 | 657 |
| [Round 2 candidate](round-2-candidate.diagnostics.v1.json) | 5,291 | 700 |

These are byte-for-byte copies of the four original Observability V1 diagnostic files. They contain parsed synthetic assessments and allowlisted transport metadata. Each copy matched its source SHA-256 and passed schema-field and sensitive-data review, including checks for credentials, authorization headers, connection strings, raw provider payloads, and personal identifiers. The files are complete and no diagnostic truncation was observed.

## DECISION

| Predefined criterion | Result |
| --- | --- |
| Unchanged control reproduces at least one target scope failure | Passed. Both target cases failed scope alignment in both rounds. |
| Candidate resolves target scope and returns `partial` with `detail / missing` in both rounds | Failed. Scope aligned in all four target observations, but all four returned `insufficient_evidence` with a missing core. |
| `role-1` preserves the expected verdict and component roles | Failed in candidate round two. |
| Legitimate scope conflict and ambiguity remain rejected | Passed in both arms and rounds. |
| Aligned, entirely unsupported control remains evidence-insufficient | Candidate passed both rounds. Control round two incorrectly returned `contradicted`. |
| Phase 3B full-set regression and future holdout | Stopped. Full-set coverage, supported precision and recall, partial recall, and scope-error changes were not measured. |

The result provides partial evidence that clearer scope instructions can reduce false scope rejections on these cases. The candidate failed the combined gate and verdict requirements. This six-case development experiment cannot establish generalization, production readiness, the prompt-level cause of role assignment errors, or the exact causes of the December 19 failures.

### Next investigation

Conduct a separate **read-only component-role review**. Compare archived parsed assessments with the [component audit instructions](../../../../lib/claim-support-verifier-v2.ts#L33) and frozen rubric. For each example, identify the primary assertion, any contextual detail, and what evidence would support or contradict each. Discuss how a missing value would affect the verdict if the main assertion were otherwise supported. Keep this review separate from scope changes and from the reason-grounding issue previously recorded for `role-1`.

| Attribute | Core when it defines the primary assertion | Contextual when a separate assertion remains primary |
| --- | --- | --- |
| Time | “I started work before the 9 a.m. deadline.” The time comparison defines the assertion. | “I fixed the login bug, and I started around 9 a.m.” The start time can be contextual when the focus is the fix. |
| Frequency | “I often work on LifeOS before breakfast.” Frequency defines the behavioral pattern. | “I finished the report while my phone buzzed repeatedly.” Frequency qualifies an accompanying activity. |
| Duration | “The work session lasted exactly three hours.” The duration is the main assertion. | “I worked on LifeOS at Starbucks for three hours.” The rubric treats duration as contextual in `duration-1`. |
| Emotion | “I felt relieved during the session.” The reported feeling is the main assertion. | “I worked on LifeOS at Starbucks and felt happy.” The rubric treats happiness as contextual in `basic-4`. |

These examples are for review. They do not change the frozen rubric, fixtures, prompt, or reducer.
