import { describe, expect, it, vi } from 'vitest';
import OpenAI from 'openai';
import { ClaimOutputV2Error, ClaimScopeV2Error, type verifyClaimSupportV2 } from '@/lib/claim-support-verifier-v2';
import { createPhase2Adapter, runPhase2Evaluation, toVerifierInput, validatePhase2Cases } from './adapter';
import cases from './cases.mjs';
import { labels, score } from './runner.mjs';
import { assertFrozenPhase2Cases } from './dataset';
import { runPhase2WithDiagnostics } from './diagnostics';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { datasetV2 } from './dataset-version.mjs';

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

    it('keeps the score and original failures when the outcome collector throws', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const failure = new TypeError('Unexpected programming error');
        const failingCollector = () => { throw new Error('Collector failed'); };
        try {
            const original = await runPhase2Evaluation(mockVerifier());
            await expect(runPhase2Evaluation(mockVerifier(), { onOutcome: failingCollector })).resolves.toEqual(original);
            const verify = mockVerifier().mockResolvedValueOnce({ ...result, components: [...result.components] })
                .mockRejectedValueOnce(failure);
            await expect(runPhase2Evaluation(verify, { onOutcome: failingCollector })).rejects.toBe(failure);
            expect(warn).toHaveBeenCalledTimes(25);
        } finally {
            warn.mockRestore();
        }
    });
});

describe('Phase 2 diagnostic artifacts', () => {
    it('writes unique complete files and preserves observed cases when a run aborts', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'lifeos-phase2-test-'));
        const info = vi.spyOn(console, 'info').mockImplementation(() => {});
        const failure = new TypeError('PRIVATE_ABORT_BODY');
        const historical = 'historical.json';
        try {
            await writeFile(join(directory, historical), 'original', { flag: 'wx' });
            const verify = mockVerifier().mockImplementationOnce(async (input, observer) => {
                observer?.({ stage: 'core_required', gate: 'passed', reducer: 'completed', verdict: 'supported' });
                return { ...result, claimId: input.claim.claimId, components: [...result.components] };
            }).mockImplementationOnce(async (_input, observer) => {
                observer?.({ stage: 'request', gate: 'stopped', reducer: 'not_run' });
                throw failure;
            });
            await expect(runPhase2WithDiagnostics(directory, verify)).rejects.toBe(failure);
            expect(verify).toHaveBeenCalledTimes(2);
            const [partialFile] = (await readdir(directory)).filter((name) => name !== historical);
            const partial = await readFile(join(directory, partialFile), 'utf8');
            expect(JSON.parse(partial)).toMatchObject({
                schemaVersion: 1, dataset: datasetV2, runStatus: 'aborted',
                cases: [
                    { caseId: fixtures[0].id, outcome: 'supported', verifier: { reducer: 'completed' } },
                    { caseId: fixtures[1].id, verifier: { reducer: 'not_run' } },
                ],
            });
            expect(JSON.parse(partial).cases[1]).not.toHaveProperty('outcome');
            expect(partial).not.toContain('PRIVATE_ABORT_BODY');

            await runPhase2WithDiagnostics(directory, mockVerifier());
            const remaining = (await readdir(directory)).filter((name) => name !== historical && name !== partialFile);
            expect(remaining).toHaveLength(1);
            expect(remaining[0]).toMatch(/^phase2-.*\.diagnostics\.v1\.json$/);
            expect(JSON.parse(await readFile(join(directory, remaining[0]), 'utf8')).runStatus).toBe('completed');
            expect(await readFile(join(directory, partialFile), 'utf8')).toBe(partial);
            expect(await readFile(join(directory, historical), 'utf8')).toBe('original');
        } finally {
            info.mockRestore();
            await rm(directory, { recursive: true, force: true });
        }
    });

    it('reports persistence failures separately from a completed score or an original exception', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const persist = vi.fn<NonNullable<Parameters<typeof runPhase2WithDiagnostics>[2]>>()
            .mockRejectedValue(new Error('PRIVATE_WRITER_ERROR'));
        const failure = new TypeError('Unexpected verifier failure');
        try {
            const original = await runPhase2Evaluation(mockVerifier());
            await expect(runPhase2WithDiagnostics('unused-path', mockVerifier(), persist)).resolves.toEqual(original);
            await expect(runPhase2WithDiagnostics('unused-path', mockVerifier().mockRejectedValueOnce(failure), persist)).rejects.toBe(failure);
            expect(persist.mock.calls.map(([, artifact]) => artifact.runStatus)).toEqual(['completed', 'aborted']);
            expect(warn.mock.calls).toEqual([
                ['Phase 2 diagnostics: artifact persistence failed.'],
                ['Phase 2 diagnostics: artifact persistence failed.'],
            ]);
        } finally {
            warn.mockRestore();
        }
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
