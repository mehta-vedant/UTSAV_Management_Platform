export interface RankedResult<T> { item: T; rank: number; }

export function reciprocalRankFusion<T extends { id: string }>(lists: Array<RankedResult<T>[]>, constant = 60) {
    const scores = new Map<string, { item: T; score: number }>();
    for (const list of lists) {
        for (const result of list) {
            const current = scores.get(result.item.id) || { item: result.item, score: 0 };
            current.score += 1 / (constant + result.rank);
            scores.set(result.item.id, current);
        }
    }
    return Array.from(scores.values()).sort((left, right) => right.score - left.score);
}
