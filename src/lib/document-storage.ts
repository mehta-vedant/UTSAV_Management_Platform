import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { InvariantError } from "@/lib/errors";

export const DOCUMENT_ALLOWED_CONTENT_TYPES = [
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text/plain",
    "text/markdown",
] as const;

export type DocumentContentType = typeof DOCUMENT_ALLOWED_CONTENT_TYPES[number];
export const DOCUMENT_MAX_BYTES = 15 * 1024 * 1024;

function getDocumentBucket() {
    const bucket = process.env.S3_DOCUMENTS_BUCKET || process.env.S3_RECEIPTS_BUCKET;
    if (!bucket) throw new InvariantError("Document storage is not configured yet. Please try again later.");
    return bucket;
}

function getS3Client() {
    if (!process.env.AWS_REGION) throw new InvariantError("Document storage is not configured yet. Please try again later.");
    return new S3Client({ region: process.env.AWS_REGION });
}

export function isDocumentStorageConfigured() {
    return Boolean((process.env.S3_DOCUMENTS_BUCKET || process.env.S3_RECEIPTS_BUCKET) && process.env.AWS_REGION);
}

export function isDocumentContentType(value: string): value is DocumentContentType {
    return DOCUMENT_ALLOWED_CONTENT_TYPES.includes(value as DocumentContentType);
}

export async function createDocumentUploadPost(input: { objectKey: string; contentType: DocumentContentType }) {
    return createPresignedPost(getS3Client(), {
        Bucket: getDocumentBucket(),
        Key: input.objectKey,
        Expires: 300,
        Fields: { "Content-Type": input.contentType, "x-amz-server-side-encryption": "AES256" },
        Conditions: [
            ["content-length-range", 1, DOCUMENT_MAX_BYTES],
            { key: input.objectKey },
            { "Content-Type": input.contentType },
            { "x-amz-server-side-encryption": "AES256" },
        ],
    });
}

export async function inspectDocumentObject(objectKey: string) {
    const response = await getS3Client().send(new HeadObjectCommand({ Bucket: getDocumentBucket(), Key: objectKey }));
    return { byteSize: response.ContentLength || 0, contentType: response.ContentType || "" };
}

export async function readDocumentBytes(objectKey: string) {
    const response = await getS3Client().send(new GetObjectCommand({ Bucket: getDocumentBucket(), Key: objectKey }));
    if (!response.Body) throw new InvariantError("The uploaded document could not be read.");
    return response.Body.transformToByteArray();
}

export async function createDocumentDownloadUrl(objectKey: string) {
    return getSignedUrl(getS3Client(), new GetObjectCommand({ Bucket: getDocumentBucket(), Key: objectKey }), { expiresIn: 120 });
}

export async function deleteDocumentObject(objectKey: string) {
    await getS3Client().send(new DeleteObjectCommand({ Bucket: getDocumentBucket(), Key: objectKey }));
}

export function hasExpectedDocumentSignature(contentType: DocumentContentType, bytes: Uint8Array) {
    const startsWith = (...values: number[]) => values.every((value, index) => bytes[index] === value);
    if (contentType === "application/pdf") return startsWith(0x25, 0x50, 0x44, 0x46, 0x2d);
    if (contentType.includes("wordprocessingml")) return startsWith(0x50, 0x4b, 0x03, 0x04);
    if (contentType === "text/plain" || contentType === "text/markdown") return !bytes.slice(0, 1024).includes(0);
    return false;
}
