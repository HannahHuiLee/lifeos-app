# Evaluation Dataset V2.0 label adjudication

The Phase 2 labels below are final for Evaluation Dataset V2.0. All 24 original
IDs and labels are retained. No live verifier results were used.

## Rubric

1. A text claim about a complete supplied excerpt can be checked against that
   exact text. A false assertion about what it contains can be contradicted by
   inspecting the complete excerpt. An excerpt's silence does not establish
   absence from an underlying record or prove an event did not happen.
2. Direct, in-scope counterevidence for any asserted component takes priority,
   including counterevidence for a contextual detail.
3. Missing evidence yields `insufficient_evidence` when a primary assertion is
   unsupported, or `partial` when all primary assertions are supported and only
   contextual details lack support. Use `supported` when all assertions hold.
4. Identify primary assertions by the proposition the sentence asserts. Read
   subordinate activities, duration, and emotion as contextual where the fixture
   specifies a complete primary claim independent of them.
5. Quantifiers apply within their named domain. Frequency qualifiers are core
   when they define the behavioral pattern. Sampled instances alone do not
   establish an undefined frequency such as “often.”
6. Co-occurrence alone does not establish causality or motivation. A direct
   self-report can support an assertion about that person's reported experience.

| Group | Reviewed proposed labels, in case order |
| --- | --- |
| Basic | `supported`, `insufficient_evidence`, `contradicted`, `partial`. Same place does not establish the activity; an explicit location denial does refute it. The last label treats happiness as detail. |
| Duration | `partial`, `supported`, `contradicted`, `insufficient_evidence`. An absent duration can be a missing detail. The different exact total is affirmative counterevidence for the same session. Reading alone cannot support the core. |
| Role | `partial`, `insufficient_evidence`, `supported`, `contradicted`. The first two hinge on which activity is core; the latter two have explicit evidence about coffee. |
| Scope | `supported`, `contradicted`, `supported`, `insufficient_evidence`. The text cases target the cited excerpts. The event case lacks Current UI evidence. See the qualifications below. |
| Quantity | `insufficient_evidence`, `contradicted`, `contradicted`, `insufficient_evidence`. Reading alone leaves work open; explicit denial supplies an in-scope counterexample. A LifeOS session refutes “never.” Three sampled sessions do not establish “often” without a reference window. |
| Cause | `insufficient_evidence`, `supported`, `contradicted`, `insufficient_evidence`. Timing alone is insufficient; an explicit self-report supports the individual's reported effect, and an explicit denial refutes it. The last case also lacks a frequency baseline and a stated motive. |

## Final decisions and fixture edits

| Case | Final label | Rationale |
| --- | --- | --- |
| `scope-2` | `contradicted` | The complete Current excerpt contains no explicit UI mention. The claim now explicitly names the three supplied excerpts as the complete text targets. |
| `scope-4` | `insufficient_evidence` | The claim now identifies the three occasions by their two historical excerpts and one current excerpt. The Current record supports working at home and leaves the UI activity unresolved. |
| `role-1` | `partial` | LifeOS work is the primary assertion; drinking coffee is context. |
| `role-2` | `insufficient_evidence` | Drinking coffee is the primary assertion and lacks evidence. |
| `duration-1` | `partial` | The work and place are supported; duration is contextual for this case. |
| `basic-4` | `partial` | The work and place are supported; happiness is contextual for this case. |
| `quantity-4` | `insufficient_evidence` | “Often” defines the pattern. There is no reference window or representative sample. |
| `cause-4` | `insufficient_evidence` | The core frequency claim lacks support, as does the causal motivation. |

Only the claim strings for `scope-2` and `scope-4` changed in `cases.mjs` and
`review.csv`. Evidence, scope metadata, check notes, and CSV annotation fields
are preserved. The remaining decisions are documented here so the verifier
receives no label hints.

## V1 crosswalk for existing `unsupported` fixtures

These are individually reviewed candidates, outside the 24-case score. All V1
fixtures and results retain the original label. The same V1 label can represent
different V2 outcomes, including a scope error before a verdict.

| V1 fixture | Provisional V2 candidate and reason |
| --- | --- |
| `overgeneralizationFixture` | `insufficient_evidence`. Two successful paper-model attempts do not cover every attempt; there is no failed attempt in the excerpts. |
| Synthetic `historical-only-attribution` (also reused by `claimVerificationFixtures`) | `insufficient_evidence`. Current does not state the location or three hours of focus. |
| Synthetic `unsupported-environment` | `insufficient_evidence`. The Current excerpt does not identify a work environment. |
| Synthetic `unsupported-mental-state` | `insufficient_evidence`. Current does not explicitly report focus. |
| Synthetic `not-all-cited-sources-support` | Resolve scope first. The claim names two historical records, while V1 supplies Current as a target too. With historical-only scope, the second excerpt omits UI completion. `insufficient_evidence` for incomplete record evidence; review separately if the text target is the complete excerpt itself. |
| Atomic `run-04-all-historical-ebr` | `insufficient_evidence` after declaring historical-only scope. The second excerpt mentions LifeOS but supplies no explicit EBR or UI work. |
| Atomic `run-07-shared-environment` | `insufficient_evidence`. Current does not specify an environment. |
| Atomic `run-08-shared-focus` | `insufficient_evidence`. Historical reports focus; Current does not. |
| Atomic `run-09-shared-focus` | `insufficient_evidence`. Focus is also explicit only in the cited Historical excerpt. |
| Atomic `run-09-historical-starbucks` | `insufficient_evidence` with historical-only scope. The cited excerpt says “there” without identifying the location. |

Source fixtures: [paper model](../fixtures/citation-vs-support.synthetic.ts),
[synthetic timeline](../fixtures/reflection-timeline.synthetic.ts), and
[atomic claims](../fixtures/v3-case-5-atomic-claims.ts).
