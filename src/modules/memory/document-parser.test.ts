import { describe, expect, it } from "vitest";
import { parseDocument } from "./document-parser";

describe("UTSAV Memory parsing", () => {
    it("preserves Markdown headings as source locations", async () => {
        const parsed = await parseDocument({ bytes: new TextEncoder().encode("# Governance\n\nKeep minutes.\n\n## Handover\n\nShare access safely."), contentType: "text/markdown" });
        expect(parsed.sections).toEqual(expect.arrayContaining([
            expect.objectContaining({ sourceLocation: { heading: "Governance" } }),
            expect.objectContaining({ sourceLocation: { heading: "Handover" } }),
        ]));
    });

    it("rejects empty documents without inventing text", async () => {
        await expect(parseDocument({ bytes: new TextEncoder().encode(" \n "), contentType: "text/plain" })).rejects.toThrow("does not contain extractable text");
    });
});
