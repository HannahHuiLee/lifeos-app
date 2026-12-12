import { createHash } from 'node:crypto';
import { datasetV2 } from './dataset-version.mjs';

export function hashPhase2Cases(cases: unknown): string {
    const canonical = JSON.stringify(cases, (_key, value: unknown) => {
        if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
            const record = value as Record<string, unknown>;
            return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
        }
        return value;
    });
    return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function assertFrozenPhase2Cases(cases: unknown): void {
    if (hashPhase2Cases(cases) !== datasetV2.sha256) {
        throw new Error(`Evaluation Dataset ${datasetV2.version} content hash mismatch.`);
    }
}
