# UTSAV Memory implementation guide

## Local setup

Add `S3_DOCUMENTS_BUCKET`, `GEMINI_EMBEDDING_MODEL=gemini-embedding-001`, and `GEMINI_EMBEDDING_DIMENSIONS=768` to the existing server-only environment. The PostgreSQL database must support pgvector. Apply migrations only to a disposable/local database first, then invoke `npm run memory:worker` from a protected scheduler after uploads are confirmed.

## Operations

- Upload begins in `startDocumentUploadAction`, sends an exact-key encrypted S3 POST, then `confirmDocumentUploadAction` verifies S3 metadata/signature and queues the job.
- `processMemoryIngestionBatch()` claims jobs, parses bounded bytes, chunks, embeds, writes staged chunks, and atomically activates the complete version.
- Failed jobs retry up to three times. Retrying never activates partial chunks because search requires an active, ready version.
- `npm run memory:evaluate` emits 50 synthetic cases and no benchmark claims. Feed real result IDs from an isolated pgvector database to `measureRetrieval`.

## Provider verification

Gemini model availability, provider privacy terms, S3 CORS/IAM, malware scanning, object lifecycle policy, and pgvector extension availability are deployment checks. This repository does not contain credentials or a disposable database; they were not verified here.
