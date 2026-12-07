import { describe, expect, it } from "vitest";
import { reciprocalRankFusion } from "./retrieval";

describe("reciprocal rank fusion", () => {
    it("rewards agreement across lexical and semantic retrieval", () => {
        const result = reciprocalRankFusion([
            [{ item: { id: "semantic-only" }, rank: 1 }, { item: { id: "shared" }, rank: 2 }],
            [{ item: { id: "shared" }, rank: 1 }, { item: { id: "keyword-only" }, rank: 2 }],
        ]);
        expect(result[0].item.id).toBe("shared");
    });
});
