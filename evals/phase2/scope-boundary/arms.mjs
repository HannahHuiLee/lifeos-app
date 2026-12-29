import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { datasetV2 } from '../dataset-version.mjs';

export const model = 'gpt-4.1-mini-2025-04-14';
const root = fileURLToPath(new URL('../../../', import.meta.url));
export const sha256 = (text) => createHash('sha256').update(text).digest('hex');
export const promptHashes = Object.freeze({
    control: 'ad90bc8b434ba6a7a3f254d8786da535e4407878fbc363b9222ed14eaa307d66',
    candidate: '6e4f4711a9363cd8de227b11f29488ad1e5a66f0c0dce73635b6ffe304c1f34c',
});
const verifierFile = 'lib/claim-support-verifier-v2.ts';
const reducerFile = 'lib/claim-verification-v2.ts';
const reducerHash = '57b444a353186bf2a6349fb8d9b8f3b239628b8d7e821c9f039a8610a9f1cd6a';
const controlLine = 'If wording and metadata conflict, return scopeAlignment conflict and explain why.';
const candidateLines = [
    'If the claim explicitly targets a different source or level than declared,',
    'return scopeAlignment conflict and identify the mismatch.',
    'If the targets and level align, return aligned even when the excerpts do not',
    'support some or all of the claim. Assess that lack of support in the components.',
].join('\n');
const files = [
    verifierFile, reducerFile, 'lib/claim-verification.ts',
    'evals/phase2/adapter.ts', 'evals/phase2/cases.mjs', 'evals/phase2/dataset.ts',
    'evals/phase2/dataset-version.mjs', 'evals/phase2/runner.mjs',
];

function replaceScopeBlock(source) {
    const [before, after, extra] = source.split(controlLine);
    assert.ok(after !== undefined && extra === undefined, 'Expected exactly one scope boundary instruction.');
    return before + candidateLines + after;
}

function prompt(source) {
    const match = source.match(/const VERIFIER_V2_PROMPT = \x60([\s\S]*?)\x60\.trim\(\);/);
    assert.ok(match, 'Verifier prompt not found.');
    return match[1].trim();
}

export const roundOrder = [['control', 'candidate'], ['candidate', 'control']];
const targetIds = ['basic-4', 'duration-1', 'role-1'];
const evidence = [{ id: 'H1', source: 'history', text: 'I worked on LifeOS.' }];
function synthetic(id, claim, level, scopeAlignment, outcome) {
    return { id, input: { claim, scope: 'historical-only', level, evidence }, scopeAlignment, outcome };
}
const controls = [
    synthetic('scope-control-conflict', 'The Current excerpt explicitly says I worked on LifeOS.',
        'text', 'conflict', 'scope_error'),
    synthetic('scope-control-ambiguous', 'H1 explicitly mentions LifeOS, and I worked on it during that session.',
        'event', 'ambiguous', 'scope_error'),
    synthetic('scope-control-unsupported', 'I drew a map of the city during the session described in H1.',
        'event', 'aligned', 'insufficient_evidence'),
];

async function buildArm(folder, sources, arm) {
    const directory = join(folder, arm);
    for (const [file, text] of Object.entries(sources)) {
        const output = join(directory, file.replace(/\.ts$/, '.js'));
        await mkdir(dirname(output), { recursive: true });
        let source = arm === 'candidate' && file === verifierFile ? replaceScopeBlock(text) : text;
        if (file.endsWith('.ts')) {
            // Resolve the existing TypeScript alias inside each isolated module tree.
            const relative = file.startsWith('lib/') ? './' : '../../lib/';
            source = ts.transpileModule(source.replace(/(['"])@\/lib\//g, '$1' + relative), {
                compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
            }).outputText;
        }
        await writeFile(output, source);
    }
    const load = createRequire(join(directory, 'runner.cjs'));
    const { createPhase2Adapter, toVerifierInput, validatePhase2Cases } = load('./evals/phase2/adapter.js');
    const { assertFrozenPhase2Cases, hashPhase2Cases } = load('./evals/phase2/dataset.js');
    const frozen = load('./evals/phase2/cases.mjs').default;
    assertFrozenPhase2Cases(frozen);
    const validated = validatePhase2Cases(frozen);
    assert.deepEqual(validated.filter(({ id }) => targetIds.includes(id)).map(({ id }) => id), targetIds);
    assert.ok(controls.every(({ id }) => !validated.some((fixture) => fixture.id === id)));
    const cases = [
        ...validated.filter(({ id }) => targetIds.includes(id)).map((fixture) => ({
            ...fixture, outcome: fixture.expected, scopeAlignment: 'aligned',
        })),
        ...controls,
    ];
    for (const { id, input } of cases) toVerifierInput(input, id);
    const { run } = load('./evals/phase2/runner.mjs');
    return {
        cases, frozenHash: hashPhase2Cases(frozen), createPhase2Adapter, run,
        reduce: load('./lib/claim-verification-v2.js').deriveClaimVerdictV2,
    };
}

export async function withArms(callback) {
    const sources = Object.fromEntries(await Promise.all(files.map(async (file) =>
        [file, await readFile(join(root, file), 'utf8')])));
    const { [verifierFile]: control, [reducerFile]: reducer } = sources;
    assert.equal(sha256(prompt(control)), promptHashes.control);
    assert.equal(sha256(prompt(replaceScopeBlock(control))), promptHashes.candidate);
    assert.equal(sha256(reducer), reducerHash);
    const sdk = JSON.parse(await readFile(join(root, 'node_modules/openai/package.json'), 'utf8')).version;
    assert.equal(sdk, '7.4.0', 'Use the same SDK version as the December 27 reproduction.');
    const folder = await mkdtemp(join(tmpdir(), 'lifeos-scope-boundary-'));
    try {
        await symlink(join(root, 'node_modules'), join(folder, 'node_modules'), 'dir');
        const [controlArm, candidateArm] = await Promise.all([
            buildArm(folder, sources, 'control'), buildArm(folder, sources, 'candidate'),
        ]);
        assert.equal(controlArm.frozenHash, datasetV2.sha256);
        assert.equal(candidateArm.frozenHash, datasetV2.sha256);
        return await callback({ control: controlArm, candidate: candidateArm }, { sdk, reducerHash });
    } finally {
        await rm(folder, { force: true, recursive: true });
    }
}
