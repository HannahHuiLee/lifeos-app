# December 27 targeted diagnostic reproduction

This three-case reproduction investigated where `partial` cases fail in Semantic Verifier V2. It is development-set evidence. It does not constitute a full benchmark or establish the exact causes of the December 19 failures.

## Run configuration

| Item | Recorded value |
| --- | --- |
| Run start | `2026-12-27T18:45:41.659Z` |
| Experimental prompt | [`53b9652`](https://github.com/HannahHuiLee/lifeos-app/blob/53b9652/lib/claim-support-verifier-v2.ts#L18-L31), with [Observability V1 at `2d1dfa7`](https://github.com/HannahHuiLee/lifeos-app/commit/2d1dfa7) and the unchanged reducer |
| Prompt SHA-256 | `ad90bc8b434ba6a7a3f254d8786da535e4407878fbc363b9222ed14eaa307d66` |
| Frozen dataset | V2.0, 24 fixtures, three selected. Verified SHA-256 `d4eda603aa3bd6572eaaf4a67c056bd69ee85871b08e3723b5fc465db45bf790` |
| Requested and resolved model | `gpt-4.1-mini-2025-04-14` for all three calls, OpenAI SDK `7.4.0` |
| Requests | Three verifier calls, three HTTP 200 responses, zero SDK retries |
| Token usage | 2,521 input, 349 output, 2,870 total |

The preflight compared the original experiment with Observability V1 disabled and enabled. Across nine mock requests, the three modes produced identical serialized request bodies and evaluation outcomes. The live run retained parsed diagnostics for every case without truncation. See the [December 27 diagnostic artifact](phase2-targeted-20261227T184541659Z-57f959b2-d432-4821-ab21-c3040285f5df.diagnostics.v1.json).

## Case findings

| Case | Expected | December 12 baseline | December 19 status | December 27 outcome and diagnostic evidence |
| --- | --- | --- | --- | --- |
| `basic-4` | `partial` | `scope_error` | Unmatched, exact outcome unavailable | `scope_error`. The model called the absence of evidence about happiness a `conflict`. The scope gate stopped with an empty component array. The reducer did not run. |
| `duration-1` | `partial` | `partial` | Unmatched, exact outcome unavailable | `scope_error`. The model acknowledged that H1 supports the work and location, then treated the missing three-hour duration as a `conflict`. The scope gate stopped with an empty component array. The reducer did not run. |
| `role-1` | `partial` | `partial` | Unmatched, exact outcome unavailable | `partial`. Scope was `aligned`. LifeOS work was `core / supported` and drinking coffee was `detail / missing`. The gate passed at `core_required`, the reducer completed, and offline replay returned `partial`. |

The [December 12 baseline JSON](20261212T192851Z-gpt-4.1-mini.json#L531) contains case-level results. The [December 19 provisional report](https://github.com/HannahHuiLee/lifeos-app/blob/adbb379/evals/phase2/results/20261219-prompt-component-audit-review.md#L31-L49) assigns no individual outcome to the five unmatched cases. It reports four scope errors and one wrong verdict across those five cases.

**Confirmed boundary failure.** Scope alignment checks whether the claim's intended targets and text or event level agree with its metadata and cited sources. Evidence sufficiency checks whether those in-scope excerpts support, leave unresolved, or contradict individual assertions. Both December 27 scope errors came from the model interpreting a missing contextual detail as a scope conflict. The application received a parsed assessment and enforced the [scope gate](https://github.com/HannahHuiLee/lifeos-app/blob/2d1dfa7/lib/claim-support-verifier-v2.ts#L172-L195). The [frozen rubric](../label-review.md#L37) treats happiness and exact duration as contextual in these cases. The empty component arrays provide no role assignments to inspect.

**Unconfirmed historical causes.** `basic-4` reproduced the failure mode visible in the December 12 reason. `duration-1` failed relative to December 12. `role-1` matched the baseline, so its reported December 19 failure did not recur here. The December 19 model outputs remain unavailable. This run cannot establish that the audit prompt caused those failures or that the same cases failed at the same stage.

**Separate explanation-quality item.** The `role-1` top-level reason inferred from Starbucks that the location is one where people typically drink coffee. H1 does not establish that generalization, which is unnecessary to determine scope. The component reason correctly marked drinking coffee as missing and the verdict remained `partial`. Review this as an evidence-grounding issue in the reason. Keep role assignment and explanation quality outside the boundary experiment. The hypothesis that the existing truth-conditions instruction sometimes promotes contextual details to `core` remains open. Revisit it if an aligned assessment provides direct evidence of that role error.

## Proposed Scope–Sufficiency Boundary experiment

**Hypothesis.** An explicit distinction between target alignment and missing support will reduce false scope rejections while preserving legitimate gate behavior and downstream evidence judgments.

**Single change.** Compare the original `53b9652` prompt with a variant that edits only its scope instructions. Clarify that `conflict` requires an identifiable disagreement between wording and declared targets or level, and `ambiguous` requires unresolved targets or level. If scope is aligned, evaluate support separately, even when an excerpt omits a detail or an entire assertion. Preserve the text-versus-event distinction for complete excerpts. Hold the component audit, role instructions, model snapshot, SDK options, adapter, Observability V1, schema, reducer, scorer, frozen inputs and labels fixed. Record both prompt hashes and confirm only the scope block differs before execution.

| Stage | Cases and expected behavior |
| --- | --- |
| Targeted comparison | Compare both arms on `basic-4` and `duration-1` over two paired rounds. The candidate should return `aligned` and `partial`, with the relevant contextual detail marked `missing`. Keep `role-1` as a sentinel for `partial` and its existing component roles. |
| Legitimate rejection controls | Use a separate synthetic control set that passes deterministic input validation. For `conflict`, declare `historical-only` with a historical citation while explicitly claiming what the Current record says. For `ambiguous`, combine a statement about what H1 says with a separate real-world event assertion that cannot share the declared level. Each control must stop at `scope_alignment` with its expected alignment category and `reducer: not_run`. Keep these cases outside the frozen dataset and scorer. |
| Full-dataset regression | Run both arms against all 24 frozen fixtures after targeted checks pass. Inspect per-case transitions, false scope rejections, exact match, coverage, returned accuracy, partial recall, supported precision and recall, and contradicted-to-supported errors. Check the text/event pair `scope-2` → `contradicted` and `scope-4` → `insufficient_evidence`, supported controls `scope-1` and `scope-3`, and duration controls `duration-2` → `supported`, `duration-3` → `contradicted`, `duration-4` → `insufficient_evidence`. Review `quantity-4`, `cause-1`, and `cause-4` for loss of the reported audit improvements. Use the fresh paired control as the comparator. |
| Future holdout | Before seeing candidate results, independently adjudicate and freeze a separate synthetic holdout with new domains and phrasings. Include aligned claims with missing details or missing core support, genuine scope conflicts and ambiguities, and complete-excerpt versus event cases. Compare both arms using the same outcome and gate checks. Keep holdout labels and reasons out of model requests, and reserve the holdout for validation after prompt selection. |

**Acceptance.** Advance the candidate to full-dataset checks only if the original arm reproduces at least one targeted false scope rejection, the candidate has zero target scope rejections and returns `partial` on both target cases in both rounds, and every rejection control retains its expected gate outcome. `role-1` must retain its verdict and component roles. Before considering promotion, require fewer false scope rejections on the frozen dataset, no drop in exact match, coverage, partial recall, or supported precision and recall, no new contradicted-to-supported errors, and no newly incorrect judgments in the named regression controls. Require the held-out comparison to preserve genuine rejections and show fewer false scope rejections without a drop in verdict exact match.

**Reject or defer.** Reject the candidate if it lets a genuine scope mismatch reach the reducer, converts missing evidence into support or contradiction, fails the target criteria, or introduces a protected regression. If the original prompt produces no eligible failures in a comparison, the snapshot or request configuration differs, or API errors prevent valid pairing, treat that comparison as inconclusive and defer promotion. A cleaner gate outcome alone is insufficient when the resulting verdict or component assessment is wrong.

The next experiment is proposed only. No prompt changes or additional model calls were made for this report.
