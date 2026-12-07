import crypto from "crypto";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import { DocumentContentType } from "@/lib/document-storage";
import { ValidationAppError } from "@/lib/errors";

export interface ParsedDocument {
    text: string;
    sections: Array<{ text: string; sourceLocation: { page?: number; heading?: string } }>;
    checksum: string;
}

const MAX_EXTRACTED_CHARACTERS = 1_000_000;

export async function parseDocument(input: { bytes: Uint8Array; contentType: DocumentContentType }): Promise<ParsedDocument> {
    const checksum = crypto.createHash("sha256").update(input.bytes).digest("hex");
    if (input.contentType === "application/pdf") return parsePdf(input.bytes, checksum);
    if (input.contentType.includes("wordprocessingml")) return parseDocx(input.bytes, checksum);
    return parsePlainText(input.bytes, checksum);
}

async function parsePdf(bytes: Uint8Array, checksum: string): Promise<ParsedDocument> {
    const parser = new PDFParse({ data: bytes });
    try {
        const result = await parser.getText();
        const sections = result.pages
            .map((page) => ({ text: normalizeText(page.text), sourceLocation: { page: page.num } }))
            .filter((section) => section.text.length > 0);
        return finalize(sections, checksum);
    } catch {
        throw new ValidationAppError("This PDF could not be read as text. Scanned or corrupted PDFs are not supported yet.");
    } finally {
        await parser.destroy().catch(() => undefined);
    }
}

async function parseDocx(bytes: Uint8Array, checksum: string): Promise<ParsedDocument> {
    try {
        const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
        return finalize([{ text: normalizeText(result.value), sourceLocation: {} }], checksum);
    } catch {
        throw new ValidationAppError("This DOCX file could not be read safely.");
    }
}

function parsePlainText(bytes: Uint8Array, checksum: string): ParsedDocument {
    let decoded: string;
    try {
        decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
        throw new ValidationAppError("Text documents must be valid UTF-8.");
    }
    const sections = splitMarkdownSections(normalizeText(decoded));
    return finalize(sections, checksum);
}

function splitMarkdownSections(text: string) {
    const lines = text.split("\n");
    const sections: Array<{ text: string; sourceLocation: { heading?: string } }> = [];
    let heading: string | undefined;
    let current: string[] = [];
    function push() {
        const value = current.join("\n").trim();
        if (value) sections.push({ text: value, sourceLocation: heading ? { heading } : {} });
        current = [];
    }
    for (const line of lines) {
        const match = /^(#{1,6})\s+(.+)$/.exec(line);
        if (match) {
            push();
            heading = match[2].trim();
            current.push(line);
        } else current.push(line);
    }
    push();
    return sections;
}

function normalizeText(value: string) {
    const normalized = value.replace(/\r\n?/g, "\n").replace(/\u0000/g, "").replace(/[ \t]+\n/g, "\n").trim();
    if (normalized.length > MAX_EXTRACTED_CHARACTERS) throw new ValidationAppError("The extracted document text exceeds the safe processing limit.");
    return normalized;
}

function finalize(sections: ParsedDocument["sections"], checksum: string): ParsedDocument {
    const text = sections.map((section) => section.text).join("\n\n").trim();
    if (!text) throw new ValidationAppError("This document does not contain extractable text.");
    return { text, sections, checksum };
}
