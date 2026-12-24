import OpenAI from 'openai';
import { z } from 'zod';
import {
    ClaimOutputV2Error, ClaimScopeV2Error, verifyClaimSupportV2, type ClaimVerificationDiagnostic,
} from '@/lib/claim-support-verifier-v2';
import { ClaimVerdictV2Schema, VerifyClaimV2InputSchema } from '@/lib/claim-verification-v2';
import cases from './cases.mjs';
import { assertFrozenPhase2Cases } from './dataset';
import { run, type EvaluationOutcome } from './runner.mjs';

type EvaluationObservers = {
    onVerifier?: (id: string, entry: ClaimVerificationDiagnostic) => void;
    onOutcome?: (id: string, outcome: EvaluationOutcome) => void;
};

const PackageInputSchema = z.object({
    claim: z.string(),
    scope: z.enum(['historical-only', 'current-and-history']),
    level: z.enum(['text', 'event']),
    evidence: z.array(z.object({ id: z.string(), source: z.enum(['history', 'current']), text: z.string() })),
});
const CaseSchema = z.object({
    id: z.string().min(1),
    group: z.string().min(1),
    input: PackageInputSchema,
    expected: ClaimVerdictV2Schema,
    check: z.string().min(1),
});

export function toVerifierInput(input: unknown, id: string) {
    const parsed = PackageInputSchema.parse(input);
    const evidence = parsed.evidence.map(({ id, source, text }) => ({
        reflectionId: id,
        source: source === 'history' ? 'historical' : 'current',
        excerpt: text,
    }));
    return VerifyClaimV2InputSchema.parse({
        claim: {
            claimId: id,
            claim: parsed.claim,
            scope: parsed.scope === 'current-and-history' ? 'cross-source' : parsed.scope,
            level: parsed.level,
            relationship: 'supports',
            evidenceRefs: evidence.map(({ reflectionId, source }) => ({ reflectionId, source })),
        },
        evidence,
    });
}

class EvaluationError extends Error {
    constructor(readonly kind: 'scope_error' | 'api_error' | 'invalid_output', message: string) {
        super(message);
    }
}

export function createPhase2Adapter(
    verify: typeof verifyClaimSupportV2 = verifyClaimSupportV2,
    onVerifier?: EvaluationObservers['onVerifier'],
) {
    return async (input: unknown, id: string) => {
        // Invalid fixture input aborts the run rather than counting as a model failure.
        const validated = toVerifierInput(input, id);
        try {
            const result = onVerifier
                ? await verify(validated, (entry) => onVerifier(id, entry))
                : await verify(validated);
            return { verdict: result.status, reason: result.reason, parts: result.components };
        } catch (error) {
            if (error instanceof ClaimScopeV2Error) throw new EvaluationError('scope_error', error.message);
            if (error instanceof OpenAI.APIError) throw new EvaluationError('api_error', 'Model API call failed.');
            if (error instanceof ClaimOutputV2Error) throw new EvaluationError('invalid_output', error.message);
            throw error;
        }
    };
}

export function validatePhase2Cases(data: unknown = cases) {
    const parsed = z.array(CaseSchema).length(24).parse(data);
    if (new Set(parsed.map(({ id }) => id)).size !== parsed.length) {
        throw new Error('Phase 2 case IDs must be unique.');
    }
    for (const { id, input } of parsed) toVerifierInput(input, id);
    return parsed;
}

export function runPhase2Evaluation(
    verify: typeof verifyClaimSupportV2 = verifyClaimSupportV2,
    observers?: EvaluationObservers,
) {
    assertFrozenPhase2Cases(cases);
    const validatedCases = validatePhase2Cases();
    return run(createPhase2Adapter(verify, observers?.onVerifier), validatedCases, observers?.onOutcome);
}
