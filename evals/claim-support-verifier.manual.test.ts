import {
    describe,
    expect,
    it,
} from 'vitest';

import {
    buildSyntheticVerifyClaimInput,
    syntheticCases,
} from '@/evals/fixtures/reflection-timeline.synthetic';

import {
    verifyClaimSupport,
} from '@/lib/claim-support-verifier';
import { runEvidenceSupportEvaluation } from './evidence-support-runner';
import { overgeneralizationFixture } from './fixtures/citation-vs-support.synthetic';
import { claimVerificationFixtures } from './fixtures/claim-verification';


// 默认使用 describe.skip，不会意外调用收费 API。
// 只有 RUN_REAL_CLAIM_VERIFIER=true 时才执行。
// 用 Vitest 的 -t 选择一个 synthetic case 运行。
// expectedStatus 来自人工冻结标签。
// actualStatus 来自 Verifier。
// 断言检查链路和输出契约。语义判断通过实际 verdict 和 outcome 单独报告。
// 如果实际状态不是 unsupported，测试仍可能通过，但我们必须把它记录为 Verifier 语义错误。

const runRealVerifier =
    process.env.RUN_REAL_CLAIM_VERIFIER ===
    'true';

const describeRealVerifier =
    runRealVerifier ? describe : describe.skip;

describeRealVerifier(
    'real claim support verifier',
    () => {
        it(
            'checks the canonical synthetic historical-only attribution',
            async () => {
                const fixture =
                    syntheticCases.find(
                        ({ id }) =>
                            id ===
                            'historical-only-attribution'
                    );

                if (
                    !fixture ||
                    !('claim' in fixture)
                ) {
                    throw new Error(
                        'Synthetic historical-only attribution case was not found'
                    );
                }

                const input =
                    buildSyntheticVerifyClaimInput(
                        fixture
                    );

                const startedAt = Date.now();

                const result =
                    await verifyClaimSupport(
                        input
                    );

                const durationMs =
                    Date.now() - startedAt;

                console.info(
                    'Claim verifier manual result:',
                    {
                        fixture: fixture.id,
                        expectedStatus:
                            fixture.claim
                                .expectedStatus,
                        actualStatus:
                            result.status,
                        reason: result.reason,
                        sourceAssessments:
                            result.sourceAssessments,
                        durationMs,
                    }
                );

                expect(result.claimId).toBe(
                    input.claim.claimId
                );

                const expectedSourceKeys =
                    input.evidence
                        .map(
                            ({
                                source,
                                reflectionId,
                            }) =>
                                `${source}:${reflectionId}`
                        )
                        .sort();

                const actualSourceKeys =
                    result.sourceAssessments
                        .map(
                            ({
                                source,
                                reflectionId,
                            }) =>
                                `${source}:${reflectionId}`
                        )
                        .sort();

                expect(actualSourceKeys).toEqual(
                    expectedSourceKeys
                );
            },
            30_000
        );

        const unsupportedCases = [
            'unsupported-environment',
            'not-all-cited-sources-support',
        ].map((id) => {
            const fixture = syntheticCases.find((candidate) => candidate.id === id);

            return {
                caseName: `the unsupported coverage case: ${id}`,
                fixture: fixture && 'claim' in fixture
                    ? {
                        name: fixture.id,
                        expectedStatus: fixture.claim.expectedStatus,
                        input: buildSyntheticVerifyClaimInput(fixture),
                    }
                    : undefined,
            };
        });

        it.each([
            { caseName: 'the paper model claim', fixture: overgeneralizationFixture },
            {
                caseName: 'the supported project control',
                fixture: claimVerificationFixtures.find(
                    ({ input }) => input.claim.claimId === 'supported-shared-project-work'
                ),
            },
            {
                caseName: 'the partial location claim',
                fixture: claimVerificationFixtures.find(
                    ({ input }) => input.claim.claimId === 'partial-historical-only-location'
                ),
            },
            ...unsupportedCases,
        ])(
            'runs $caseName through the evidence support runner',
            async ({ caseName, fixture }) => {
                if (!fixture) {
                    throw new Error(`Missing synthetic fixture for ${caseName}.`);
                }
                if (!process.env.OPENAI_API_KEY) {
                    throw new Error('Set OPENAI_API_KEY in the local process to run this smoke test.');
                }

                const startedAt = Date.now();
                let reason: string | undefined;
                const [result] = await runEvidenceSupportEvaluation(
                    [fixture],
                    async (input) => {
                        const verdict = await verifyClaimSupport(input);
                        reason = verdict.reason;
                        return verdict;
                    }
                );

                console.info('Live evidence support evaluation', {
                    ...result,
                    exactMatch: result.actualStatus === result.expectedStatus,
                    reason,
                    durationMs: Date.now() - startedAt,
                });
                expect(result.actualStatus, 'The live verifier did not return a verdict.').not.toBe('unknown');
            },
            30_000
        );
    }
);
