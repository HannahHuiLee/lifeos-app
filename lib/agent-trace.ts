import { z } from 'zod';

const TraceErrorCodeSchema = z.enum([
    'invalid_request_json',
    'question_required',
    'llm_not_configured',
    'unknown_tool',
    'invalid_json',
    'invalid_arguments',
    'database_unavailable',
    'tool_execution_failed',
    'llm_configuration_error',
    'llm_rate_limited',
    'llm_request_failed',
    'tool_limit_exceeded',
    'internal_error',
]);

export type TraceErrorCode = z.infer<typeof TraceErrorCodeSchema>;

const StepIdentitySchema = z.object({
    step: z.enum(['request_validation', 'model_request', 'tool_call']),
    toolName: z.literal('get_recent_reflections').nullable(),
});

const StepOutcomeSchema = z.object({
    status: z.enum(['succeeded', 'rejected', 'failed']),
    errorCode: TraceErrorCodeSchema.nullable(),
    resultCount: z.number().int().nonnegative().optional(),
});

const TraceStepSchema = StepIdentitySchema.extend({
    ...StepOutcomeSchema.shape,
    durationMs: z.number().finite().nonnegative(),
});

const TraceSchema = z.object({
    traceId: z.string().uuid(),
    status: z.enum(['completed', 'rejected', 'failed']),
    errorCode: TraceErrorCodeSchema.nullable(),
    durationMs: z.number().finite().nonnegative(),
    toolCallCount: z.number().int().nonnegative(),
    steps: z.array(TraceStepSchema),
});

export type AgentExecutionTrace = z.infer<typeof TraceSchema>;
type TraceStep = z.infer<typeof TraceStepSchema>;

// Data policy: only the fields in these schemas may leave this builder.
// Zod objects strip unknown fields at runtime, including fields on nested steps.
// Never pass prompts, arguments, results, or raw errors into this API.
export function createAgentTrace() {
    const traceId = crypto.randomUUID();
    const startedAt = performance.now();
    const steps: TraceStep[] = [];

    return {
        startStep(identity: z.infer<typeof StepIdentitySchema>) {
            const safeIdentity = StepIdentitySchema.parse(identity);
            const stepStartedAt = performance.now();
            let finished = false;

            return (outcome: z.infer<typeof StepOutcomeSchema>) => {
                if (finished) {
                    throw new Error('Trace step already finished');
                }

                const safeOutcome = StepOutcomeSchema.parse(outcome);
                const step = TraceStepSchema.parse({
                    ...safeIdentity,
                    ...safeOutcome,
                    durationMs: performance.now() - stepStartedAt,
                });
                steps.push(step);
                finished = true;
            };
        },

        snapshot(
            status: AgentExecutionTrace['status'],
            errorCode: TraceErrorCode | null = null
        ): AgentExecutionTrace {
            // Parsing also creates a fresh copy: callers cannot mutate stored steps.
            return TraceSchema.parse({
                traceId,
                status,
                errorCode,
                durationMs: performance.now() - startedAt,
                toolCallCount: steps.filter(
                    (step) => step.step === 'tool_call' && step.status === 'succeeded'
                ).length,
                steps,
            });
        },
    };
}
