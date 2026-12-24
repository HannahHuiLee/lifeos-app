import { randomUUID } from 'node:crypto';
import { link, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ClaimVerificationDiagnostic, verifyClaimSupportV2 } from '@/lib/claim-support-verifier-v2';
import { runPhase2Evaluation } from './adapter';
import { datasetV2 } from './dataset-version.mjs';
import type { EvaluationOutcome } from './runner.mjs';

type CaseDiagnostic = {
    caseId: string;
    verifier?: ClaimVerificationDiagnostic;
    outcome?: EvaluationOutcome;
};

type DiagnosticArtifact = {
    schemaVersion: 1;
    runId: string;
    dataset: typeof datasetV2;
    requestedModel?: string;
    startedAt: string;
    finishedAt: string;
    runStatus: 'completed' | 'aborted';
    cases: CaseDiagnostic[];
};

async function writeArtifact(directory: string, artifact: DiagnosticArtifact): Promise<string> {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = await mkdtemp(join(directory, '.pending-'));
    const pendingFile = join(temporary, 'diagnostics.json');
    const destination = join(directory, `phase2-${artifact.runId}.diagnostics.v1.json`);
    try {
        await writeFile(pendingFile, JSON.stringify(artifact, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
        // Publish only the complete file. The link fails if the destination exists.
        await link(pendingFile, destination);
        return destination;
    } finally {
        await rm(temporary, { recursive: true, force: true });
    }
}

function report(message: string): void {
    try { console.warn(message); } catch { /* Optional diagnostics. */ }
}

export async function runPhase2WithDiagnostics(
    directory: string | undefined,
    verify?: typeof verifyClaimSupportV2,
    persist: typeof writeArtifact = writeArtifact,
) {
    if (!directory) return runPhase2Evaluation(verify);

    let runId: string;
    let startedAt: string;
    let model: ReturnType<typeof safeRequestedModel>;
    let cases: Map<string, CaseDiagnostic>;
    try {
        runId = randomUUID();
        startedAt = new Date().toISOString();
        model = safeRequestedModel();
        cases = new Map();
    } catch {
        report('Phase 2 diagnostics: collector initialization failed.');
        return runPhase2Evaluation(verify);
    }
    function update(caseId: string, update: Omit<CaseDiagnostic, 'caseId'>) {
        cases.set(caseId, { caseId, ...cases.get(caseId), ...update });
    }

    let runStatus: DiagnosticArtifact['runStatus'] = 'aborted';
    try {
        const result = await runPhase2Evaluation(verify, {
            onVerifier: (id, verifier) => update(id, { verifier }),
            onOutcome: (id, outcome) => update(id, { outcome }),
        });
        runStatus = 'completed';
        return result;
    } finally {
        try {
            const path = await persist(directory, {
                schemaVersion: 1,
                runId,
                dataset: datasetV2,
                ...model,
                startedAt,
                finishedAt: new Date().toISOString(),
                runStatus,
                cases: Array.from(cases.values()),
            });
            try { console.info('Phase 2 diagnostic artifact:', path); } catch { /* Optional diagnostics. */ }
        } catch {
            report('Phase 2 diagnostics: artifact persistence failed.');
        }
    }
}

function safeRequestedModel(): { requestedModel?: string } {
    const model = process.env.OPENAI_MODEL || 'gpt-4.1-mini';
    return /^[a-z0-9][a-z0-9._:-]{0,127}$/i.test(model) && !/^sk-/i.test(model) && model !== process.env.OPENAI_API_KEY
        ? { requestedModel: model } : {};
}
