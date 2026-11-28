# Engineering Decision Record: Agent Execution Trace V1

Date: 2026-11-28. Status: implemented locally; not committed or pushed.
This record does not establish production readiness.

## 1. Overview

The Agent already recorded successful tool calls, total duration, and some errors.
However, failed tool calls had no step, the outer `catch` could not retain earlier
steps, and log fields varied by outcome. V1 provides request correlation and
failure localization. It does not evaluate answer accuracy or semantic support.

`createAgentTrace()` in `lib/agent-trace.ts` provides `startStep()` and `snapshot()`.
`POST()` in `app/api/agent/route.ts` records execution and uses one response/logging
path. `lib/agent-tools.ts` classifies failures at the database query boundary.
The implementation reuses Zod without new dependencies. Tool permissions, argument
rules, database queries, model instructions, and the four-execution limit remain
unchanged.

Scope is in-process metadata tracing for `/api/agent`. Non-goals include persistent
storage, distributed tracing, authentication, multi-user authorization, retries,
token/cost accounting, model evaluation, and an error-trace interface.

## 2. Architecture and Data Flow

```text
app/agent/page.tsx → POST /api/agent
  → request_validation: parse JSON and require a nonempty question
  → model_request: direct answer or tool proposal
  → tool_call: executeAgentTool()
      → authorization: allow only get_recent_reflections
      → validation: JSON.parse + strict Zod schema; integer limit from 1 to 20
      → execution: getRecentReflections() → Prisma findMany() → SQLite
  → JSON.stringify(result) → function_call_output → model_request
  → final answer + trace, or error + trace
```

At the beginning of `POST()`, `createAgentTrace()` generates a `traceId` with
`crypto.randomUUID()`. The request-local builder retains it. The response exposes
it at the top level and in `trace.traceId`; the terminal server log includes the
same ID. It is not forwarded to the model or database. Tool observations continue
to use the original `call_id` to match model calls.

Only `request_validation`, `model_request`, and `tool_call` are instrumented steps.
Authorization, argument validation, and the query share one tool span. Serialization
and final response handling have no separate steps. Direct answers have validation
and model steps only. Missing model configuration produces a request-level failure
without recording a model call that never occurred.

## 3. Key Decisions: WHAT / WHY / HOW

| WHAT | WHY | HOW |
| --- | --- | --- |
| Request correlation and isolated snapshots | Failures must preserve earlier execution facts. | The builder remains accessible to the outer `catch`; `snapshot()` returns a copy. Step status is `succeeded/rejected/failed`; request status is `completed/rejected/failed`. `toolCallCount` counts successful tool executions only. |
| Stable error codes | Error messages can expose private data and do not establish root cause. | Fixed enums replace message matching. Rejections use `unknown_tool/invalid_json/invalid_arguments`; input and configuration failures use `invalid_request_json/question_required/llm_not_configured`. |
| Conservative database classification | An ordinary Error does not establish database unavailability. | At query rejection, `rememberDatabaseFailure()` checks generated Prisma initialization/known-request error types and `P1001/P1002/P1003`. A private WeakSet remembers the object, which is rethrown unchanged. `classifyAgentToolExecutionError()` returns `database_unavailable` or `tool_execution_failed`. |
| Failure attribution by stage | Local processing failures should not be blamed on the model. | `modelErrorCode()` maps 401/403, 429, and other model request failures to fixed `llm_*` codes. Budget rejection uses `tool_limit_exceeded`. Serialization failure without an active step uses `internal_error`. Existing HTTP statuses and normal error messages/codes are retained. |
| Monotonic duration | Wall-clock changes should not distort elapsed time. | Request and step durations use differences from `performance.now()`, not timestamps. Total duration includes uninstrumented work and need not equal the sum of step durations. |
| Explicit field allowlist | TypeScript alone cannot remove extra runtime fields. | Zod validates enums and numbers and strips unknown fields. `respond()` logs only the snapshot, using info/warn/error for completion/rejection/failure. |

**Data policy:** request fields are limited to `traceId`, `status`, `errorCode`,
`durationMs`, `toolCallCount`, and `steps`. Step fields are `step`, `status`,
`toolName`, `durationMs`, `errorCode`, and optional `resultCount`. Tool names are
`get_recent_reflections` or `null`; unknown names are never copied into the trace.
Model names, provider IDs, argument keys, and content lengths from the old trace
are no longer emitted. Raw prompts, questions, reflections, tool arguments/results,
answers, errors/stacks, secrets, and environment configuration are excluded.
This policy applies to tracing; application data still reaches the model and user
through the existing workflow.

**Privacy vs. debuggability:** metadata locates failures but cannot reproduce exact
content issues. The decision favors minimal collection over collecting and then
filtering content. An external tracing platform could support cross-service
queries, but adds dependencies, storage, and configuration beyond this MVP's needs.

## 4. Verification

The tracked diff and untracked implementation/test files were inspected before
writing this record. The following command was rerun:

```sh
npm test -- lib/agent-trace.test.ts lib/agent-tools.test.ts   app/api/agent/route.test.ts app/api/agent/route.trace.test.ts
```

Result: Vitest 4.1.11, exit 0; **4 files / 48 tests passed**. Implementation checks
also passed: `npx tsc --noEmit --incremental false`, the ESLint command below,
and `git diff --check`. The diff check was also run after documentation edits.

```sh
npx eslint lib/agent-trace.ts lib/agent-trace.test.ts   lib/agent-tools.ts lib/agent-tools.test.ts app/api/agent/route.ts   app/api/agent/route.test.ts app/api/agent/route.trace.test.ts
```

| Test file | Verified behavior |
| --- | --- |
| `lib/agent-trace.test.ts` | Shared ID, controlled monotonic timing, wall-clock independence, unknown-field removal, snapshot isolation, invalid enums, and duplicate completion rejection. |
| `lib/agent-tools.test.ts` | Query arguments; rejection before database access; trusted Prisma codes versus forged codes, other errors, and date-conversion failures; original exception identity. |
| `app/api/agent/route.test.ts` | Existing input handling, observation forwarding, direct answers, rate limiting, and tool budget behavior with mocked dispatcher/model. |
| `app/api/agent/route.trace.test.ts` | Real dispatcher with mocked database/model: success, rejection, execution failure, classification, retained steps after model failure, and serialization failure. Each scenario checks one terminal log and excludes injected sensitive markers from response traces/console. |

These tests do not prove answer grounding, production reliability, or complete
privacy protection. They make no real API/database calls. Browser behavior, actual
SQLite failures, deployed log collection, concurrent load, process crashes, and
logging failures remain untested. The full suite and production build were not run
for this documentation task.

## 5. Limitations and Future Work

- Logs are emitted at normal terminal branches; process termination can lose the trace. There is no persistence, query interface, start timestamp, or independent step ID.
- The database code allowlist does not cover every SQLite failure. Unconfirmed failures remain unknown execution failures. WeakSet classification depends on the same object in the same process.
- `lib/prisma.ts` has separate query/error logging outside this privacy guarantee. Schema or logging failures are not guaranteed to produce a trace.
- `app/agent/page.tsx` throws on non-2xx responses before saving the error trace; its local response type has not been aligned with the new contract. Result counts describe cumulative reads, not unique records or answer faithfulness.
- **Smallest next improvement, proposed only:** display the safe `traceId` on UI errors and add a frontend test so users can correlate failures with server logs. Do not expose content or introduce trace storage for this step.

## 6. Interview Summary: B1–B2 English (~60 seconds)

I added an execution trace to the LifeOS agent because the old logs did not keep
failed tool steps. Each request now has one trace ID. The trace records validation,
model requests, and tool calls, including their outcomes and duration. The server
still controls which tool can run and checks its arguments. The trace observes
this process without changing the permissions.

I chose privacy over detailed content logs. We record safe metadata and fixed
error codes, but no questions, reflections, tool results, or raw errors. This makes
exact content problems harder to reproduce. For example, if a tool succeeds but
the next model request is rate limited, the trace keeps the successful tool step
and marks the model step as failed. We can locate the problem without blaming the
database. Forty-eight focused tests passed with mocked services; real-service and
browser behavior still need separate verification.
