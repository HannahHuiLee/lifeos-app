import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { model, promptHashes, sha256, withArms } from './arms.mjs';
import { offlinePreflight, runTargeted } from './experiment.mjs';

async function withOutput(callback) {
    const directory = await mkdtemp(join(tmpdir(), 'lifeos-scope-test-'));
    try {
        return await callback(directory);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

const loadArtifact = async (output, round, arm) =>
    JSON.parse(await readFile(join(output, 'round-' + round, arm, 'diagnostics.v1.json'), 'utf8'));

test('verifies historical control requests and equivalent diagnostics for six cases', async () => {
    await withArms(async (arms) => {
        const report = await offlinePreflight(arms);
        assert.equal(report.mockRequests, 24);
        assert.equal(report.matchesDecember27ControlRequests, true);
        assert.equal(report.onlySystemPromptDiffers, true);
        assert.equal(report.identicalDiagnosticsForIdenticalResponses, true);
    });
});

test('pairs requests by case, reverses arms, and writes separate sanitized artifacts', async () => {
    await withOutput((directory) => withArms(async (arms, metadata) => {
        const preflight = await offlinePreflight(arms);
        const seen = [];
        const transport = async (_url, init) => {
            const request = JSON.parse(init.body);
            const claimId = JSON.parse(request.input[1].content).claim.claimId;
            const arm = sha256(request.input[0].content) === promptHashes.control ? 'control' : 'candidate';
            seen.push([claimId, arm]);
            const fixture = arms[arm].cases.find(({ id }) => id === claimId);
            const scopeAlignment = claimId === 'basic-4' && arm === 'control' ? 'conflict' : fixture.scopeAlignment;
            const components = scopeAlignment === 'aligned' ?
                [{ role: 'core', finding: fixture.expected ? 'supported' : 'missing', reason: 'Mock primary assertion.' }] : [];
            if (scopeAlignment === 'aligned' && fixture.expected) {
                components.push({ role: 'detail', finding: 'missing', reason: 'Mock contextual detail.' });
            }
            return Response.json({ model, status: 'completed', output: [{
                type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
                    claimId, scopeAlignment, reason: 'Mock assessment.', components,
                }) }],
            }], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 }, unlisted: 'DO_NOT_STORE' });
        };
        const result = await runTargeted(arms, { directory, key: 'mock-secret', metadata, preflight, transport });
        const ids = preflight.caseIds;
        assert.deepEqual(seen, [
            ...ids.flatMap((id) => [[id, 'control'], [id, 'candidate']]),
            ...ids.flatMap((id) => [[id, 'candidate'], [id, 'control']]),
        ]);
        assert.equal(result.status, 'completed');
        assert.equal(result.decision, 'manual_component_review_required');
        for (const round of [1, 2]) {
            for (const arm of ['control', 'candidate']) {
                const artifact = await loadArtifact(result.directory, round, arm);
                assert.equal(artifact.runStatus, 'completed');
                assert.equal(artifact.cases.length, 6);
                assert.equal(artifact.promptSha256, promptHashes[arm]);
                assert.ok(artifact.cases.every(({ verifierCalls, sdkRetries }) => verifierCalls === 1 && sdkRetries === 0));
                const unsupported = artifact.cases.find(({ caseId }) => caseId === 'scope-control-unsupported');
                assert.equal(unsupported.verifier.reducer, 'completed');
                assert.equal(unsupported.replayVerdict, 'insufficient_evidence');
                assert.equal(unsupported.attempts[0].tokenUsage.totalTokens, 15);
                assert.doesNotMatch(JSON.stringify(artifact), /DO_NOT_STORE|mock-secret|evidenceRefs/);
            }
        }
    }));
});

test('stops on model unavailability and saves only the observed attempt', async () => {
    await withOutput((directory) => withArms(async (arms, metadata) => {
        const preflight = await offlinePreflight(arms);
        let calls = 0;
        const transport = async () => {
            calls++;
            return Response.json({ error: { code: 'model_not_found', message: 'DO_NOT_STORE' } }, { status: 404 });
        };
        const result = await runTargeted(arms, { directory, key: 'mock-secret', metadata, preflight, transport });
        assert.equal(calls, 1);
        assert.equal(result.reason, 'snapshot_unavailable_or_inaccessible');
        assert.deepEqual(await readdir(join(result.directory, 'round-1')), ['control']);
        const artifact = await loadArtifact(result.directory, 1, 'control');
        assert.equal(artifact.runStatus, 'aborted');
        assert.deepEqual(artifact.cases.map(({ caseId, outcome }) => [caseId, outcome]), [['basic-4', 'api_error']]);
        assert.equal(artifact.cases[0].verifier.reducer, 'not_run');
        assert.doesNotMatch(JSON.stringify(artifact), /DO_NOT_STORE|mock-secret/);
    }));
});
