import { describe, expect, it, vi } from 'vitest';
import {
    runEvidenceSupportEvaluation,
    summarizeEvidenceSupportEvaluation,
} from './evidence-support-runner';
import { overgeneralizationFixture } from './fixtures/citation-vs-support.synthetic';
import { claimVerificationFixtures } from './fixtures/claim-verification';

describe('evidence support evaluation runner', () => {
    it('passes only the claim input to the verifier and records a true positive', async () => {
        const fixture = overgeneralizationFixture;
        const verify = vi.fn(async () => ({ status: 'unsupported' as const }));

        const results = await runEvidenceSupportEvaluation([fixture], verify);

        expect(verify).toHaveBeenCalledExactlyOnceWith(fixture.input);
        expect(results).toEqual([{
            name: fixture.name,
            claimId: fixture.input.claim.claimId,
            expectedStatus: 'unsupported',
            actualStatus: 'unsupported',
            outcome: 'TP',
        }]);
    });

    it('records a verifier failure as unknown and still evaluates the next case', async () => {
        const fixture = overgeneralizationFixture;
        const verify = vi.fn(async () => ({ status: 'supported' as const }))
            .mockRejectedValueOnce(new Error('simulated timeout'));

        const results = await runEvidenceSupportEvaluation([fixture, fixture], verify);

        expect(results).toMatchObject([
            { expectedStatus: 'unsupported', actualStatus: 'unknown', outcome: 'unknown' },
            { expectedStatus: 'unsupported', actualStatus: 'supported', outcome: 'FN' },
        ]);
    });
});

describe('evidence support metrics', () => {
    const [supportedFixture, partialFixture, unsupportedFixture] = claimVerificationFixtures;

    it('counts all outcomes and excludes unknowns from precision and recall', async () => {
        // Each mock below supplies a verdict or simulates an unavailable verdict.
        const verify = vi.fn<Parameters<typeof runEvidenceSupportEvaluation>[1]>()
            .mockResolvedValueOnce({ status: 'unsupported' }) // FP
            .mockResolvedValueOnce({ status: 'supported' }) // TN
            .mockResolvedValueOnce({ status: 'partial' }) // FN
            .mockResolvedValueOnce({ status: 'unsupported' }) // FP
            .mockResolvedValueOnce({ status: 'unsupported' }) // TP
            .mockRejectedValueOnce(new Error('simulated timeout'))
            .mockRejectedValueOnce(new Error('simulated timeout'));
        const results = await runEvidenceSupportEvaluation(
            [...claimVerificationFixtures, overgeneralizationFixture, unsupportedFixture, supportedFixture],
            verify
        );

        expect(results.map(({ outcome }) => outcome)).toEqual([
            'FP', 'TN', 'FN', 'FP', 'TP', 'unknown', 'unknown',
        ]);
        expect(summarizeEvidenceSupportEvaluation(results)).toEqual({
            TP: 1, TN: 1, FP: 2, FN: 1, unknown: 2,
            unknownExpectedUnsupported: 1,
            total: 7,
            classified: 5,
            precision: 1 / 3,
            recall: 1 / 2,
            coverage: 5 / 7,
        });
    });

    it('reports null precision when nothing was flagged and zero recall for a missed positive', async () => {
        const results = await runEvidenceSupportEvaluation(
            [overgeneralizationFixture],
            async () => ({ status: 'supported' })
        );

        expect(summarizeEvidenceSupportEvaluation(results)).toMatchObject({
            FN: 1, precision: null, recall: 0, coverage: 1,
        });
    });

    it('reports zero precision for a false alarm and null recall with no reference positives', async () => {
        const results = await runEvidenceSupportEvaluation(
            [partialFixture],
            async () => ({ status: 'unsupported' })
        );

        expect(summarizeEvidenceSupportEvaluation(results)).toMatchObject({
            FP: 1, precision: 0, recall: null, coverage: 1,
        });
    });

    it('reports zero coverage when every call fails', async () => {
        const results = await runEvidenceSupportEvaluation([overgeneralizationFixture], async () => {
            throw new Error('simulated timeout');
        });

        expect(summarizeEvidenceSupportEvaluation(results)).toMatchObject({
            TP: 0, TN: 0, FP: 0, FN: 0, unknown: 1, unknownExpectedUnsupported: 1,
            total: 1, classified: 0, precision: null, recall: null, coverage: 0,
        });
    });

    it('reports undefined ratios for an empty run', () => {
        expect(summarizeEvidenceSupportEvaluation([])).toEqual({
            TP: 0, TN: 0, FP: 0, FN: 0, unknown: 0, unknownExpectedUnsupported: 0,
            total: 0, classified: 0, precision: null, recall: null, coverage: null,
        });
    });
});
