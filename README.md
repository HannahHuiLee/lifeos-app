# LifeOS

## Project Overview

LifeOS is a local-first personal AI application for journaling and English
practice. Its engineering focus is making model-assisted workflows inspectable:
the server controls tool execution, checks citation provenance, and measures
semantic reliability before adding a verifier to the application.

Built with **TypeScript, Next.js, React, Prisma, SQLite, Zod, the OpenAI Responses
API, and Vitest**.

## Key Capabilities

| Capability | Status | Engineering evidence |
| --- | --- | --- |
| Reflection assistant | Implemented on `main` | A bounded tool loop with one read-only tool, server-side authorization, validated arguments, and structured request traces. [Agent route](app/api/agent/route.ts) · [Trace tests](app/api/agent/route.trace.test.ts) |
| Evidence-backed journaling | Implemented on `main` | Save reflections, retrieve earlier records, and check model citations against their source text. [Reflection UI](app/reflection/page.tsx) · [Evidence validation](lib/evidence-validation.ts) |
| English practice | Implemented on `main` | Generate listening exercises from transcripts, preserve session snapshots, and save reading and listening feedback. [Listening architecture](docs/listening-coach-v2-snapshot-based-custom-practice.md) · [Reading analysis route](app/api/reading-sessions/%5Bid%5D/analyze/route.ts) |
| Semantic Verifier V2 | Standalone evaluation on `main` | Assess claim components with structured model output and derive a four-class verdict in code. The component-audit prompt is on a separate experiment branch. [Verifier design](docs/semantic-verifier-v2.md) · [Evaluation harness](evals/phase2/README.md) |

## System Architecture

```mermaid
flowchart LR
    UI["React pages"] --> Agent["Agent API"]
    UI --> Reflection["Reflection APIs"]
    UI --> Practice["Reading and listening APIs"]
    UI -->|"Reading page server query"| Prisma["Prisma"]
    Agent --> Tool["Server tool dispatcher"]
    Tool --> Prisma
    Reflection --> Prisma
    Practice --> Prisma
    Prisma --> DB[("Local SQLite")]
    Agent <-->|"Tool calls and results"| Model["OpenAI Responses API"]
    Reflection <-->|"Structured analysis"| Model
    Practice <-->|"Exercises and feedback"| Model
```

Next.js route handlers own persistence and validation. Reflection records and
ordinary analysis persist in SQLite. The evidence-backed route returns its checked
analysis to the UI for the current session. [Database schema](prisma/schema.prisma)
· [Persisted analysis](app/api/reflections/%5Bid%5D/analyze/route.ts)
· [Evidence-backed route](app/api/reflections/%5Bid%5D/analyze-with-evidence/route.ts)

## Agent Execution and Reliability

```mermaid
flowchart LR
    Req["Validate question"] --> Model["Model response"]
    Model -->|Error| End["Answer or error + trace"]
    Model --> Call{"Tool proposed?"}
    Call -->|No| End
    Call -->|Yes| Budget{"Under four executions?"}
    Budget -->|No| End
    Budget -->|Yes| Gate{"Allowlisted tool and valid arguments?"}
    Gate -->|No| End
    Gate -->|Yes| Read["Read recent reflections through Prisma"]
    Read -->|Results| Out["Return tool result to model"]
    Read -->|Error| End
    Out --> Model
```

The model proposes calls. The server dispatcher authorizes only
`get_recent_reflections` and checks that `limit` is an integer from 1 to 20,
with extra fields rejected. Parallel tool calls are disabled, and a request can
execute up to four tools. This authorization governs tool execution in the
single-user app. [Dispatcher](lib/agent-tools.ts) · [Tool tests](lib/agent-tools.test.ts)

Terminal responses and server logs carry a correlated trace of request
validation, model calls, and tool execution. It records step status, monotonic
duration, safe metadata, and stable error codes. Trace fields exclude question
text and reflection contents. [Trace implementation](lib/agent-trace.ts)
· [Trace tests](app/api/agent/route.trace.test.ts)

## Evidence Verification and Evaluation

```mermaid
flowchart LR
    Reflection["Current reflection"] --> Retrieve["Earlier entries, deduplicated"]
    Retrieve --> Generate["Generate structured insights and citations"]
    Generate --> Check["Check IDs and excerpts, cap confidence"]
    Check --> UI["Return insights to UI"]

    Fixtures["Frozen synthetic claims and evidence"] --> Validate["Check dataset hash and input schema"]
    Validate --> Judge["V2 model assesses claim components"]
    Judge --> Reduce["Derive verdict in code"]
    Reduce --> Score["Score verdicts, coverage, and errors"]
    Judge -->|"Scope, API, or invalid output error"| Score
    Labels["Frozen reference labels"] --> Score
```

The app retrieves up to five earlier entries after normalized exact-content
deduplication. Citation validation filters invalid references and caps confidence
by distinct validated historical IDs. Authentic citations can still leave a
claim unsupported. [Retrieval](lib/reflection-retrieval.ts)
· [Citation checks and confidence limits](lib/evidence-validation.ts)

The standalone verifier checks that cited IDs and source types match the supplied
excerpts before calling the model. The model assesses scope and components, and
the reducer derives `supported`, `partial`, `insufficient_evidence`, or
`contradicted`. Frozen labels enter only at scoring. [V2 contract and reducer](lib/claim-verification-v2.ts)
· [Adapter](evals/phase2/adapter.ts) · [Scoring](evals/phase2/runner.mjs)

**Recorded baseline on `main`.** Evaluation Dataset V2.0 contains 24 synthetic
cases: 6 supported, 3 partial, 8 insufficient-evidence, and 7 contradicted.
The baseline resolved to `gpt-4.1-mini-2025-04-14`. [Cases](evals/phase2/cases.mjs)
· [Dataset hash](evals/phase2/dataset-version.mjs) · [Label rubric](evals/phase2/label-review.md)
· [Baseline JSON](evals/phase2/results/20261212T192851Z-gpt-4.1-mini.json)

## Engineering Case Study: Controlled Prompt Experiment

The baseline sometimes omitted frequency qualifiers, inferred causation from
co-occurrence, or confused missing evidence with contradiction or a scope error.
The hypothesis was that explicitly auditing claim components before assigning
their roles would preserve frequency and causal assertions. Only the prompt
changed between the compared implementations. The fixtures, V2 schema, reducer,
and scorer were held fixed, and both runs used the same reported model snapshot.
[Baseline failure review](evals/phase2/results/20261212T192851Z-gpt-4.1-mini-review.md)

| Metric | Archived baseline | Dec. 19 experiment, operator-reported |
| --- | ---: | ---: |
| Exact match | 15/24 (62.50%) | 19/24 (79.17%) |
| Accuracy among returned verdicts | 15/21 (71.43%) | 19/20 (95.00%) |
| Coverage | 21/24 (87.50%) | 20/24 (83.33%) |
| Supported precision | 6/8 (75%) | 6/6 (100%) |
| Supported recall | 6/6 (100%) | 6/6 (100%) |
| Scope errors | 3 | 4 |
| Partial recall | 2/3 | 0/3 |
| Contradicted recall | 6/7 | 7/7 |

**Release decision: iterate.** All three target cases reportedly improved, but
coverage fell and all three partial cases missed. Next, recover the per-case
output, audit scope and core/detail assessments, and validate on unseen cases
before considering route integration. These 24 cases provide development-set
evidence. The experiment report is branch-only and marks the raw run output as
pending. [Experiment review at its recorded commit](https://github.com/HannahHuiLee/lifeos-app/blob/adbb379f35a1c8b2bbdbb26880d3d6ed685feaf5/evals/phase2/results/20261219-prompt-component-audit-review.md)

## Demo and Getting Started

Use **Node.js 24 and npm**. From a fresh checkout:

```sh
npm ci
cp .env.example .env
npm exec -- prisma generate
npm exec -- prisma migrate deploy
npm run dev
```

Open [localhost:3000](http://localhost:3000). Save two distinct, related entries
under **Reflection**, then run the evidence-backed analysis on the later entry.
Inspect the cited excerpts and confidence label. The example environment enables
`MOCK_LLM=true` for supported flows so this demo can run without a key.

To try **Agent**, add `OPENAI_API_KEY` to your local environment and ask for a
summary of recent reflections. The Agent calls OpenAI even when `MOCK_LLM=true`.
For real model output in mock-enabled flows, set `MOCK_LLM=false`. See
[environment variables](.env.example) and the [opt-in evaluation instructions](evals/phase2/README.md#opt-in-live-run).

## Testing

Run the focused suite without live model calls:

```sh
RUN_REAL_SEMANTIC_VERIFIER_PHASE2=false npm test -- --configLoader runner --no-cache \
  app/api/agent lib/agent-tools.test.ts lib/agent-trace.test.ts \
  lib/reflection-retrieval.test.ts lib/evidence-validation.test.ts \
  lib/claim-support-verifier-v2.test.ts evals/phase2
node --test evals/phase2/test.mjs
npm exec -- tsc --noEmit --incremental false
```

The focused tests cover tool rejection, trace redaction, citation checks, the
verdict reducer, dataset integrity, and keeping reference labels out of model
requests. The full Vitest suite has two known Reading Analyzer assertions that
expect outdated prompt and validation text. [Prompt assertion](lib/reading-analyzer.test.ts#L116)
· [Validation assertion](lib/reading-analyzer.test.ts#L181)

## Known Limitations and Roadmap

- **Local single-user MVP.** Account authentication, multi-user access controls,
  deployment hardening, and centralized monitoring remain future work. Real
  model flows send relevant content to the configured API.
- **Evidence limits.** Retrieval is recency-based. The application validates
  citation provenance and confidence, while semantic support and answer
  correctness still require evaluation.
- **Verifier rollout.** Keep V2 standalone while measuring partial-label and
  scope errors. The next milestone is repeatable results and reason-level
  review on a separate dataset before considering user-facing enforcement.

[MIT License](LICENSE)
