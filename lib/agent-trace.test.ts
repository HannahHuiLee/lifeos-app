import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAgentTrace } from '@/lib/agent-trace';

afterEach(() => {
    vi.restoreAllMocks();
});

describe('Agent trace builder', () => {
    it('shares a request ID and measures durations independently of wall time', () => {
        let now = 100;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
        const wallClock = vi.spyOn(Date, 'now').mockReturnValue(9000);
        const trace = createAgentTrace();

        now = 110;
        const finish = trace.startStep({
            step: 'tool_call', toolName: 'get_recent_reflections',
        });
        wallClock.mockReturnValue(1);
        now = 135;
        finish({ status: 'succeeded', errorCode: null, resultCount: 2 });
        now = 150;

        const snapshot = trace.snapshot('completed');
        expect(snapshot).toMatchObject({
            durationMs: 50,
            toolCallCount: 1,
            steps: [{ durationMs: 25, resultCount: 2 }],
        });
        expect(snapshot.traceId).toMatch(/^[0-9a-f-]{36}$/);
        expect(trace.snapshot('completed').traceId).toBe(snapshot.traceId);
        expect(wallClock).not.toHaveBeenCalled();
    });

    it('retains completed steps before rejection without counting rejected tools', () => {
        const trace = createAgentTrace();
        trace.startStep({ step: 'model_request', toolName: null })({
            status: 'succeeded', errorCode: null,
        });
        trace.startStep({ step: 'tool_call', toolName: null })({
            status: 'rejected', errorCode: 'unknown_tool',
        });

        expect(trace.snapshot('rejected', 'unknown_tool')).toMatchObject({
            status: 'rejected', errorCode: 'unknown_tool', toolCallCount: 0,
            steps: [
                { step: 'model_request', status: 'succeeded' },
                { step: 'tool_call', status: 'rejected', toolName: null },
            ],
        });
    });

    it('strips unexpected runtime fields and isolates snapshots from mutation', () => {
        const trace = createAgentTrace();
        const identity = {
            step: 'tool_call' as const,
            toolName: 'get_recent_reflections' as const,
            prompt: 'SECRET_PROMPT',
            arguments: { limit: 1, privateField: 'SECRET_ARGUMENT' },
        };
        const outcome = {
            status: 'failed' as const,
            errorCode: 'tool_execution_failed' as const,
            result: [{ content: 'SECRET_REFLECTION' }],
            error: new Error('SECRET_ERROR'),
        };
        trace.startStep(identity)(outcome);
        const snapshot = trace.snapshot('failed', 'tool_execution_failed');

        expect(Object.keys(snapshot).sort()).toEqual([
            'durationMs', 'errorCode', 'status', 'steps', 'toolCallCount', 'traceId',
        ]);
        expect(Object.keys(snapshot.steps[0]).sort()).toEqual([
            'durationMs', 'errorCode', 'status', 'step', 'toolName',
        ]);
        expect(JSON.stringify(snapshot)).not.toContain('SECRET_');

        snapshot.steps[0].status = 'succeeded';
        snapshot.steps.length = 0;
        expect(trace.snapshot('failed').steps[0].status).toBe('failed');
    });

    it('rejects unapproved names and error codes at runtime', () => {
        const trace = createAgentTrace();
        expect(() => trace.startStep({
            step: 'tool_call',
            // @ts-expect-error Simulate untrusted JavaScript bypassing TypeScript.
            toolName: 'SECRET_TOOL',
        })).toThrow();

        const finish = trace.startStep({ step: 'tool_call', toolName: null });
        expect(() => finish({
            status: 'failed',
            // @ts-expect-error Provider error codes must not enter the trace directly.
            errorCode: 'SECRET_PROVIDER_CODE',
        })).toThrow();
        expect(trace.snapshot('failed').steps).toEqual([]);
    });

    it('does not record a step twice', () => {
        const trace = createAgentTrace();
        const finish = trace.startStep({ step: 'tool_call', toolName: null });
        finish({ status: 'rejected', errorCode: 'invalid_arguments' });
        expect(() => finish({ status: 'failed', errorCode: 'internal_error' }))
            .toThrow('Trace step already finished');
        expect(trace.snapshot('rejected').steps).toHaveLength(1);
    });
});
