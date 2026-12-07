import { DocumentIngestionStatus, KnowledgeDocumentStatus, Prisma } from "@prisma/client";
import { randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import { readDocumentBytes, type DocumentContentType } from "@/lib/document-storage";
import { chunkDocument } from "./chunker";
import { parseDocument } from "./document-parser";
import { embedDocuments, MEMORY_EMBEDDING_DIMENSIONS, MEMORY_EMBEDDING_MODEL } from "./embedding.service";

const MAX_ATTEMPTS = 3;

class ClaimLostError extends Error {}

function retryAt(attempts: number) {
    return new Date(Date.now() + Math.min(60, 2 ** Math.min(attempts, 6)) * 60_000);
}

function vectorLiteral(vector: number[]) {
    return `[${vector.join(",")}]`;
}

export async function processMemoryIngestionBatch(limit = 10) {
    const now = new Date();
    const staleClaim = new Date(now.getTime() - 15 * 60_000);
    const candidates = await prisma.documentIngestionJob.findMany({
        where: {
            OR: [
                { status: { in: [DocumentIngestionStatus.QUEUED, DocumentIngestionStatus.FAILED] }, attempts: { lt: MAX_ATTEMPTS }, availableAt: { lte: now } },
                { status: DocumentIngestionStatus.PROCESSING, claimedAt: { lt: staleClaim }, attempts: { lt: MAX_ATTEMPTS } },
            ],
        }, orderBy: { createdAt: "asc" }, take: limit, select: { id: true },
    });
    let completed = 0;
    let failed = 0;
    for (const candidate of candidates) {
        const claimToken = randomUUID();
        const claimed = await prisma.documentIngestionJob.updateMany({
            where: {
                id: candidate.id, attempts: { lt: MAX_ATTEMPTS }, OR: [
                    { status: { in: [DocumentIngestionStatus.QUEUED, DocumentIngestionStatus.FAILED] }, availableAt: { lte: now } },
                    { status: DocumentIngestionStatus.PROCESSING, claimedAt: { lt: staleClaim } },
                ],
            },
            data: { status: DocumentIngestionStatus.PROCESSING, claimToken, claimedAt: now, attempts: { increment: 1 }, failureReason: null },
        });
        if (claimed.count !== 1) continue;
        try {
            await processJob(candidate.id, claimToken);
            completed += 1;
        } catch (error) {
            const markedFailed = await failJob(candidate.id, claimToken, error);
            if (markedFailed) failed += 1;
        }
    }
    return { claimed: candidates.length, completed, failed };
}

async function processJob(jobId: string, claimToken: string) {
    const job = await prisma.documentIngestionJob.findFirstOrThrow({
        where: { id: jobId, status: DocumentIngestionStatus.PROCESSING, claimToken }, include: { version: { include: { document: true } } },
    });
    const { version } = job;
    if (version.document.isArchived) throw new Error("Archived documents cannot be ingested.");
    await prisma.documentVersion.update({ where: { id: version.id }, data: { status: KnowledgeDocumentStatus.PROCESSING } });
    const bytes = await readDocumentBytes(version.objectKey);
    const parsed = await parseDocument({ bytes, contentType: version.contentType as DocumentContentType });
    const chunks = chunkDocument(parsed);
    if (!chunks.length || chunks.length > 600) throw new Error("The document produces an unsafe number of retrieval chunks.");
    const embeddings = await embedDocuments(chunks.map((chunk) => chunk.content));
    await prisma.$transaction(async (tx) => {
        const owned = await tx.documentIngestionJob.updateMany({
            where: { id: job.id, status: DocumentIngestionStatus.PROCESSING, claimToken },
            data: { status: DocumentIngestionStatus.COMPLETED, completedAt: new Date(), claimedAt: null, claimToken: null, failureReason: null },
        });
        if (owned.count !== 1) throw new ClaimLostError("The ingestion job was claimed by a newer worker.");
        await tx.documentChunk.deleteMany({ where: { versionId: version.id, organizationId: job.organizationId } });
        for (let index = 0; index < chunks.length; index += 1) {
            const chunk = chunks[index];
            const created = await tx.documentChunk.create({
                data: { organizationId: job.organizationId, versionId: version.id, chunkIndex: chunk.chunkIndex, content: chunk.content, contentHash: chunk.contentHash, sourceLocation: chunk.sourceLocation },
            });
            await tx.$executeRaw`UPDATE "DocumentChunk" SET "embedding" = ${vectorLiteral(embeddings[index])}::vector WHERE "id" = ${created.id} AND "organizationId" = ${job.organizationId}`;
        }
        const document = await tx.organizationDocument.findFirst({ where: { id: version.documentId, organizationId: job.organizationId, isArchived: false }, select: { id: true } });
        if (!document) throw new Error("The document was archived while it was processing.");
        const newerVersion = await tx.documentVersion.findFirst({ where: { documentId: version.documentId, organizationId: job.organizationId, versionNumber: { gt: version.versionNumber } }, select: { id: true } });
        if (!newerVersion) await tx.documentVersion.updateMany({ where: { documentId: version.documentId, organizationId: job.organizationId, isActive: true }, data: { isActive: false } });
        await tx.documentVersion.update({ where: { id: version.id }, data: { status: KnowledgeDocumentStatus.READY, isActive: !newerVersion, normalizedText: parsed.text, checksum: parsed.checksum, processedAt: new Date(), embeddingModel: MEMORY_EMBEDDING_MODEL, embeddingDimensions: MEMORY_EMBEDDING_DIMENSIONS, failureReason: null } });
        if (!newerVersion) await tx.organizationDocument.update({ where: { id: version.documentId }, data: { currentVersionId: version.id, status: KnowledgeDocumentStatus.READY } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function failJob(jobId: string, claimToken: string, error: unknown) {
    const job = await prisma.documentIngestionJob.findFirst({ where: { id: jobId, status: DocumentIngestionStatus.PROCESSING, claimToken }, include: { version: { select: { documentId: true } } } });
    if (!job) return false;
    const message = error instanceof Error ? error.message.slice(0, 1_000) : "Document processing failed.";
    const retryable = job.attempts < MAX_ATTEMPTS;
    await prisma.$transaction(async (tx) => {
        const owned = await tx.documentIngestionJob.updateMany({
            where: { id: jobId, status: DocumentIngestionStatus.PROCESSING, claimToken },
            data: { status: DocumentIngestionStatus.FAILED, claimedAt: null, claimToken: null, availableAt: retryable ? retryAt(job.attempts) : new Date(), failureReason: message },
        });
        if (owned.count !== 1) return;
        await tx.documentVersion.update({ where: { id: job.versionId }, data: { status: KnowledgeDocumentStatus.FAILED, failureReason: message, isActive: false } });
        const activeVersion = await tx.documentVersion.findFirst({ where: { documentId: job.version.documentId, organizationId: job.organizationId, isActive: true, status: KnowledgeDocumentStatus.READY }, select: { id: true } });
        if (!activeVersion) await tx.organizationDocument.updateMany({ where: { id: job.version.documentId, organizationId: job.organizationId, isArchived: false }, data: { status: KnowledgeDocumentStatus.FAILED } });
    });
    return true;
}
