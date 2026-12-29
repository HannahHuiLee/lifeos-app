import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { datasetV2 } from '../dataset-version.mjs';
import december27 from '../results/phase2-targeted-20261227T184541659Z-57f959b2-d432-4821-ab21-c3040285f5df.diagnostics.v1.json' with { type: 'json' };
import { model, promptHashes, roundOrder, sha256, withArms } from './arms.mjs';

const endpoint = 'https://api.openai.com/v1/responses';
const errorKinds = ['api_error', 'invalid_output', 'scope_error'];
const relevantEnv = ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_MODEL', 'OPENAI_LOG', 'OPENAI_CUSTOM_HEADERS', 'OPENAI_ADMIN_KEY'];

function readBody(url, init, arm, caseId) {
    assert.equal(String(url) === endpoint && init.method === 'POST', true);
    const body = JSON.parse(init.body);
    assert.equal(body.model === model && sha256(body.input[0].content) === promptHashes[arm], true);
    assert.deepEqual(body.input.map(({ role }) => role), ['system', 'user']);
    const input = JSON.parse(body.input[1].content);
    assert.equal(input.claim.claimId, caseId);
    assert.deepEqual(Object.keys(input).sort(), ['claim', 'evidence']);
    const encodedPrompt = JSON.stringify(body.input[0].content);
    assert.equal(init.body.split(encodedPrompt).length, 2);
    return init.body.replace(encodedPrompt, '"<system prompt>"');
}

async function configured(key, callback) {
    const original = Object.fromEntries(relevantEnv.map((name) => [name, process.env[name]]));
    const originalFetch = globalThis.fetch;
    try {
        for (const name of relevantEnv) delete process.env[name];
        Object.assign(process.env, { OPENAI_API_KEY: key, OPENAI_MODEL: model, OPENAI_BASE_URL: 'https://api.openai.com/v1' });
        return await callback(originalFetch);
    } finally {
        globalThis.fetch = originalFetch;
        for (const name of relevantEnv) {
            if (original[name] !== undefined) process.env[name] = original[name];
            else delete process.env[name];
        }
    }
}

async function evaluate(variant, fixture, counts, observe = true) {
    let diagnostic;
    const adapted = variant.createPhase2Adapter(undefined, observe ? (_id, entry) => { diagnostic = entry; } : undefined);
    const verify = (...args) => {
        counts.verifierCalls++;
        return adapted(...args);
    };
    let outcome;
    if (fixture.expected) {
        const result = await variant.run(verify, [fixture]);
        outcome = result.review[0].result.outcome;
    } else {
        // Scope controls stay outside the frozen scorer.
        try {
            outcome = (await verify(fixture.input, fixture.id)).verdict;
        } catch (error) {
            if (!errorKinds.includes(error.kind)) throw error;
            outcome = error.kind;
        }
    }
    const row = { caseId: fixture.id, expected: fixture.outcome, expectedScope: fixture.scopeAlignment,
        outcome, verifier: diagnostic };
    if (diagnostic?.reducer === 'completed' && diagnostic.assessment && !diagnostic.componentsTruncated) {
        row.replayVerdict = variant.reduce(diagnostic.assessment.components);
        assert.equal(row.replayVerdict, diagnostic.verdict);
    }
    return row;
}

function mockAssessment(fixture) {
    const core = { role: 'core', finding: fixture.outcome === 'insufficient_evidence' ? 'missing' : 'supported',
        reason: 'Mock primary assertion assessment.' };
    const detail = { role: 'detail', finding: 'missing', reason: 'Mock contextual detail assessment.' };
    const components = fixture.scopeAlignment !== 'aligned' ? [] :
        fixture.outcome === 'partial' ? [core, detail] : [core];
    return { claimId: fixture.id, scopeAlignment: fixture.scopeAlignment, reason: 'Mock scope decision.', components };
}

export async function offlinePreflight(arms) {
    return configured('offline-only-placeholder', async () => {
        const compared = {};
        for (const arm of Object.keys(arms)) {
            const variant = arms[arm];
            compared[arm] = [];
            for (const fixture of variant.cases) {
                const results = [];
                for (const observe of [false, true]) {
                    const counts = { verifierCalls: 0, attempts: 0 };
                    let wire;
                    globalThis.fetch = async (url, init) => {
                        counts.attempts++;
                        wire = readBody(url, init, arm, fixture.id);
                        const historicalHash = december27.offlineEquivalence.requestBodySha256ByCase[fixture.id];
                        if (arm === 'control' && historicalHash) {
                            assert.equal(sha256(init.body) === historicalHash, true, 'December 27 control request changed.');
                        }
                        return Response.json({ model, status: 'completed', output: [
                            { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(mockAssessment(fixture)) }] },
                        ] });
                    };
                    const row = await evaluate(variant, fixture, counts, observe);
                    assert.deepEqual(counts, { verifierCalls: 1, attempts: 1 });
                    assert.equal(row.outcome, fixture.outcome);
                    if (observe) {
                        const aligned = fixture.scopeAlignment === 'aligned';
                        assert.equal(row.verifier?.assessment?.scopeAlignment, fixture.scopeAlignment);
                        assert.equal(row.verifier?.stage, aligned ? 'core_required' : 'scope_alignment');
                        assert.equal(row.verifier?.gate, aligned ? 'passed' : 'stopped');
                        assert.equal(row.verifier?.reducer, aligned ? 'completed' : 'not_run');
                        if (aligned) assert.equal(row.replayVerdict, fixture.outcome);
                    } else assert.equal(row.verifier, undefined);
                    results.push({ row, wire });
                }
                assert.equal(results[0].wire === results[1].wire, true);
                assert.equal(results[0].row.outcome, results[1].row.outcome);
                compared[arm].push(results[1]);
            }
        }
        assert.equal(compared.control.every(({ wire }, index) => wire === compared.candidate[index].wire), true);
        assert.deepEqual(compared.control.map(({ row }) => row), compared.candidate.map(({ row }) => row));
        return { caseIds: arms.control.cases.map(({ id }) => id), mockRequests: compared.control.length * 4,
            onlySystemPromptDiffers: true, matchesDecember27ControlRequests: true, identicalDiagnosticsForIdenticalResponses: true,
            requestWithoutSystemPromptHashes: Object.fromEntries(compared.control.map(({ row, wire }) =>
                [row.caseId, sha256(wire)])) };
    });
}

export function targetedDecision(rounds) {
    const candidate = rounds.flatMap((round) => round.candidate);
    const all = rounds.flatMap((round) => [...round.control, ...round.candidate]);
    const controls = all.filter(({ caseId }) => ['scope-control-conflict', 'scope-control-ambiguous'].includes(caseId));
    if (controls.some((row) => row.outcome !== 'scope_error' ||
        row.verifier?.assessment?.scopeAlignment !== row.expectedScope || row.verifier?.stage !== 'scope_alignment' ||
        row.verifier?.gate !== 'stopped' || row.verifier?.reducer !== 'not_run' ||
        row.verifier?.assessment?.components.length !== 0)) return 'reject_scope_control';
    if (candidate.some((row) => row.expectedScope === 'aligned' && (row.outcome !== row.expected ||
        row.verifier?.assessment?.scopeAlignment !== 'aligned' || row.replayVerdict !== row.expected))) {
        return 'reject_candidate_path';
    }
    const reproduced = rounds.some(({ control }) => control.some((row) =>
        ['basic-4', 'duration-1'].includes(row.caseId) && row.outcome === 'scope_error' &&
        row.verifier?.stage === 'scope_alignment'));
    if (!reproduced) return 'inconclusive_no_control_reproduction';
    return 'manual_component_review_required';
}

function usage(data) {
    const fields = { inputTokens: data?.input_tokens, outputTokens: data?.output_tokens, totalTokens: data?.total_tokens,
        cachedInputTokens: data?.input_tokens_details?.cached_tokens, reasoningOutputTokens: data?.output_tokens_details?.reasoning_tokens };
    return Object.fromEntries(Object.entries(fields).filter(([, value]) => Number.isSafeInteger(value) && value >= 0));
}

async function persist(directory, artifact) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = await mkdtemp(join(directory, '.pending-'));
    try {
        const file = join(temporary, 'artifact.json');
        await writeFile(file, JSON.stringify(artifact, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
        await link(file, join(directory, 'diagnostics.v1.json'));
    } finally {
        await rm(temporary, { recursive: true, force: true });
    }
}

async function executeCase(variant, fixture, arm, fetchResponse, wireHash, artifact) {
    const counts = { verifierCalls: 0, attempts: [] };
    const record = { caseId: fixture.id, expected: fixture.outcome, expectedScope: fixture.scopeAlignment, ...counts };
    artifact.cases.push(record);
    globalThis.fetch = async (url, init) => {
        const wire = readBody(url, init, arm, fixture.id);
        assert.equal(sha256(wire) === wireHash, true);
        const retryIndex = Number(new Headers(init.headers).get('x-stainless-retry-count'));
        assert.equal(retryIndex, counts.attempts.length);
        const attempt = { sdkRetryIndex: retryIndex };
        counts.attempts.push(attempt);
        let response;
        try {
            response = await fetchResponse(url, { ...init, redirect: 'error' });
        } catch (error) {
            attempt.transportError = true;
            throw error;
        }
        attempt.httpStatus = response.status;
        if (response.ok) {
            const data = await response.clone().json().catch(() => undefined);
            if (data?.model === model) attempt.resolvedModel = model;
            attempt.tokenUsage = usage(data?.usage);
        }
        return response;
    };
    try {
        Object.assign(record, await evaluate(variant, fixture, counts));
        assert.equal(counts.verifierCalls, 1);
        const last = counts.attempts.at(-1);
        if (record.outcome === 'api_error') {
            return last?.httpStatus === 404 ? 'snapshot_unavailable_or_inaccessible' : 'api_error';
        }
        if (last?.resolvedModel !== model) return 'snapshot_unverified_or_mismatched';
        if (record.outcome === 'invalid_output') return 'invalid_output';
        if (!record.verifier?.assessment || record.verifier.componentsTruncated ||
            record.verifier.assessment.claimIdTruncated || record.verifier.assessment.reasonTruncated ||
            record.verifier.assessment.components.some(({ reasonTruncated }) => reasonTruncated)) {
            return 'missing_or_truncated_diagnostics';
        }
    } catch {
        return 'harness_failure';
    } finally {
        record.verifierCalls = counts.verifierCalls;
        record.sdkRetries = counts.attempts.filter(({ sdkRetryIndex }) => sdkRetryIndex > 0).length;
    }
}

export async function runTargeted(arms, { directory, key, metadata, preflight, transport }) {
    return configured(key, async (nativeFetch) => {
        const runId = randomUUID();
        const destination = join(directory, runId);
        const rounds = [];
        for (const [index, order] of roundOrder.entries()) {
            const artifacts = Object.fromEntries(order.map((arm) => [arm, {
                schemaVersion: 1, runId, phase: 'targeted', round: index + 1, arm, order,
                dataset: datasetV2, promptSha256: promptHashes[arm], requestedModel: model,
                ...metadata, startedAt: new Date().toISOString(), cases: [],
            }]));
            let reason;
            try {
                for (const [fixtureIndex, { id }] of arms.control.cases.entries()) {
                    for (const arm of order) {
                        const variant = arms[arm];
                        const fixture = variant.cases[fixtureIndex];
                        assert.equal(fixture.id, id);
                        reason = await executeCase(variant, fixture, arm, transport ?? nativeFetch,
                            preflight.requestWithoutSystemPromptHashes[id], artifacts[arm]);
                        if (reason) break;
                    }
                    if (reason) break;
                }
            } finally {
                for (const [arm, artifact] of Object.entries(artifacts)) {
                    if (!artifact.cases.length) continue;
                    artifact.finishedAt = new Date().toISOString();
                    artifact.runStatus = reason ? 'aborted' : 'completed';
                    if (reason) artifact.stopReason = reason;
                    await persist(join(destination, 'round-' + (index + 1), arm), artifact);
                }
            }
            if (reason) return { directory: destination, status: 'stopped', reason };
            rounds.push(Object.fromEntries(order.map((arm) => [arm, artifacts[arm].cases])));
        }
        return { directory: destination, status: 'completed', decision: targetedDecision(rounds) };
    });
}

async function main() {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 3 || args[0] !== '--live-targeted' ||
        !isAbsolute(args[1]) || !isAbsolute(args[2]) || process.env.RUN_REAL_SEMANTIC_VERIFIER_PHASE2 !== 'true')) {
        throw new Error('Live targeted evaluation requires explicit opt-in, an absolute artifact directory and an absolute .env path.');
    }
    await withArms(async (arms, metadata) => {
        const preflight = await offlinePreflight(arms);
        console.log(JSON.stringify({ dataset: datasetV2, promptHashes, model, ...metadata, ...preflight,
            pairedLiveVerifierCalls: arms.control.cases.length * 4 }, null, 2));
        if (!args.length) return;
        const key = parseEnv(await readFile(args[2], 'utf8')).OPENAI_API_KEY?.trim();
        if (!key) throw new Error('An OpenAI API key is required in the provided .env file.');
        const result = await runTargeted(arms, { directory: args[1], key, metadata, preflight });
        console.log(JSON.stringify(result));
        if (result.status === 'stopped') process.exitCode = 1;
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((error) => {
        console.error(process.argv.length === 2 ? error.message : 'Scope boundary experiment stopped. Check the run artifacts.');
        process.exitCode = 1;
    });
}
