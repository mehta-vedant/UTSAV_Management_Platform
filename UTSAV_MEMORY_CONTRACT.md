# UTSAV Memory V1 contract

## Goal

An authorized member can upload a supported organization document, process a complete version, ask a question, receive an evidence-backed answer, and open only citations they remain authorized to download.

## Constraints

- Preserve the existing modular monolith, financial workflows, receipt extraction, and uncommitted ACID work.
- Keep objects private in S3; enforce authorization in server-side services for upload, retrieval, and download.
- Use PostgreSQL + pgvector for exact vector retrieval and PostgreSQL full-text search; use Prisma for relations and parameterized Prisma raw SQL for vector operations.
- Support PDF text, DOCX, TXT, and Markdown. Do not enable OCR, spreadsheet intelligence, active content, mutation tools, or autonomous agents.
- Do not report an unverified external service as verified.

## Required output

- Tenant-scoped Prisma models and a safe migration for documents, versions, jobs, chunks, FTS, and pgvector.
- A durable ingestion worker, parsers, chunker, Gemini embedding/generation adapters, hybrid retrieval, and citation validation.
- Server actions, dashboard library/question interface, tests, evaluation fixtures/harness, and the five requested technical documents.

## Failure conditions

- A document from another organization, an archived document, a non-active version, or a `LEADERS_ONLY` document reaches retrieval, model context, or a citation download.
- A failed/partial ingestion version becomes searchable or replaces a ready version.
- A provider failure is represented as successful ingestion or a fabricated answer/citation.
- Uploading a renamed/unsupported/corrupt document is accepted as processable content.
- Existing finance and receipt code is removed or made failing by the Memory change.
