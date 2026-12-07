# UTSAV Memory interview masterclass

UTSAV Memory solves leadership handover loss: policies, minutes, vendor history, and operational knowledge remain private but searchable after committee turnover.

Its request path is browser → server action → membership/RBAC → private S3 + durable ingestion job → parser/chunker/Gemini embeddings → staged PostgreSQL chunks → atomic active-version switch. Question answering follows the same authorization path before vector, FTS, exact-ID retrieval, RRF, bounded evidence construction, structured generation, and server-resolved citations.

**Why pgvector?** It keeps tenant filters, versions, full-text ranking, transactions, and vectors in PostgreSQL. V1 uses exact cosine (`<=>`) retrieval for recall and simplicity; HNSW is deferred until measured corpus/latency warrants its memory/build trade-off.

**Why RRF?** Semantic retrieval captures paraphrase; FTS captures lexical phrases; identifier matching captures policy/invoice-like strings. RRF combines their rank positions without falsely calling PostgreSQL text rank BM25.

**How is data isolated?** Filters appear before retrieval, not after generation. Composite document/version/chunk/job foreign keys make same-tenant links database-enforced; the application additionally checks role visibility. RLS is not enabled because the connection is not request-scoped.

**How is RAG made safer?** The model never has tools, document text is untrusted data, answers must cite retrieved IDs, citations are resolved in trusted code, and abstention is explicit. This reduces—but cannot eliminate—prompt injection risk.
