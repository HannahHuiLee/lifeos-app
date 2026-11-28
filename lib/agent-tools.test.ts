import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const { findManyMock } = vi.hoisted(() => ({
  findManyMock: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    reflection: {
      findMany: findManyMock,
    },
  },
}));

import {
  classifyAgentToolExecutionError,
  executeAgentTool,
} from '@/lib/agent-tools';
import { Prisma } from '@/lib/prisma-generated';

describe('executeAgentTool', () => {
  beforeEach(() => {
    findManyMock.mockReset();
  });

  it('executes get_recent_reflections with valid arguments', async () => {
    findManyMock.mockResolvedValue([
      {
        id: 'reflection-1',
        content: '测试 Reflection',
        createdAt: new Date(
          '2026-08-23T12:00:00.000Z'
        ),
      },
    ]);

    const execution = await executeAgentTool(
      'get_recent_reflections',
      '{"limit":1}'
    );

    expect(findManyMock).toHaveBeenCalledWith({
      orderBy: {
        createdAt: 'desc',
      },
      take: 1,
      select: {
        id: true,
        content: true,
        createdAt: true,
      },
    });

    expect(execution).toEqual({
      arguments: {
        limit: 1,
      },
      result: [
        {
          id: 'reflection-1',
          content: '测试 Reflection',
          createdAt:
            '2026-08-23T12:00:00.000Z',
        },
      ],
    });
  });

  it('rejects an unknown tool', async () => {
    await expect(
      executeAgentTool(
        'delete_all_reflections',
        '{}'
      )
    ).rejects.toMatchObject({
      name: 'AgentToolError',
      code: 'unknown_tool',
    });

    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('rejects invalid JSON', async () => {
    await expect(
      executeAgentTool(
        'get_recent_reflections',
        '{"limit":'
      )
    ).rejects.toMatchObject({
      name: 'AgentToolError',
      code: 'invalid_json',
    });

    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('rejects arguments outside the allowed range', async () => {
    await expect(
      executeAgentTool(
        'get_recent_reflections',
        '{"limit":0}'
      )
    ).rejects.toMatchObject({
      name: 'AgentToolError',
      code: 'invalid_arguments',
    });

    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('rejects unknown argument fields', async () => {
    await expect(
      executeAgentTool(
        'get_recent_reflections',
        '{"limit":2,"privateField":true}'
      )
    ).rejects.toMatchObject({
      name: 'AgentToolError',
      code: 'invalid_arguments',
    });

    expect(findManyMock).not.toHaveBeenCalled();
  });

  it.each(['P1001', 'P1002', 'P1003'])(
    'classifies confirmed Prisma initialization failure %s without replacing the error',
    async (code) => {
      const error = new Prisma.PrismaClientInitializationError(
        'SECRET database path and connection details', '5.22.0', code
      );
      // A Prisma type/code alone is insufficient until observed at the query boundary.
      expect(classifyAgentToolExecutionError(error)).toBe('tool_execution_failed');
      findManyMock.mockRejectedValueOnce(error);

      await expect(executeAgentTool('get_recent_reflections', '{"limit":1}'))
        .rejects.toBe(error);
      expect(classifyAgentToolExecutionError(error)).toBe('database_unavailable');
      expect(findManyMock).toHaveBeenCalledTimes(1);
      expect(JSON.stringify({ errorCode: classifyAgentToolExecutionError(error) }))
        .not.toContain('SECRET');
    }
  );

  it('recognizes a known Prisma request error at the query boundary', async () => {
    const error = new Prisma.PrismaClientKnownRequestError('SECRET', {
      code: 'P1001', clientVersion: '5.22.0',
    });
    findManyMock.mockRejectedValueOnce(error);
    await expect(executeAgentTool('get_recent_reflections', '{"limit":1}'))
      .rejects.toBe(error);
    expect(classifyAgentToolExecutionError(error)).toBe('database_unavailable');
  });

  it.each([
    new Error('database unavailable: P1001 SECRET'),
    Object.assign(new Error('SECRET'), { code: 'P1001', errorCode: 'P1001' }),
    new Prisma.PrismaClientInitializationError('SECRET', '5.22.0'),
    new Prisma.PrismaClientInitializationError('SECRET', '5.22.0', 'P1012'),
    new Prisma.PrismaClientKnownRequestError('SECRET', {
      code: 'P2002', clientVersion: '5.22.0',
    }),
    'SECRET non-Error rejection',
    null,
  ])('keeps unknown or other database failures distinct (%#)', async (error) => {
    findManyMock.mockRejectedValueOnce(error);
    await expect(executeAgentTool('get_recent_reflections', '{"limit":1}'))
      .rejects.toBe(error);
    expect(classifyAgentToolExecutionError(error)).toBe('tool_execution_failed');
  });

  it('does not classify result conversion failures as database unavailable', async () => {
    findManyMock.mockResolvedValueOnce([{
      id: 'reflection-1', content: 'SECRET reflection', createdAt: new Date('invalid'),
    }]);
    let failure: unknown;
    try {
      await executeAgentTool('get_recent_reflections', '{"limit":1}');
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(RangeError);
    expect(classifyAgentToolExecutionError(failure)).toBe('tool_execution_failed');
  });
});
