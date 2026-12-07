export interface EvaluationCase { id: string; query: string; expectedDocumentIds: string[]; allowedOrganizationId: string; }
export interface RetrievalMeasurement { id: string; retrievedDocumentIds: string[]; }

export function measureRetrieval(cases: EvaluationCase[], results: RetrievalMeasurement[], k = 5) {
    const byId = new Map(results.map((result) => [result.id, result]));
    let hit = 0; let precision = 0; let recall = 0; let reciprocalRank = 0;
    for (const testCase of cases) {
        const actual = byId.get(testCase.id)?.retrievedDocumentIds.slice(0, k) || [];
        const expected = new Set(testCase.expectedDocumentIds);
        const matches = actual.filter((id) => expected.has(id));
        if (matches.length) hit += 1;
        precision += actual.length ? matches.length / actual.length : 0;
        recall += expected.size ? matches.length / expected.size : 0;
        const first = actual.findIndex((id) => expected.has(id));
        reciprocalRank += first === -1 ? 0 : 1 / (first + 1);
    }
    const count = Math.max(cases.length, 1);
    return { hitAtK: hit / count, precisionAtK: precision / count, recallAtK: recall / count, meanReciprocalRank: reciprocalRank / count };
}
