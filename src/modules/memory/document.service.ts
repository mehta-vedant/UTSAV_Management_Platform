import { randomUUID } from "crypto";
import { KnowledgeDocumentStatus, KnowledgeDocumentVisibility, OrganizationRole, Prisma } from "@prisma/client";
import { createDocumentDownloadUrl, createDocumentUploadPost, deleteDocumentObject, DOCUMENT_MAX_BYTES, hasExpectedDocumentSignature, inspectDocumentObject, isDocumentContentType, isDocumentStorageConfigured, type DocumentContentType } from "@/lib/document-storage";
import { AuthorizationError, ConflictAppError, NotFoundAppError, ValidationAppError } from "@/lib/errors";
import { getTenantPrisma, requirePermission } from "@/lib/access-control";
import { prisma } from "@/lib/prisma";
import { withSerializableRetry } from "@/lib/transaction";

const leaderRoles = new Set<OrganizationRole>([OrganizationRole.ADMIN, OrganizationRole.TREASURER]);

export function isDocumentVisibleToRole(visibility: KnowledgeDocumentVisibility, role: OrganizationRole) {
    return visibility === KnowledgeDocumentVisibility.ALL_MEMBERS || leaderRoles.has(role);
}

async function requireReadableDocument(organizationId: string, documentId: string) {
    const access = await requirePermission(organizationId, "knowledge:read");
    const document = await getTenantPrisma(organizationId).organizationDocument.findFirst({
        where: { id: documentId, isArchived: false },
        include: { versions: { where: { isActive: true, status: KnowledgeDocumentStatus.READY }, take: 1 } },
    });
    if (!document) throw new NotFoundAppError("This document is not available.");
    if (!isDocumentVisibleToRole(document.visibility, access.member.role)) throw new AuthorizationError("You do not have access to this document.");
    return { access, document };
}

function objectKey(organizationId: string, documentId: string, versionId: string, fileName: string) {
    const extension = fileName.toLowerCase().match(/\.(pdf|docx|txt|md|markdown)$/)?.[0] || ".bin";
    return `organizations/${organizationId}/memory/${documentId}/${versionId}${extension}`;
}

export async function startDocumentUpload(input: {
    organizationId: string;
    title: string;
    category: Prisma.OrganizationDocumentCreateInput["category"];
    visibility: KnowledgeDocumentVisibility;
    fileName: string;
    contentType: string;
    byteSize: number;
    documentId?: string;
}) {
    const access = await requirePermission(input.organizationId, "knowledge:manage");
    if (!isDocumentStorageConfigured()) throw new ValidationAppError("Document storage is not configured yet.");
    if (!isDocumentContentType(input.contentType)) throw new ValidationAppError("Only PDF, DOCX, TXT, and Markdown documents are supported.");
    if (input.byteSize < 1 || input.byteSize > DOCUMENT_MAX_BYTES) throw new ValidationAppError("Document size is outside the allowed limit.");
    const versionId = randomUUID();
    const documentId = input.documentId || randomUUID();
    const key = objectKey(input.organizationId, documentId, versionId, input.fileName);
    const version = await withSerializableRetry(async (tx) => {
        let versionNumber = 1;
        if (input.documentId) {
            const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "OrganizationDocument" WHERE "id" = ${documentId} AND "organizationId" = ${input.organizationId} AND "isArchived" = false FOR UPDATE`;
            if (!locked.length) throw new NotFoundAppError("The document is not available for replacement.");
            const latest = await tx.documentVersion.aggregate({ where: { documentId, organizationId: input.organizationId }, _max: { versionNumber: true } });
            versionNumber = (latest._max.versionNumber || 0) + 1;
        } else {
            await tx.organizationDocument.create({
                data: { id: documentId, organizationId: input.organizationId, uploadedById: access.member.id, title: input.title.trim(), category: input.category, visibility: input.visibility },
            });
        }
        return tx.documentVersion.create({
            data: {
                id: versionId, organizationId: input.organizationId, documentId, uploadedById: access.member.id,
                versionNumber, originalFileName: input.fileName, contentType: input.contentType,
                byteSize: input.byteSize, objectKey: key,
            },
        });
    });
    try {
        const upload = await createDocumentUploadPost({ objectKey: key, contentType: input.contentType as DocumentContentType });
        return { documentId, versionId: version.id, upload };
    } catch (error) {
        await prisma.documentVersion.update({ where: { id: version.id }, data: { status: KnowledgeDocumentStatus.FAILED, failureReason: "Could not issue the upload authorization." } });
        throw error;
    }
}

export async function confirmDocumentUpload(input: { organizationId: string; documentId: string; versionId: string }) {
    await requirePermission(input.organizationId, "knowledge:manage");
    const tenantPrisma = getTenantPrisma(input.organizationId);
    const version = await tenantPrisma.documentVersion.findFirst({ where: { id: input.versionId, documentId: input.documentId } });
    if (!version) throw new NotFoundAppError("The document version was not found.");
    if (version.status !== KnowledgeDocumentStatus.AWAITING_UPLOAD) throw new ConflictAppError("This document version was already submitted for processing.");
    const contentType = version.contentType as DocumentContentType;
    const metadata = await inspectDocumentObject(version.objectKey);
    if (metadata.byteSize !== version.byteSize || metadata.byteSize < 1 || metadata.byteSize > DOCUMENT_MAX_BYTES || metadata.contentType.split(";")[0] !== contentType) {
        throw new ValidationAppError("The uploaded object does not match its authorized file metadata.");
    }
    // The bounded S3 read is intentionally before queuing: it rejects renamed executables and binary text files.
    const { readDocumentBytes } = await import("@/lib/document-storage");
    const bytes = await readDocumentBytes(version.objectKey);
    if (!hasExpectedDocumentSignature(contentType, bytes)) throw new ValidationAppError("The uploaded file does not match its supported document format.");
    const queued = await prisma.$transaction(async (tx) => {
        const updated = await tx.documentVersion.updateMany({
            where: { id: version.id, organizationId: input.organizationId, status: KnowledgeDocumentStatus.AWAITING_UPLOAD },
            data: { status: KnowledgeDocumentStatus.QUEUED, uploadedAt: new Date() },
        });
        if (updated.count !== 1) throw new ConflictAppError("This document version was changed by another request.");
        return tx.documentIngestionJob.create({ data: { organizationId: input.organizationId, versionId: version.id } });
    });
    return { jobId: queued.id, status: KnowledgeDocumentStatus.QUEUED };
}

export async function retryDocumentIngestion(input: { organizationId: string; documentId: string; versionId: string }) {
    await requirePermission(input.organizationId, "knowledge:manage");
    return prisma.$transaction(async (tx) => {
        const updated = await tx.documentVersion.updateMany({ where: { id: input.versionId, documentId: input.documentId, organizationId: input.organizationId, status: KnowledgeDocumentStatus.FAILED }, data: { status: KnowledgeDocumentStatus.QUEUED, failureReason: null } });
        if (updated.count !== 1) throw new ConflictAppError("Only failed document versions can be retried once.");
        return tx.documentIngestionJob.create({ data: { organizationId: input.organizationId, versionId: input.versionId } });
    });
}

export async function archiveDocument(input: { organizationId: string; documentId: string }) {
    const access = await requirePermission(input.organizationId, "knowledge:manage");
    const result = await prisma.$transaction(async (tx) => {
        const document = await tx.organizationDocument.updateMany({
            where: { id: input.documentId, organizationId: input.organizationId, isArchived: false },
            data: { isArchived: true, status: KnowledgeDocumentStatus.ARCHIVED, archivedAt: new Date(), archivedById: access.member.id },
        });
        if (!document.count) throw new NotFoundAppError("This document is not available.");
        await tx.documentVersion.updateMany({ where: { documentId: input.documentId, organizationId: input.organizationId }, data: { isActive: false } });
        return tx.documentVersion.findMany({ where: { documentId: input.documentId, organizationId: input.organizationId }, select: { objectKey: true } });
    });
    // Database hides the document before best-effort S3 cleanup; a lifecycle policy should clean residual objects.
    await Promise.allSettled(result.map((version) => deleteDocumentObject(version.objectKey)));
}

export async function getDocumentDownloadUrl(input: { organizationId: string; documentId: string; versionId?: string }) {
    const { document } = await requireReadableDocument(input.organizationId, input.documentId);
    const version = input.versionId
        ? await getTenantPrisma(input.organizationId).documentVersion.findFirst({ where: { id: input.versionId, documentId: input.documentId, status: KnowledgeDocumentStatus.READY } })
        : document.versions[0];
    if (!version) throw new NotFoundAppError("No ready document version is available.");
    return createDocumentDownloadUrl(version.objectKey);
}

export async function listDocuments(organizationId: string, filters: { category?: string; query?: string } = {}) {
    const access = await requirePermission(organizationId, "knowledge:read");
    const visibility = leaderRoles.has(access.member.role) ? undefined : KnowledgeDocumentVisibility.ALL_MEMBERS;
    return getTenantPrisma(organizationId).organizationDocument.findMany({
        where: {
            isArchived: false,
            ...(visibility ? { visibility } : {}),
            ...(filters.category ? { category: filters.category as Prisma.OrganizationDocumentWhereInput["category"] } : {}),
            ...(filters.query ? { title: { contains: filters.query, mode: "insensitive" } } : {}),
        },
        include: { versions: { where: { isActive: true }, select: { id: true, versionNumber: true, originalFileName: true, processedAt: true, failureReason: true } } },
        orderBy: { updatedAt: "desc" },
    });
}
