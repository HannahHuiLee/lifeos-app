import { describe, it, expect } from 'vitest';
import { runPhase2WithDiagnostics } from './diagnostics';
import { datasetV2 } from './dataset-version.mjs';

const describeLive = process.env.RUN_REAL_SEMANTIC_VERIFIER_PHASE2 === 'true' ? describe : describe.skip;

describeLive('Phase 2 live semantic evaluation', () => {
    it('reports all 24 cases against Evaluation Dataset V2.0', async () => {
        if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY before opting in.');
        const report = await runPhase2WithDiagnostics(process.env.PHASE2_DIAGNOSTICS_DIR);
        console.info(JSON.stringify({ dataset: datasetV2, model: process.env.OPENAI_MODEL || 'gpt-4.1-mini', ...report }, null, 2));
        expect(report.n).toBe(24);
        expect(report.returned, 'No case returned a semantic verdict.').toBeGreaterThan(0);
    }, 20 * 60_000);
});
