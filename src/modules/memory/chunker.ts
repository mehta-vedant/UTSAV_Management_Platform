import crypto from "crypto";
import { ParsedDocument } from "./document-parser";

export interface DocumentChunkInput {
    chunkIndex: number;
    content: string;
    contentHash: string;
    sourceLocation: { page?: number; heading?: string };
}

const TARGET_CHARACTERS = 2_000;
const OVERLAP_CHARACTERS = 360;

export function chunkDocument(document: ParsedDocument): DocumentChunkInput[] {
    const chunks: DocumentChunkInput[] = [];
    for (const section of document.sections) {
        const paragraphs = section.text.split(/\n{2,}/).map((value) => value.trim()).filter(Boolean);
        let buffer = "";
        for (const paragraph of paragraphs) {
            if (buffer && buffer.length + paragraph.length + 2 > TARGET_CHARACTERS) {
                pushChunk(chunks, buffer, section.sourceLocation);
                buffer = tail(buffer, OVERLAP_CHARACTERS);
            }
            if (paragraph.length > TARGET_CHARACTERS) {
                if (buffer) pushChunk(chunks, buffer, section.sourceLocation);
                buffer = "";
                for (const part of splitLongParagraph(paragraph)) pushChunk(chunks, part, section.sourceLocation);
            } else buffer = buffer ? `${buffer}\n\n${paragraph}` : paragraph;
        }
        if (buffer) pushChunk(chunks, buffer, section.sourceLocation);
    }
    return chunks;
}

function splitLongParagraph(paragraph: string) {
    const parts: string[] = [];
    let remaining = paragraph;
    while (remaining.length > TARGET_CHARACTERS) {
        const boundary = Math.max(remaining.lastIndexOf(". ", TARGET_CHARACTERS), remaining.lastIndexOf(" ", TARGET_CHARACTERS));
        const end = boundary > TARGET_CHARACTERS / 2 ? boundary + 1 : TARGET_CHARACTERS;
        parts.push(remaining.slice(0, end).trim());
        remaining = `${tail(remaining.slice(0, end), OVERLAP_CHARACTERS)} ${remaining.slice(end)}`.trim();
    }
    if (remaining) parts.push(remaining);
    return parts;
}

function tail(value: string, length: number) {
    if (value.length <= length) return value;
    const boundary = value.indexOf(" ", value.length - length);
    return value.slice(boundary >= 0 ? boundary + 1 : value.length - length).trim();
}

function pushChunk(chunks: DocumentChunkInput[], content: string, sourceLocation: DocumentChunkInput["sourceLocation"]) {
    const normalized = content.trim();
    if (!normalized) return;
    chunks.push({
        chunkIndex: chunks.length,
        content: normalized,
        contentHash: crypto.createHash("sha256").update(normalized).digest("hex"),
        sourceLocation,
    });
}
