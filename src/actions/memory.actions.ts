"use server";

import { KnowledgeDocumentCategory, KnowledgeDocumentVisibility } from "@prisma/client";
import { z } from "zod";
import { withAction } from "@/lib/action";
import { archiveDocument, confirmDocumentUpload, getDocumentDownloadUrl, retryDocumentIngestion, startDocumentUpload } from "@/modules/memory/document.service";
import { askKnowledgeQuestion } from "@/modules/memory/knowledge-query.service";

const UploadSchema = z.object({
    organizationId: z.string().min(1), documentId: z.string().min(1).optional(), title: z.string().trim().min(2).max(180),
    category: z.nativeEnum(KnowledgeDocumentCategory), visibility: z.nativeEnum(KnowledgeDocumentVisibility),
    fileName: z.string().min(1).max(180), contentType: z.string().min(1).max(120), byteSize: z.number().int().positive(),
});
const VersionSchema = z.object({ organizationId: z.string().min(1), documentId: z.string().min(1), versionId: z.string().min(1) });
const DocumentSchema = z.object({ organizationId: z.string().min(1), documentId: z.string().min(1), versionId: z.string().min(1).optional() });
const QuestionSchema = z.object({ organizationId: z.string().min(1), question: z.string().trim().min(3).max(1_000) });

const memoryPath = { path: "/[orgSlug]/dashboard/memory", type: "page" as const };
export async function startDocumentUploadAction(input: z.infer<typeof UploadSchema>) { return withAction(() => startDocumentUpload(UploadSchema.parse(input)), { paths: [memoryPath] }); }
export async function confirmDocumentUploadAction(input: z.infer<typeof VersionSchema>) { return withAction(() => confirmDocumentUpload(VersionSchema.parse(input)), { paths: [memoryPath] }); }
export async function retryDocumentIngestionAction(input: z.infer<typeof VersionSchema>) { return withAction(() => retryDocumentIngestion(VersionSchema.parse(input)), { paths: [memoryPath] }); }
export async function archiveDocumentAction(input: z.infer<typeof DocumentSchema>) { return withAction(() => archiveDocument(DocumentSchema.parse(input)), { paths: [memoryPath] }); }
export async function getDocumentDownloadUrlAction(input: z.infer<typeof DocumentSchema>) { return withAction(() => getDocumentDownloadUrl(DocumentSchema.parse(input))); }
export async function askKnowledgeQuestionAction(input: z.infer<typeof QuestionSchema>) { return withAction(() => askKnowledgeQuestion(QuestionSchema.parse(input))); }
