import { describe, expect, it } from "vitest";
import { chunkDocument } from "./chunker";

describe("UTSAV Memory chunking", () => {
    it("preserves source metadata and keeps short Unicode sections intact", () => {
        const chunks = chunkDocument({ checksum: "x", text: "नमस्ते\n\nજય શ્રી કૃષ્ણ", sections: [{ text: "नमस्ते\n\nજય શ્રી કૃષ્ણ", sourceLocation: { heading: "Welcome" } }] });
        expect(chunks).toHaveLength(1);
        expect(chunks[0]).toMatchObject({ content: "नमस्ते\n\nજય શ્રી કૃષ્ણ", sourceLocation: { heading: "Welcome" } });
    });

    it("splits long paragraphs while retaining a bounded overlap", () => {
        const text = Array.from({ length: 1_500 }, () => "knowledge").join(" ");
        const chunks = chunkDocument({ checksum: "x", text, sections: [{ text, sourceLocation: { page: 2 } }] });
        expect(chunks.length).toBeGreaterThan(1);
        expect(chunks.every((chunk) => chunk.sourceLocation.page === 2)).toBe(true);
        expect(chunks[1].content).toContain("knowledge");
    });
});
