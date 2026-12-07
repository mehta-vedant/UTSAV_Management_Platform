import { GoogleGenAI } from "@google/genai";
import { InvariantError } from "@/lib/errors";

export const MEMORY_EMBEDDING_MODEL = process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";
export const MEMORY_EMBEDDING_DIMENSIONS = 768;

if (process.env.GEMINI_EMBEDDING_DIMENSIONS && Number(process.env.GEMINI_EMBEDDING_DIMENSIONS) !== MEMORY_EMBEDDING_DIMENSIONS) {
    throw new Error("UTSAV Memory requires GEMINI_EMBEDDING_DIMENSIONS=768 to match the pgvector migration.");
}

export async function embedDocuments(texts: string[]) {
    return embed(texts, "RETRIEVAL_DOCUMENT");
}

export async function embedQuery(text: string) {
    const embeddings = await embed([text], "RETRIEVAL_QUERY");
    return embeddings[0];
}

async function embed(texts: string[], taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY") {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new InvariantError("Knowledge embeddings are not configured yet.");
    const ai = new GoogleGenAI({ apiKey });
    const batches = splitIntoBatches(texts, 32);
    const output: number[][] = [];
    for (const batch of batches) {
        const response = await ai.models.embedContent({
            model: MEMORY_EMBEDDING_MODEL,
            contents: batch,
            // autoTruncate is Enterprise-only. The ingestion parser/chunker keeps
            // inputs bounded; Developer API validation must reject oversize input.
            config: { taskType, outputDimensionality: MEMORY_EMBEDDING_DIMENSIONS },
        });
        const embeddings = response.embeddings?.map((embedding) => embedding.values || []) || [];
        if (embeddings.length !== batch.length || embeddings.some((value) => value.length !== MEMORY_EMBEDDING_DIMENSIONS)) {
            throw new InvariantError("Knowledge embedding provider returned an unexpected vector shape.");
        }
        output.push(...embeddings);
    }
    return output;
}

function splitIntoBatches<T>(items: T[], size: number) {
    const batches: T[][] = [];
    for (let index = 0; index < items.length; index += size) batches.push(items.slice(index, index + size));
    return batches;
}
