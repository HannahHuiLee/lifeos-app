import { describe, expect, it, vi } from 'vitest';
import OpenAI from 'openai';
import { ClaimOutputV2Error, ClaimScopeV2Error, type verifyClaimSupportV2 } from '@/lib/claim-support-verifier-v2';
import { createPhase2Adapter, runPhase2Evaluation, toVerifierInput, validatePhase2Cases } from './adapter';
import cases from './cases.mjs';
import { labels, score } from './runner.mjs';
import { assertFrozenPhase2Cases } from './dataset';

const fixtures = validatePhase2Cases();
const result = {
    claimId: fixtures[0].id,
    status: 'supported',
    reason: 'H1 supports the claim.',
    components: [{ role: 'core', finding: 'supported', reason: 'H1 reports the event.' }],
} as const;

function mockVerifier() {
    return vi.fn<typeof verifyClaimSupportV2>().mockImplementation(async ({ claim }) => ({
        ...result, claimId: claim.claimId, components: [...result.components],
    }));
}

describe('Phase 2 fixtures and verifier adapter', () => {
    it('validates every case, retains the labels, and maps source identities and levels', () => {
        expect(fixtures).toEqual(cases);
        expect(fixtures).toHaveLength(24);
        expect(new Set(fixtures.map(({ id }) => id)).size).toBe(24);
        for (const { id, input } of fixtures) {
            const mapped = toVerifierInput(input, id);
            expect(mapped.claim.scope).toBe(input.scope === 'current-and-history' ? 'cross-source' : 'historical-only');
            expect(mapped.claim.level).toBe(input.level);
            expect(mapped.evidence).toEqual(input.evidence.map(({ id, source, text }) => ({
                reflectionId: id, source: source === 'history' ? 'historical' : 'current', excerpt: text,
            })));
            expect(mapped.claim.evidenceRefs).toEqual(mapped.evidence.map(({ reflectionId, source }) => ({ reflectionId, source })));
        }
    });

    it('preserves the V2.0 label distribution and detects fixture drift', () => {
        expect(labels.map((label) => fixtures.filter(({ expected }) => expected === label).length))
            .toEqual([6, 3, 8, 7]);
        expect(() => assertFrozenPhase2Cases(cases)).not.toThrow();
        const changed = structuredClone(cases);
        changed[0].input.claim += ' Changed.';
        expect(() => assertFrozenPhase2Cases(changed)).toThrow('content hash mismatch');
    });

    it('sends only the verifier contract and preserves component reasons', async () => {
        const verify = mockVerifier();
        const report = await runPhase2Evaluation(verify);
        expect(verify).toHaveBeenCalledTimes(24);
        fixtures.forEach(({ id, input }, index) => {
            expect(verify).toHaveBeenNthCalledWith(index + 1, toVerifierInput(input, id));
        });
        expect(report.review[0].result).toMatchObject({ reason: result.reason, parts: result.components });
        expect(report.severe).toBe(report.perClass.contradicted.actual);
    });

    it('rejects a historical-only fixture with Current before calling the verifier', async () => {
        const verify = mockVerifier();
        const { id, input } = fixtures[0];
        await expect(createPhase2Adapter(verify)({ ...input, evidence: [...input.evidence, { id: 'C', source: 'current', text: 'Current.' }] }, id))
            .rejects.toHaveProperty('name', 'ZodError');
        expect(verify).not.toHaveBeenCalled();
    });

    it('separates scope, service, and model output failures in the report', async () => {
        const verify = mockVerifier()
            .mockRejectedValueOnce(new ClaimScopeV2Error('ambiguous', 'Unclear target.'))
            .mockRejectedValueOnce(new OpenAI.APIConnectionError({ message: 'Offline' }))
            .mockRejectedValueOnce(new ClaimOutputV2Error('Invalid components.'));
        const report = await runPhase2Evaluation(verify);
        expect(report.review.slice(0, 3).map(({ result }: { result: { outcome: string } }) => result.outcome))
            .toEqual(['scope_error', 'api_error', 'invalid_output']);
        expect(report.review[0].result.reason).toBe('Unclear target.');
        expect(report.coverage).toBe(21 / 24);
    });

    it('rethrows unexpected exceptions unchanged', async () => {
        const bug = new TypeError('Unexpected programming error');
        await expect(runPhase2Evaluation(mockVerifier().mockRejectedValueOnce(bug))).rejects.toBe(bug);
    });
});

describe('Phase 2 metrics', () => {
    it('counts rejected verdicts against recall and tracks severe errors separately', () => {
        expect(labels).toEqual(['supported', 'partial', 'insufficient_evidence', 'contradicted']);
        const expected = ['supported', 'supported', 'contradicted', 'partial', 'insufficient_evidence'];
        const outcomes = ['supported', 'scope_error', 'supported', 'partial', 'api_error'];
        const report = score(expected.map((expected, id) => ({ id, expected })), outcomes.map((outcome, id) => ({ id, outcome })));
        expect(report).toMatchObject({ coverage: 3 / 5, accuracyReturned: 2 / 3, overallExactMatch: 2 / 5, severe: 1, severeRate: 1 });
        expect(report.perClass.supported).toMatchObject({ precision: 1 / 2, recall: 1 / 2 });
        expect(report.perClass.insufficient_evidence.precision).toBeNull();
    });
});
