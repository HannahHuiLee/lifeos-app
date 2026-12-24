import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OpenAI from 'openai';
import { ClaimOutputV2Error, ClaimScopeV2Error, verifyClaimSupportV2 } from './claim-support-verifier-v2';
import { ClaimVerdictV2Schema, deriveClaimVerdictV2, VerifyClaimV2InputSchema } from './claim-verification-v2';
import { runPhase2Evaluation, validatePhase2Cases } from '@/evals/phase2/adapter';
import { runPhase2WithDiagnostics } from '@/evals/phase2/diagnostics';

const { parse } = vi.hoisted(() => ({ parse: vi.fn() }));
vi.mock('openai', async (importOriginal) => {
    const { default: SDK } = await importOriginal<typeof import('openai')>();
    return { default: class {
        static APIError = SDK.APIError;
        static APIConnectionError = SDK.APIConnectionError;
        responses = { parse };
    } };
});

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

describe('V2 diagnostics', () => {
    it('produces identical requests and scores for a full synthetic run with diagnostics on or off', async () => {
        const fixtures = validatePhase2Cases();
        const reason = 'Synthetic assessment.';
        const components = [core, missingDetail];
        const httpError = new OpenAI.APIError(503, { message: 'PRIVATE_ERROR_BODY' }, undefined, new Headers());
        const transportError = new OpenAI.APIConnectionError({ message: 'PRIVATE_TRANSPORT_MESSAGE' });
        const aligned = (id: string) => ({ claimId: id, scopeAlignment: 'aligned', reason, components });
        function mockRun() {
            parse.mockReset()
                .mockResolvedValueOnce({ output_parsed: aligned(fixtures[0].id) })
                .mockResolvedValueOnce({ output_parsed: { ...aligned(fixtures[1].id), scopeAlignment: 'ambiguous', components: [] } })
                .mockResolvedValueOnce({ output_parsed: { ...aligned(fixtures[2].id), scopeAlignment: 'conflict', components: [core] } })
                .mockRejectedValueOnce(new SyntaxError('PRIVATE_PARSER_MESSAGE'))
                .mockResolvedValueOnce({ output_parsed: { scopeAlignment: 'aligned', extra: 'PRIVATE_CANDIDATE' } })
                .mockResolvedValueOnce({ output_parsed: aligned('different-claim') })
                .mockResolvedValueOnce({ output_parsed: { ...aligned(fixtures[6].id), components: [missingDetail] } })
                .mockRejectedValueOnce(httpError)
                .mockRejectedValueOnce(transportError);
            for (const fixture of fixtures.slice(9)) {
                parse.mockResolvedValueOnce({ output_parsed: aligned(fixture.id) });
            }
        }

        const persist = vi.fn<NonNullable<Parameters<typeof runPhase2WithDiagnostics>[2]>>().mockResolvedValue('test.json');
        const info = vi.spyOn(console, 'info').mockImplementation(() => {});
        try {
            mockRun();
            const without = await runPhase2WithDiagnostics(undefined, undefined, persist);
            const requests = JSON.parse(JSON.stringify(parse.mock.calls));
            expect(parse).toHaveBeenCalledTimes(24);
            expect(persist).not.toHaveBeenCalled();

            mockRun();
            const withDiagnostics = await runPhase2WithDiagnostics('unused-test-path', undefined, persist);
            expect(parse).toHaveBeenCalledTimes(24);
            expect(JSON.parse(JSON.stringify(parse.mock.calls))).toEqual(requests);
            expect(withDiagnostics).toEqual(without);
            const artifact = persist.mock.calls[0][1];
            expect(artifact.cases).toHaveLength(24);
            expect(artifact.cases[0]).toEqual({
                caseId: fixtures[0].id, outcome: 'partial',
                verifier: { stage: 'core_required', gate: 'passed', reducer: 'completed', verdict: 'partial', assessment: aligned(fixtures[0].id) },
            });
            expect(artifact.cases.slice(1, 3).map(({ verifier, outcome }) => [
                outcome, verifier?.stage, verifier?.assessment?.scopeAlignment, verifier?.assessment?.components, verifier?.reducer,
            ])).toEqual([
                ['scope_error', 'scope_alignment', 'ambiguous', [], 'not_run'],
                ['scope_error', 'scope_alignment', 'conflict', [core], 'not_run'],
            ]);
            expect(artifact.cases.slice(3, 9).map(({ verifier, outcome }) => [
                outcome, verifier?.stage, verifier?.assessment?.claimId, verifier?.httpStatus, verifier?.verdict, verifier?.reducer,
            ])).toEqual([
                ['invalid_output', 'sdk_parse', undefined, undefined, undefined, 'not_run'],
                ['invalid_output', 'assessment_schema', undefined, undefined, undefined, 'not_run'],
                ['invalid_output', 'claim_id', 'different-claim', undefined, undefined, 'not_run'],
                ['invalid_output', 'core_required', fixtures[6].id, undefined, undefined, 'not_run'],
                ['api_error', 'request', undefined, 503, undefined, 'not_run'],
                ['api_error', 'request', undefined, undefined, undefined, 'not_run'],
            ]);
            expect(JSON.stringify(artifact)).not.toMatch(/PRIVATE_|mock-key|evidenceRefs|expected|output_parsed/);
        } finally {
            info.mockRestore();
        }
    });

    it('isolates synchronous and asynchronous observer failures from verifier results', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const failure = new TypeError('Unexpected SDK failure');
        try {
            const output = { output_parsed: { claimId: 'claim-1', scopeAlignment: 'aligned', reason: core.reason, components: [core, missingDetail] } };
            parse.mockResolvedValueOnce(output).mockResolvedValueOnce(output).mockRejectedValueOnce(failure);
            const original = await verifyClaimSupportV2(input);
            await expect(verifyClaimSupportV2(input, () => { throw new Error('Observer failure'); })).resolves.toEqual(original);
            await expect(verifyClaimSupportV2(input, async () => { throw new Error('Async observer failure'); })).rejects.toBe(failure);
            expect(warn).toHaveBeenCalledTimes(2);
        } finally {
            warn.mockRestore();
        }
    });

    it('redacts and bounds diagnostic text without modifying the verifier result', async () => {
        parse.mockImplementationOnce(async (request: { input: { content: string }[] }) => ({
            output_parsed: {
                claimId: 'claim-1',
                scopeAlignment: 'aligned',
                reason: request.input[0].content + ' mock-key Bearer token-value ' + 'y'.repeat(2500),
                components: [core, ...Array.from({ length: 33 }, () => ({ ...core, reason: 'x'.repeat(2500) }))],
            },
        }));
        const observer = vi.fn<(entry: import('./claim-support-verifier-v2').ClaimVerificationDiagnostic) => void>();
        const result = await verifyClaimSupportV2(input, observer);
        const snapshot = JSON.parse(JSON.stringify(observer.mock.calls[0][0]));
        expect(snapshot.assessment.reason).toMatch(/^\[redacted prompt\] \[redacted\] Bearer \[redacted\]/);
        expect(snapshot.assessment.reasonTruncated).toBe(true);
        expect(snapshot.assessment).not.toHaveProperty('claimIdTruncated');
        expect(snapshot.assessment.components[0]).toEqual(core);
        expect(snapshot.assessment.components[1].reason).toHaveLength(2012);
        expect(snapshot.assessment.components[1].reasonTruncated).toBe(true);
        expect(snapshot.assessment?.components).toHaveLength(32);
        expect(snapshot.componentsTruncated).toBe(true);
        expect(result.components).toHaveLength(34);
        expect(result.reason).toContain('mock-key');
    });
});
