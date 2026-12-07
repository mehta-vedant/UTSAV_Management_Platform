-- UTSAV Memory V1. pgvector must be enabled by the PostgreSQL provider; this
-- intentionally fails closed on providers that do not support it.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TYPE "KnowledgeDocumentCategory" AS ENUM (
  'GOVERNANCE', 'FINANCIAL_POLICY', 'MEETING_MINUTES', 'EVENT_HISTORY',
  'SPONSORSHIP', 'HANDOVER', 'VENDOR_INFORMATION', 'GENERAL'
);
CREATE TYPE "KnowledgeDocumentVisibility" AS ENUM ('ALL_MEMBERS', 'LEADERS_ONLY');
CREATE TYPE "KnowledgeDocumentStatus" AS ENUM ('AWAITING_UPLOAD', 'QUEUED', 'PROCESSING', 'READY', 'FAILED', 'ARCHIVED');
CREATE TYPE "DocumentIngestionStatus" AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED');

CREATE TABLE "OrganizationDocument" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "uploadedById" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "category" "KnowledgeDocumentCategory" NOT NULL DEFAULT 'GENERAL',
  "visibility" "KnowledgeDocumentVisibility" NOT NULL DEFAULT 'ALL_MEMBERS',
  "status" "KnowledgeDocumentStatus" NOT NULL DEFAULT 'AWAITING_UPLOAD',
  "isArchived" BOOLEAN NOT NULL DEFAULT false,
  "archivedAt" TIMESTAMP(3),
  "archivedById" TEXT,
  "currentVersionId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrganizationDocument_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrganizationDocument_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "OrganizationDocument_uploadedById_organizationId_fkey" FOREIGN KEY ("uploadedById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "OrganizationDocument_id_organizationId_key" ON "OrganizationDocument"("id", "organizationId");

CREATE TABLE "DocumentVersion" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "uploadedById" TEXT NOT NULL,
  "versionNumber" INTEGER NOT NULL,
  "originalFileName" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "objectKey" TEXT NOT NULL,
  "checksum" TEXT,
  "normalizedText" TEXT,
  "status" "KnowledgeDocumentStatus" NOT NULL DEFAULT 'AWAITING_UPLOAD',
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "failureReason" TEXT,
  "uploadedAt" TIMESTAMP(3),
  "processedAt" TIMESTAMP(3),
  "embeddingModel" TEXT,
  "embeddingDimensions" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DocumentVersion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DocumentVersion_documentId_organizationId_fkey" FOREIGN KEY ("documentId", "organizationId") REFERENCES "OrganizationDocument"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DocumentVersion_uploadedById_organizationId_fkey" FOREIGN KEY ("uploadedById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DocumentVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "DocumentVersion_id_organizationId_key" ON "DocumentVersion"("id", "organizationId");

CREATE TABLE "DocumentChunk" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "versionId" TEXT NOT NULL,
  "chunkIndex" INTEGER NOT NULL,
  "content" TEXT NOT NULL,
  "sourceLocation" JSONB,
  "contentHash" TEXT NOT NULL,
  "embedding" vector(768),
  "searchVector" tsvector GENERATED ALWAYS AS (to_tsvector('simple', "content")) STORED,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DocumentChunk_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DocumentChunk_versionId_organizationId_fkey" FOREIGN KEY ("versionId", "organizationId") REFERENCES "DocumentVersion"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DocumentChunk_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "DocumentIngestionJob" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "versionId" TEXT NOT NULL,
  "status" "DocumentIngestionStatus" NOT NULL DEFAULT 'QUEUED',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "claimedAt" TIMESTAMP(3),
  "claimToken" TEXT,
  "completedAt" TIMESTAMP(3),
  "failureReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DocumentIngestionJob_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DocumentIngestionJob_versionId_organizationId_fkey" FOREIGN KEY ("versionId", "organizationId") REFERENCES "DocumentVersion"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DocumentIngestionJob_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "OrganizationDocument_organizationId_isArchived_status_idx" ON "OrganizationDocument"("organizationId", "isArchived", "status");
CREATE INDEX "OrganizationDocument_organizationId_category_idx" ON "OrganizationDocument"("organizationId", "category");
CREATE UNIQUE INDEX "DocumentVersion_documentId_versionNumber_key" ON "DocumentVersion"("documentId", "versionNumber");
CREATE UNIQUE INDEX "DocumentVersion_objectKey_key" ON "DocumentVersion"("objectKey");
CREATE INDEX "DocumentVersion_organizationId_documentId_isActive_idx" ON "DocumentVersion"("organizationId", "documentId", "isActive");
CREATE UNIQUE INDEX "DocumentChunk_versionId_chunkIndex_key" ON "DocumentChunk"("versionId", "chunkIndex");
CREATE UNIQUE INDEX "DocumentChunk_id_organizationId_key" ON "DocumentChunk"("id", "organizationId");
CREATE INDEX "DocumentChunk_organizationId_versionId_idx" ON "DocumentChunk"("organizationId", "versionId");
CREATE INDEX "DocumentChunk_searchVector_idx" ON "DocumentChunk" USING GIN ("searchVector");
CREATE INDEX "DocumentIngestionJob_status_availableAt_idx" ON "DocumentIngestionJob"("status", "availableAt");
CREATE INDEX "DocumentIngestionJob_organizationId_versionId_idx" ON "DocumentIngestionJob"("organizationId", "versionId");
CREATE UNIQUE INDEX "DocumentIngestionJob_one_active_version_key" ON "DocumentIngestionJob"("versionId") WHERE "status" IN ('QUEUED', 'PROCESSING');
