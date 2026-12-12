import { z } from 'zod';
import { VerifyClaimInputSchema } from '@/lib/claim-verification';

const ReferenceSchema = VerifyClaimInputSchema.shape.claim.shape.evidenceRefs.element.extend({
    reflectionId: z.string().min(1).refine((id) => id === id.trim()),
});

const EvidenceSchema = ReferenceSchema.extend({
    excerpt: z.string().min(1).refine((excerpt) => excerpt.trim().length > 0),
});

export const VerifyClaimV2InputSchema = z.object({
    claim: VerifyClaimInputSchema.shape.claim.pick({
        claimId: true, claim: true, relationship: true,
    }).extend({
        claim: z.string().min(1).refine((claim) => claim.trim().length > 0),
        scope: z.enum(['historical-only', 'current-only', 'cross-source']),
        level: z.enum(['text', 'event']),
        evidenceRefs: z.array(ReferenceSchema).min(1),
    }).strict(),
    evidence: z.array(EvidenceSchema).min(1),
}).strict().superRefine(({ claim, evidence }, ctx) => {
    const references = new Map<string, 'current' | 'historical'>();
    for (const ref of claim.evidenceRefs) {
        if (references.has(ref.reflectionId)) {
            ctx.addIssue({ code: 'custom', path: ['claim', 'evidenceRefs'], message: 'Each reflection ID must have exactly one reference.' });
        }
        references.set(ref.reflectionId, ref.source);
    }

    const covered = new Set<string>();
    for (const [index, excerpt] of evidence.entries()) {
        if (references.get(excerpt.reflectionId) !== excerpt.source) {
            ctx.addIssue({ code: 'custom', path: ['evidence', index], message: 'Evidence must match a cited reflection ID and source.' });
        } else {
            covered.add(excerpt.reflectionId);
        }
    }
    if (covered.size !== references.size) {
        ctx.addIssue({ code: 'custom', path: ['evidence'], message: 'Every reference must have a matching excerpt.' });
    }

    const currentCount = claim.evidenceRefs.filter((ref) => ref.source === 'current').length;
    const historicalCount = claim.evidenceRefs.length - currentCount;
    const scopeMatches = (claim.scope === 'historical-only' && currentCount === 0) ||
        (claim.scope === 'current-only' && currentCount === 1 && historicalCount === 0) ||
        (claim.scope === 'cross-source' && currentCount === 1 && historicalCount > 0);
    if (!scopeMatches) {
        ctx.addIssue({ code: 'custom', path: ['claim', 'scope'], message: 'Cited sources do not match the declared scope.' });
    }
});

export type VerifyClaimV2Input = z.input<typeof VerifyClaimV2InputSchema>;

export const ClaimVerdictV2Schema = z.enum([
    'supported', 'partial', 'insufficient_evidence', 'contradicted',
]);

// The model supplies component judgments. The application derives the verdict.
export const ClaimComponentAssessmentSchema = z.object({
    role: z.enum(['core', 'detail']),
    finding: z.enum(['supported', 'missing', 'contradicted']),
    reason: z.string().min(1),
});

type ComponentAssessment = z.infer<typeof ClaimComponentAssessmentSchema>;

export function deriveClaimVerdictV2(components: readonly ComponentAssessment[]): z.infer<typeof ClaimVerdictV2Schema> {
    const core = components.filter(({ role }) => role === 'core');
    if (core.length === 0) throw new Error('Verifier assessment requires a core component.');
    if (components.some(({ finding }) => finding === 'contradicted')) return 'contradicted';
    if (core.some(({ finding }) => finding === 'missing')) return 'insufficient_evidence';
    if (components.some(({ finding }) => finding === 'missing')) return 'partial';
    return 'supported';
}
