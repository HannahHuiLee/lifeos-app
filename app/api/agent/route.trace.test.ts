import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OpenAI from 'openai';
import { Prisma } from '@/lib/prisma-generated';
import { POST } from './route';

const { createMock, findManyMock } = vi.hoisted(() => ({
    createMock: vi.fn(), findManyMock: vi.fn(),
}));

vi.mock('openai', () => {
    class APIError extends Error {
        code = 'SECRET_PROVIDER_CODE';
        requestID = 'SECRET_PROVIDER_ID';
        constructor(public status: number) { super('SECRET_RAW_ERROR'); }
    }
    return { default: class {
        static APIError = APIError;
        responses = { create: createMock };
    } };
});
vi.mock('@/lib/prisma', () => ({
    prisma: { reflection: { findMany: findManyMock } },
}));

function proposal(name = 'get_recent_reflections', args = '{"limit":1}') {
    return {
        id: 'SECRET_RESPONSE_ID', output_text: '',
        output: [{ type: 'function_call', call_id: 'SECRET_CALL_ID', name, arguments: args }],
    };
}

function send() {
    return POST(new Request('http://localhost/api/agent', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'SECRET_QUESTION' }),
    }));
}

describe('Agent trace with real dispatcher and mocked database/model', () => {
    beforeEach(() => {
        createMock.mockReset();
        findManyMock.mockReset();
        vi.stubEnv('OPENAI_API_KEY', 'SECRET_API_KEY');
        vi.stubEnv('OPENAI_MODEL', 'SECRET_MODEL');
        vi.spyOn(console, 'info').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => {
        // Check every scenario's console output, including raw error name/message/code.
        const logs = [console.info, console.warn, console.error]
            .flatMap((log) => vi.mocked(log).mock.calls);
        try {
            expect(JSON.stringify(logs)).not.toContain('SECRET');
            expect(logs).toHaveLength(1);
        } finally {
            vi.restoreAllMocks();
            vi.unstubAllEnvs();
        }
    });

    it('records ordered successful steps and exact monotonic durations without sensitive data', async () => {
        let now = 0;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
        vi.spyOn(Date, 'now').mockReturnValue(-9999);
        createMock.mockImplementationOnce(async () => { now = 10; return proposal(); })
            .mockImplementationOnce(async () => {
                now = 40;
                return { id: 'SECRET_FINAL_ID', output: [], output_text: 'SECRET_ANSWER' };
            });
        findManyMock.mockImplementationOnce(async () => {
            now = 25;
            return [{ id: 'SECRET_REFLECTION_ID', content: 'SECRET_REFLECTION', createdAt: new Date(0) }];
        });

        const response = await send();
        const body = await response.json();
        expect(response.status).toBe(200);
        expect(body.answer).toBe('SECRET_ANSWER');
        expect(body.trace).toMatchObject({
            traceId: body.traceId, status: 'completed', durationMs: 40, toolCallCount: 1,
            steps: [
                { step: 'request_validation', status: 'succeeded', durationMs: 0 },
                { step: 'model_request', status: 'succeeded', durationMs: 10 },
                { step: 'tool_call', status: 'succeeded', toolName: 'get_recent_reflections', durationMs: 15, resultCount: 1 },
                { step: 'model_request', status: 'succeeded', durationMs: 15 },
            ],
        });
        expect(JSON.stringify(body.trace)).not.toContain('SECRET');
        expect(vi.mocked(console.info).mock.calls[0][1]).toEqual(body.trace);
        expect(createMock.mock.calls[1][0].input[0]).toMatchObject({
            call_id: 'SECRET_CALL_ID', output: expect.stringContaining('SECRET_REFLECTION'),
        });
    });

    it.each([
        ['SECRET_UNAUTHORIZED_TOOL', '{}', 'unknown_tool', null],
        ['get_recent_reflections', '{"limit":0}', 'invalid_arguments', 'get_recent_reflections'],
        ['get_recent_reflections', '{"limit":1,"SECRET_ARGUMENT":"SECRET"}', 'invalid_arguments', 'get_recent_reflections'],
        ['get_recent_reflections', 'SECRET_INVALID_JSON', 'invalid_json', 'get_recent_reflections'],
    ])('records rejection before database access (%s, %s)', async (name, args, code, toolName) => {
        createMock.mockResolvedValueOnce(proposal(name, args));
        const response = await send();
        const body = await response.json();
        expect(response.status).toBe(502);
        expect(body.trace).toMatchObject({
            traceId: body.traceId, status: 'rejected', errorCode: code, toolCallCount: 0,
        });
        expect(body.trace.steps.at(-1)).toMatchObject({
            step: 'tool_call', status: 'rejected', toolName, errorCode: code,
        });
        expect(findManyMock).not.toHaveBeenCalled();
        expect(createMock).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(body)).not.toContain('SECRET');
    });

    it.each([
        [new Prisma.PrismaClientInitializationError('SECRET_DB_PATH', '5.22.0', 'P1003'), 'database_unavailable'],
        [Object.assign(new Error('SECRET_RAW_ERROR P1001'), { name: 'SECRET_NAME', code: 'P1001' }), 'tool_execution_failed'],
    ])('keeps confirmed database failures distinct from unknown execution failures (%#)', async (error, code) => {
        createMock.mockResolvedValueOnce(proposal());
        findManyMock.mockRejectedValueOnce(error);
        const response = await send();
        const body = await response.json();
        // Existing HTTP behavior stays 500/internal_error; trace is more specific.
        expect(response.status).toBe(500);
        expect(body.code).toBe('internal_error');
        expect(body.trace).toMatchObject({ status: 'failed', errorCode: code, toolCallCount: 0 });
        expect(body.trace.steps.at(-1)).toMatchObject({ step: 'tool_call', status: 'failed', errorCode: code });
        expect(createMock).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(body)).not.toContain('SECRET');
    });

    it('preserves successful tool steps when the following model request fails', async () => {
        createMock.mockResolvedValueOnce(proposal()).mockRejectedValueOnce(new OpenAI.APIError(
            429, {}, 'SECRET', new Headers()
        ));
        findManyMock.mockResolvedValueOnce([]);
        const response = await send();
        const body = await response.json();
        expect(response.status).toBe(503);
        expect(body.trace).toMatchObject({
            traceId: body.traceId, status: 'failed', errorCode: 'llm_rate_limited', toolCallCount: 1,
            steps: [
                { step: 'request_validation', status: 'succeeded' },
                { step: 'model_request', status: 'succeeded' },
                { step: 'tool_call', status: 'succeeded' },
                { step: 'model_request', status: 'failed', errorCode: 'llm_rate_limited' },
            ],
        });
        expect(JSON.stringify(body)).not.toContain('SECRET');
    });

    it.each([
        ['SECRET_MALFORMED_JSON', 400, 'rejected', 'invalid_request_json'],
        ['{}', 400, 'rejected', 'question_required'],
    ])('traces early input rejection (%s)', async (requestBody, httpStatus, status, code) => {
        const response = await POST(new Request('http://localhost/api/agent', {
            method: 'POST', body: requestBody,
        }));
        const body = await response.json();
        expect(response.status).toBe(httpStatus);
        expect(body.trace).toMatchObject({ traceId: body.traceId, status, errorCode: code });
        expect(body.trace.steps).toMatchObject([
            { step: 'request_validation', status, errorCode: code },
        ]);
        expect(createMock).not.toHaveBeenCalled();
        expect(findManyMock).not.toHaveBeenCalled();
        expect(JSON.stringify(body)).not.toContain('SECRET');
    });

    it('records missing model configuration without attempting a model request', async () => {
        vi.stubEnv('OPENAI_API_KEY', '');
        const response = await send();
        const body = await response.json();
        expect(response.status).toBe(500);
        expect(body.trace).toMatchObject({
            traceId: body.traceId, status: 'failed', errorCode: 'llm_not_configured',
            steps: [{ step: 'request_validation', status: 'succeeded' }],
        });
        expect(createMock).not.toHaveBeenCalled();
        expect(JSON.stringify(body)).not.toContain('SECRET');
    });

    it.each([
        [401, 500, 'llm_configuration_error'],
        [403, 500, 'llm_configuration_error'],
        [429, 503, 'llm_rate_limited'],
        [500, 502, 'llm_request_failed'],
    ])('maps provider failure %s to a stable safe code', async (providerStatus, httpStatus, code) => {
        createMock.mockRejectedValueOnce(new OpenAI.APIError(providerStatus, {}, 'SECRET', new Headers()));
        const response = await send();
        const body = await response.json();
        expect(response.status).toBe(httpStatus);
        expect(body.trace).toMatchObject({ status: 'failed', errorCode: code });
        expect(body.trace.steps.at(-1)).toMatchObject({
            step: 'model_request', status: 'failed', errorCode: code,
        });
        expect(JSON.stringify(body)).not.toContain('SECRET');
    });

    it('traces a direct answer without claiming tool execution', async () => {
        createMock.mockResolvedValueOnce({
            id: 'SECRET_RESPONSE_ID', output: [], output_text: 'SECRET_ANSWER',
        });
        const response = await send();
        const body = await response.json();
        expect(response.status).toBe(200);
        expect(body.trace).toMatchObject({
            status: 'completed', toolCallCount: 0,
            steps: [
                { step: 'request_validation', status: 'succeeded' },
                { step: 'model_request', status: 'succeeded' },
            ],
        });
        expect(body.trace.steps).toHaveLength(2);
        expect(findManyMock).not.toHaveBeenCalled();
        expect(JSON.stringify(body.trace)).not.toContain('SECRET');
    });

    it('traces budget rejection without executing a fifth tool', async () => {
        createMock.mockResolvedValue(proposal());
        findManyMock.mockResolvedValue([]);
        const response = await send();
        const body = await response.json();
        expect(response.status).toBe(502);
        expect(body.trace).toMatchObject({
            traceId: body.traceId, status: 'rejected',
            errorCode: 'tool_limit_exceeded', toolCallCount: 4,
        });
        expect(body.trace.steps.at(-1)).toMatchObject({
            step: 'tool_call', status: 'rejected', errorCode: 'tool_limit_exceeded',
        });
        expect(findManyMock).toHaveBeenCalledTimes(4);
        expect(createMock).toHaveBeenCalledTimes(5);
        expect(JSON.stringify(body)).not.toContain('SECRET');
    });

    it('keeps serialization failure distinct from model or database failure', async () => {
        createMock.mockResolvedValueOnce(proposal());
        // Simulate an unexpected non-serializable value after a successful query.
        findManyMock.mockResolvedValueOnce([{
            id: 'SECRET_REFLECTION_ID', content: BigInt(1), createdAt: new Date(0),
        }]);
        const response = await send();
        const body = await response.json();
        expect(response.status).toBe(500);
        expect(body.trace).toMatchObject({
            status: 'failed', errorCode: 'internal_error', toolCallCount: 1,
            steps: [
                { step: 'request_validation', status: 'succeeded' },
                { step: 'model_request', status: 'succeeded' },
                { step: 'tool_call', status: 'succeeded' },
            ],
        });
        expect(body.trace.steps).toHaveLength(3);
        expect(createMock).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(body)).not.toContain('SECRET');
    });
});
