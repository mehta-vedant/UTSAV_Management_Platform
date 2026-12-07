# UTSAV Memory architecture

UTSAV Memory is a tenant-scoped, read-only RAG module in the existing Next.js modular monolith. Browser components invoke server actions; actions validate input and call `src/modules/memory`; services resolve current membership and permissions before using Prisma, S3, or Gemini.

## Request trace

1. An authorized member requests a presigned upload for `OrganizationDocument` + pending `DocumentVersion`.
2. The browser uploads the exact issued private S3 object key; confirmation checks S3 metadata and a file signature, then creates a durable `DocumentIngestionJob`.
3. The protected worker claims a job, parses bounded untrusted bytes, normalizes and chunks text, requests document embeddings, writes staged chunks, and transactionally activates the new version.
4. A question first resolves live membership and `knowledge:query`, embeds the query, runs scoped vector/FTS/exact-id retrieval, fuses results with RRF, and sends only retrieved text to Gemini.
5. Gemini returns a Zod-validated source-id list. The service maps those IDs only from the authorized retrieval set before returning citations.

## Enforcement boundary

Application services enforce member role, visibility, and lifecycle state before every S3/Prisma/Gemini operation. PostgreSQL enforces organization IDs, composite document/version/job/chunk links, FTS, and the `vector` extension. Prisma 5 does not model pgvector columns, so `DocumentChunk.embedding` is migration-owned and accessed only through parameterized `$queryRaw`. PostgreSQL RLS is deliberately not enabled: the current Prisma connection has no request-scoped database role or tenant setting, so it would create a misleading, incomplete boundary.

## Retrieval decision

The first release uses exact cosine-distance pgvector scans because it maximizes recall for the intended small knowledge libraries. PostgreSQL `simple` FTS and exact identifier matching run in parallel; Reciprocal Rank Fusion combines ranks. HNSW is intentionally deferred until corpus size and measured latency demonstrate a need.
