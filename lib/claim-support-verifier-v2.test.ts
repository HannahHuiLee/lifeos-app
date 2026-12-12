import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaimOutputV2Error, ClaimScopeV2Error, verifyClaimSupportV2 } from './claim-support-verifier-v2';
import { ClaimVerdictV2Schema, deriveClaimVerdictV2, VerifyClaimV2InputSchema } from './claim-verification-v2';
import { runPhase2Evaluation, validatePhase2Cases } from '@/evals/phase2/adapter';

const { parse } = vi.hoisted(() => ({ parse: vi.fn() }));
vi.mock('openai', () => ({ default: class { responses = { parse }; } }));

const historical = { source: 'historical', reflectionId: 'h1' } as const;
const current = { source: 'current', reflectionId: 'c1' } as const;
const cited = { ...historical, excerpt: 'I finished the dashboard UI.' };
const currentExcerpt = { ...current, excerpt: 'I fixed the parser.' };
const input = {
    claim: {
        claimId: 'claim-1',
        claim: 'The cited historical record explicitly mentions finishing the dashboard UI.',
        relationship: 'supports' as const,
        scope: 'historical-only' as const,
        level: 'text' as const,
        evidenceRefs: [historical],
    },
    evidence: [cited],
};
const core = { role: 'core', finding: 'supported', reason: 'h1 reports finishing the UI.' } as const;
const missingCore = { ...core, finding: 'missing' } as const;
const missingDetail = { ...missingCore, role: 'detail' } as const;
const contradictedDetail = { ...missingDetail, finding: 'contradicted' } as const;

beforeEach(() => {
    parse.mockReset();
    vi.stubEnv('OPENAI_API_KEY', 'mock-key');
});
afterEach(() => vi.unstubAllEnvs());

describe('V2 verdict contract', () => {
    it.each([
        ['supported', [core]],
        ['partial', [core, missingDetail]],
        ['insufficient_evidence', [core, missingCore, missingDetail]],
        ['contradicted', [core, missingCore, contradictedDetail]],
    ] as const)('derives %s from component findings', (expected, components) => {
        expect(deriveClaimVerdictV2(components)).toBe(expected);
        expect(ClaimVerdictV2Schema.parse(expected)).toBe(expected);
    });

    it('rejects the legacy verdict and assessments without a core', () => {
        expect(ClaimVerdictV2Schema.safeParse('unsupported').success).toBe(false);
        expect(() => deriveClaimVerdictV2([missingDetail])).toThrow('requires a core');
    });
});

describe('V2 preflight validation', () => {
    it.each([
        ['uncited excerpt', input.claim, [cited, currentExcerpt]],
        ['missing excerpt', { ...input.claim, evidenceRefs: [historical, { ...historical, reflectionId: 'h2' }] }, [cited]],
        ['mismatched source', input.claim, [{ ...cited, source: 'current' }]],
        ['duplicate reference', { ...input.claim, evidenceRefs: [historical, historical] }, [cited]],
        ['blank excerpt', input.claim, [{ ...cited, excerpt: '  ' }]],
        ['historical-only with Current', { ...input.claim, evidenceRefs: [historical, current] }, [cited, currentExcerpt]],
        ['cross-source with no Current', { ...input.claim, scope: 'cross-source' }, [cited]],
        ['current-only with historical evidence', { ...input.claim, scope: 'current-only' }, [cited]],
        ['unknown claim level', { ...input.claim, level: 'unknown' }, [cited]],
    ])('rejects %s before model contact', async (_name, claim, evidence) => {
        const invalidInput = { claim, evidence };
        expect(VerifyClaimV2InputSchema.safeParse(invalidInput).success).toBe(false);
        await expect(verifyClaimSupportV2(invalidInput as typeof input)).rejects.toHaveProperty('name', 'ZodError');
        expect(parse).not.toHaveBeenCalled();
    });

    it('allows multiple excerpts of one source and validates current-only and cross-source inputs', () => {
        expect(VerifyClaimV2InputSchema.safeParse({ ...input, evidence: [cited, { ...cited, excerpt: 'Second excerpt.' }] }).success).toBe(true);
        expect(VerifyClaimV2InputSchema.safeParse({ claim: { ...input.claim, scope: 'current-only', evidenceRefs: [current] }, evidence: [currentExcerpt] }).success).toBe(true);
        expect(VerifyClaimV2InputSchema.safeParse({ claim: { ...input.claim, scope: 'cross-source', evidenceRefs: [current, historical] }, evidence: [currentExcerpt, cited] }).success).toBe(true);
    });
});

describe('V2 model boundary', () => {
    it('keeps frozen labels and review notes out of all 24 model requests', async () => {
        const fixtures = validatePhase2Cases();
        for (const fixture of fixtures) {
            parse.mockResolvedValueOnce({ output_parsed: {
                claimId: fixture.id, scopeAlignment: 'aligned', reason: core.reason, components: [core],
            } });
        }
        const report = await runPhase2Evaluation();
        expect(report.returned).toBe(24);
        expect(parse).toHaveBeenCalledTimes(24);
        for (const [index, [request]] of parse.mock.calls.entries()) {
            const fixture = fixtures[index];
            const evidence = fixture.input.evidence.map(({ id, source, text }) => ({
                reflectionId: id, source: source === 'history' ? 'historical' : 'current', excerpt: text,
            }));
            expect(request.input.map(({ role }: { role: string }) => role)).toEqual(['system', 'user']);
            expect(request.input[0].content).toBe(parse.mock.calls[0][0].input[0].content);
            expect(request.input[0].content).not.toContain(fixture.check);
            expect(JSON.parse(request.input[1].content)).toEqual({
                claim: {
                    claimId: fixture.id,
                    claim: fixture.input.claim,
                    scope: fixture.input.scope === 'historical-only' ? 'historical-only' : 'cross-source',
                    level: fixture.input.level,
                    relationship: 'supports',
                    evidenceRefs: evidence.map(({ reflectionId, source }) => ({ reflectionId, source })),
                },
                evidence,
            });
        }
    });

    it('sends only historical targets for a historical-only text claim', async () => {
        parse.mockResolvedValue({ output_parsed: { claimId: 'claim-1', scopeAlignment: 'aligned', reason: core.reason, components: [core] } });
        await expect(verifyClaimSupportV2(input)).resolves.toMatchObject({ status: 'supported' });
        expect(JSON.parse(parse.mock.calls[0][0].input[1].content)).toEqual(input);
    });

    it.each(['conflict', 'ambiguous'] as const)('surfaces %s as an input scope error without a verdict', async (alignment) => {
        parse.mockResolvedValue({ output_parsed: { claimId: 'claim-1', scopeAlignment: alignment, reason: 'The intended targets or level do not match.', components: [] } });
        const request = verifyClaimSupportV2({ ...input, claim: { ...input.claim, level: 'event' } });
        await expect(request).rejects.toBeInstanceOf(ClaimScopeV2Error);
        await expect(request).rejects.toMatchObject({ alignment });
    });

    it('rejects an assessment for another claim', async () => {
        parse.mockResolvedValue({ output_parsed: { claimId: 'other', scopeAlignment: 'aligned', reason: core.reason, components: [core] } });
        await expect(verifyClaimSupportV2(input)).rejects.toThrow('mismatched claim ID');
    });

    it.each([
        null,
        { claimId: 'claim-1', scopeAlignment: 'aligned', reason: core.reason, components: [missingDetail] },
    ])('classifies unusable model assessments as output errors (%#)', async (output_parsed) => {
        parse.mockResolvedValue({ output_parsed });
        await expect(verifyClaimSupportV2(input)).rejects.toBeInstanceOf(ClaimOutputV2Error);
    });

    it('classifies malformed JSON from response parsing as an output error', async () => {
        parse.mockRejectedValue(new SyntaxError('Unexpected end of JSON input'));
        await expect(verifyClaimSupportV2(input)).rejects.toBeInstanceOf(ClaimOutputV2Error);
    });
});
