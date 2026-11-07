import type { SupportResult, VerifyClaimInput } from '@/lib/claim-verification';
import type { LabeledClaimFixture } from './fixtures/claim-verification';

type Verdict = SupportResult['status'];
type ActualStatus = Verdict | 'unknown';
type Outcome = 'TP' | 'TN' | 'FP' | 'FN' | 'unknown';

type EvaluationResult = {
    name: string;
    claimId: string;
    expectedStatus: Verdict;
    actualStatus: ActualStatus;
    outcome: Outcome;
};

function classify(expectedStatus: Verdict, actualStatus: ActualStatus): Outcome {
    if (actualStatus === 'unknown') return 'unknown';

    // The positive class is exactly "unsupported". "partial" is negative here.
    if (expectedStatus === 'unsupported') {
        return actualStatus === 'unsupported' ? 'TP' : 'FN';
    }
    return actualStatus === 'unsupported' ? 'FP' : 'TN';
}

export async function runEvidenceSupportEvaluation(
    cases: readonly LabeledClaimFixture[],
    verify: (input: VerifyClaimInput) => Promise<Pick<SupportResult, 'status'>>
): Promise<EvaluationResult[]> {
    const results: EvaluationResult[] = [];

    for (const { name, input, expectedStatus } of cases) {
        let actualStatus: ActualStatus;
        try {
            actualStatus = (await verify(input)).status;
        } catch {
            actualStatus = 'unknown';
        }

        results.push({
            name,
            claimId: input.claim.claimId,
            expectedStatus,
            actualStatus,
            outcome: classify(expectedStatus, actualStatus),
        });
    }

    return results;
}

export function summarizeEvidenceSupportEvaluation(results: readonly EvaluationResult[]) {
    const counts: Record<Outcome, number> = { TP: 0, TN: 0, FP: 0, FN: 0, unknown: 0 };
    let unknownExpectedUnsupported = 0;

    for (const { outcome, expectedStatus } of results) {
        counts[outcome]++;
        if (outcome === 'unknown' && expectedStatus === 'unsupported') {
            unknownExpectedUnsupported++;
        }
    }

    const { TP, TN, FP, FN } = counts;
    const classified = TP + TN + FP + FN;
    const total = results.length;
    const predictedUnsupported = TP + FP;
    const expectedUnsupportedWithVerdict = TP + FN;

    // Precision and recall are conditional on receiving a verdict.
    return {
        ...counts,
        unknownExpectedUnsupported,
        total,
        classified,
        precision: predictedUnsupported === 0 ? null : TP / predictedUnsupported,
        recall: expectedUnsupportedWithVerdict === 0 ? null : TP / expectedUnsupportedWithVerdict,
        coverage: total === 0 ? null : classified / total,
    };
}
