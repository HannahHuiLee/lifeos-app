# Semantic Verifier V2 component audit, December 19

**Provisional review.** The successful run and its aggregate results were
reported by the operator. The raw output for the 24 cases is pending. The
[original baseline JSON](20261212T192851Z-gpt-4.1-mini.json) was verified locally.
The [December 18 experiment record](20261218T1615Z-prompt-component-audit-experiment.md)
covers a separate attempt that produced only API errors.

- Branch: `experiment/semantic-verifier-v2-component-audit`
- Experiment: `53b9652`. Original baseline: `18e7457`.
- Reported resolved model: `gpt-4.1-mini-2025-04-14`.
- Verified local dataset: V2.0, 24 cases, SHA-256
  `d4eda603aa3bd6572eaaf4a67c056bd69ee85871b08e3723b5fc465db45bf790`.
- Verified local experimental prompt SHA-256:
  `ad90bc8b434ba6a7a3f254d8786da535e4407878fbc363b9222ed14eaa307d66`.

| Metric | Original baseline | December 19, operator-reported |
| --- | ---: | ---: |
| Exact match | 15/24 (62.50%) | 19/24 (79.17%) |
| Accuracy among returned verdicts | 15/21 (71.43%) | 19/20 (95%) |
| Coverage | 21/24 (87.50%) | 20/24 (83.33%) |
| Supported precision | 6/8 (75%) | 6/6 (100%) |
| Supported recall | 6/6 (100%) | 6/6 (100%) |
| Supported false positives | 2 | 0 |
| Supported false negatives | 0 | 0 |
| Scope errors | 3 | 4 |
| API errors | 0 | 0 |
| Partial recall | 2/3 (66.67%) | 0/3 |
| Contradicted recall | 6/7 (85.71%) | 7/7 |

## Case-by-case comparison

The baseline column is observed. The December 19 column is inferred from the
reported five unmatched case IDs and the 19/24 exact-match count. A matching
case therefore shows its expected label. The five unmatched cases collectively
include four scope errors and one wrong verdict. Their individual outcomes
cannot be assigned without the raw output.

| Case | Expected | Original baseline | December 19, inferred | Transition |
| --- | --- | --- | --- | --- |
| `basic-1` | supported | supported | supported | Match retained |
| `basic-2` | insufficient_evidence | contradicted | insufficient_evidence | Corrected |
| `basic-3` | contradicted | contradicted | contradicted | Match retained |
| `basic-4` | partial | scope_error | Unmatched | Pre-existing failure |
| `duration-1` | partial | partial | Unmatched | Case-level regression |
| `duration-2` | supported | supported | supported | Match retained |
| `duration-3` | contradicted | contradicted | contradicted | Match retained |
| `duration-4` | insufficient_evidence | insufficient_evidence | Unmatched | Case-level regression |
| `role-1` | partial | partial | Unmatched | Case-level regression |
| `role-2` | insufficient_evidence | partial | insufficient_evidence | Corrected |
| `role-3` | supported | supported | supported | Match retained |
| `role-4` | contradicted | contradicted | contradicted | Match retained |
| `scope-1` | supported | supported | supported | Match retained |
| `scope-2` | contradicted | scope_error | contradicted | Corrected |
| `scope-3` | supported | supported | supported | Match retained |
| `scope-4` | insufficient_evidence | scope_error | Unmatched | Pre-existing failure |
| `quantity-1` | insufficient_evidence | contradicted | insufficient_evidence | Corrected |
| `quantity-2` | contradicted | contradicted | contradicted | Match retained |
| `quantity-3` | contradicted | contradicted | contradicted | Match retained |
| `quantity-4` | insufficient_evidence | supported | insufficient_evidence | Corrected target |
| `cause-1` | insufficient_evidence | supported | insufficient_evidence | Corrected target |
| `cause-2` | supported | supported | supported | Match retained |
| `cause-3` | contradicted | contradicted | contradicted | Match retained |
| `cause-4` | insufficient_evidence | partial | insufficient_evidence | Corrected target |

## Preliminary findings

- **Corrected targets.** The reported matches for `quantity-4`, `cause-1`, and
  `cause-4` reverse the baseline verdicts. The output is needed to confirm
  whether the verifier assessed “often” as a core qualifier, distinguished
  co-occurrence from causation, and assessed frequency and motivation separately.
- **Pre-existing failures.** `basic-4` and `scope-4` returned scope errors in
  the baseline. Its reasons treated missing happiness and missing Current UI
  work as scope problems. The targets are resolvable under the frozen rubric.
  Happiness is a missing detail; Current UI work is an unsupported part of the
  quantified event. Check the four reported scope errors for the same confusion
  once the experiment output is available.
- **Case-level regressions.** `duration-1`, `duration-4`, and `role-1` matched
  the baseline and are unmatched in the reported December 19 run. The rubric
  treats duration and coffee as contextual in `duration-1` and `role-1`.
  In `duration-4`, the excerpt supports neither LifeOS work nor its duration.
  A duration-role change alone cannot explain that last regression because the
  primary work assertion still lacks support. A single paired run does not
  establish repeatability or isolate the prompt as the cause.
- **Verdict and component quality.** The baseline's matching `duration-3`
  and `duration-4` verdicts labeled duration as core, and `role-4` bundled
  supported work and contradicted coffee into one core component. The
  baseline `quantity-1` top-level reason described silence while its component
  claimed contradiction. The experiment's matching verdicts still need direct
  inspection for these and any new finding/reason inconsistencies. An exact
  label match alone cannot verify its component assessments.
- **Truth conditions versus the rubric.** Removing an asserted duration,
  concurrent activity, or emotion can change the literal truth conditions
  while leaving a complete primary assertion. The new rule can classify those
  details as core, in tension with the frozen partial-label policy. This is a
  plausible contributor to the 0/3 partial recall. The specific mechanism
  remains unverified without the experiment's roles, findings, and reasons.

## Recommendation

**ITERATE, pending further validation.** Seven newly matching cases and three
lost matches account for the net gain of four. The improvement in exact match
and supported precision came with lower coverage and zero partial recall.
Treat this as development-set evidence. Save the original December 19 stdout
or JSON separately when it is available, then verify the 24 predictions and
audit each reason and component before closing the experiment review.
