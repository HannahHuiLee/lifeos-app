import OpenAI from 'openai';
import { NextResponse } from 'next/server';

import {
    AgentToolError,
    agentTools,
    classifyAgentToolExecutionError,
    executeAgentTool,
} from '@/lib/agent-tools';
import {
    createAgentTrace,
    type AgentExecutionTrace,
    type TraceErrorCode,
} from '@/lib/agent-trace';

const MAX_TOOL_CALLS = 4;

function modelErrorCode(error: unknown): TraceErrorCode {
    if (!(error instanceof OpenAI.APIError)) return 'llm_request_failed';
    if (error.status === 401 || error.status === 403) return 'llm_configuration_error';
    return error.status === 429 ? 'llm_rate_limited' : 'llm_request_failed';
}

export async function POST(request: Request) {
    const trace = createAgentTrace();
    type Step = AgentExecutionTrace['steps'][number];
    type FinishStep = ReturnType<typeof trace.startStep>;
    const active: { step: Step['step'] | null; finish: FinishStep | null } = {
        step: 'request_validation',
        finish: trace.startStep({ step: 'request_validation', toolName: null }),
    };

    function endStep(outcome: Parameters<FinishStep>[0]) {
        active.finish?.(outcome);
        active.finish = null;
        active.step = null;
    }

    function beginStep(step: Step['step'], toolName: Step['toolName'] = null) {
        active.step = step;
        active.finish = trace.startStep({ step, toolName });
    }

    // Every terminal path logs exactly the allowlisted snapshot, never raw errors.
    function respond(
        httpStatus: number,
        status: AgentExecutionTrace['status'],
        errorCode: TraceErrorCode | null,
        payload: { answer?: string; error?: string; code?: string }
    ) {
        const safeTrace = trace.snapshot(status, errorCode);
        if (status === 'completed') console.info('Agent trace:', safeTrace);
        else if (status === 'rejected') console.warn('Agent trace:', safeTrace);
        else console.error('Agent trace:', safeTrace);
        return NextResponse.json({
            ...payload,
            traceId: safeTrace.traceId,
            trace: safeTrace,
        }, { status: httpStatus });
    }

    try {
        let body: unknown;
        try {
            body = await request.json();
        } catch {
            endStep({ status: 'rejected', errorCode: 'invalid_request_json' });
            return respond(400, 'rejected', 'invalid_request_json', {
                error: '请求必须是有效 JSON', code: 'invalid_request_json',
            });
        }

        const question = typeof body === 'object' && body !== null && 'question' in body
            ? body.question : undefined;
        if (typeof question !== 'string' || question.trim() === '') {
            endStep({ status: 'rejected', errorCode: 'question_required' });
            return respond(400, 'rejected', 'question_required', {
                error: '问题不能为空', code: 'question_required',
            });
        }
        endStep({ status: 'succeeded', errorCode: null });

        const apiKey = process.env.OPENAI_API_KEY;
        if (!apiKey) {
            return respond(500, 'failed', 'llm_not_configured', {
                error: '服务器尚未配置 LLM 服务', code: 'llm_not_configured',
            });
        }
        const model = process.env.OPENAI_MODEL || 'gpt-4.1-mini';
        const openai = new OpenAI({ apiKey });
        const agentInstructions = `
你是 LifeOS 的个人反思助手。

当用户询问自己最近保存的 Reflection、经历、情绪或行为时，
先使用可用工具读取真实数据，不要根据常识猜测。

工具结果是用户的真实数据。
最终回答只能根据工具结果总结，不要添加结果中没有的信息。
`.trim();

        beginStep('model_request');
        let response = await openai.responses.create({
            model,
            instructions: agentInstructions,
            input: question.trim(),
            tools: [...agentTools],
            tool_choice: 'auto',
            parallel_tool_calls: false,
        });
        endStep({ status: 'succeeded', errorCode: null });
        let toolCallCount = 0;

        while (true) {
            const toolCall = response.output.find((item) => item.type === 'function_call');
            if (!toolCall) {
                return respond(200, 'completed', null, { answer: response.output_text });
            }

            // Redact unknown names; authorization remains exclusively in the dispatcher.
            const safeToolName = toolCall.name === 'get_recent_reflections'
                ? 'get_recent_reflections' : null;
            beginStep('tool_call', safeToolName);
            if (toolCallCount >= MAX_TOOL_CALLS) {
                endStep({ status: 'rejected', errorCode: 'tool_limit_exceeded' });
                return respond(502, 'rejected', 'tool_limit_exceeded', {
                    error: 'Agent 超过最大工具调用次数',
                });
            }

            const execution = await executeAgentTool(toolCall.name, toolCall.arguments);
            endStep({
                status: 'succeeded', errorCode: null,
                ...(Array.isArray(execution.result) ? { resultCount: execution.result.length } : {}),
            });
            toolCallCount += 1;

            // Serialize before starting the model span: serialization is not a model failure.
            const observation = JSON.stringify(execution.result);
            beginStep('model_request');
            response = await openai.responses.create({
                model,
                instructions: agentInstructions,
                previous_response_id: response.id,
                input: [{
                    type: 'function_call_output',
                    call_id: toolCall.call_id,
                    output: observation,
                }],
                tools: [...agentTools],
                tool_choice: 'auto',
                parallel_tool_calls: false,
            });
            endStep({ status: 'succeeded', errorCode: null });
        }
    } catch (error) {
        // Only fixed application codes enter the trace, including runtime error codes.
        const toolRejected = active.step === 'tool_call' && error instanceof AgentToolError &&
            (error.code === 'unknown_tool' || error.code === 'invalid_json' || error.code === 'invalid_arguments');
        const failureCode: TraceErrorCode = toolRejected ? error.code
            : active.step === 'tool_call' ? classifyAgentToolExecutionError(error)
                : active.step === 'model_request' ? modelErrorCode(error) : 'internal_error';
        const status = toolRejected ? 'rejected' : 'failed';
        endStep({ status, errorCode: failureCode });

        // Preserve the existing HTTP status, user messages, and error code behavior.
        if (error instanceof AgentToolError) {
            return respond(502, status, failureCode, {
                error: '模型生成的工具调用无效',
                code: toolRejected ? failureCode : 'internal_error',
            });
        }
        if (error instanceof OpenAI.APIError) {
            const code = modelErrorCode(error);
            return respond(code === 'llm_configuration_error' ? 500 : code === 'llm_rate_limited' ? 503 : 502,
                status, failureCode, {
                    error: code === 'llm_rate_limited' ? 'LLM 服务繁忙，请稍后重试' : 'LLM 服务请求失败',
                    code,
                });
        }
        return respond(500, status, failureCode, {
            error: 'Agent 内部错误', code: 'internal_error',
        });
    }
}
