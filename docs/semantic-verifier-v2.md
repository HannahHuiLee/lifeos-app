# Semantic Verifier V2, Phase 1

`verifyClaimSupportV2()` is a standalone entry point. V1 retains its original
schema, labels, prompts, and evaluation metrics. V2 has no production caller.

The caller supplies the claim, its asserted relationship, the intended scope,
the claim level, and the cited excerpts. `VerifyClaimV2InputSchema` requires
`historical-only` (history only), `current-only` (one current record), or
`cross-source` (one current record and at least one historical record). Reference
IDs must be unique, and each referenced ID and source label must match at least
one excerpt. Several excerpts may share a reference. Validation checks the
supplied input; it does not look up excerpt provenance in the database.

A `text` claim concerns what a source explicitly says. An `event` claim concerns
what occurred as reported by the evidence. If a historical excerpt omits a UI
completion, it cannot establish either that the record explicitly mentions the
completion or that the event did not happen. When the excerpt may be incomplete,
its omission cannot establish that the entire record is silent. Explicit
quantifiers apply to the domain named by the claim. For example, “both historical
records” applies to those two records and excludes Current.

Structurally inconsistent input fails before the API call. Natural language can
express scope in many ways, so the model checks whether the wording, cited targets,
and declared level agree in the same call it uses to assess components. A conflict
or ambiguity throws `ClaimScopeV2Error` and produces no verdict. The caller must
clarify the input. Split claims that mix text-level and event-level assertions
before retrying. A scope error is separate from insufficient evidence.

The model labels each material component as core or detail and reports support,
missing evidence, or direct contradiction. The application derives the verdict:

| Condition, in order | Verdict |
| --- | --- |
| Direct counterevidence for any asserted component | `contradicted` |
| No direct counterevidence, but a core component lacks support | `insufficient_evidence` |
| All core components supported, but an additional detail lacks support | `partial` |
| All components supported | `supported` |

An assessment with no core component is invalid. The deterministic reducer fixes
precedence; judgment of scope, decomposition, support, and explanation still
comes from the model. Phase 1 tests exercise the contract with simulated outputs.
They do not establish live model accuracy. V1 `unsupported` cases need individual
review before receiving V2 labels.
