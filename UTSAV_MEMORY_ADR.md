# ADR: UTSAV Memory V1 retrieval architecture

**Status:** accepted

## Decision

Use versioned private S3 documents, a PostgreSQL ingestion state machine, `pgvector` exact cosine retrieval, PostgreSQL full-text search, Reciprocal Rank Fusion, and Gemini embedding/generation services behind small adapters.

## Rationale

The project already has PostgreSQL/Prisma, S3 presigning, a persistent outbox pattern, Gemini, session/RBAC helpers, and server actions. A separate vector database or queue would add operational dependencies without evidence that the early corpus needs them. Gemini calls and S3 reads remain outside database transactions; version activation is the short transaction that makes a complete index visible atomically.

## Alternatives considered

- **Dedicated vector DB / orchestration framework:** rejected for V1 due to another tenant/security control plane and operational footprint.
- **HNSW immediately:** deferred because pgvector exact search is simpler and better for small corpora; HNSW trades build/memory cost for latency.
- **RLS now:** deferred because the existing Prisma connection cannot set verified per-request tenant identity.
- **OCR/scanned PDF support:** excluded; selectable-text PDF parsing is the reliable supported scope.

## Consequences

The deployment PostgreSQL provider must support `CREATE EXTENSION vector`; migration execution is intentionally blocked by the provider if it does not. A protected scheduler must invoke `processMemoryIngestionBatch`. Malware scanning and S3 lifecycle cleanup are deployment responsibilities documented in the security model.
