# UTSAV Memory evaluation report

## Implemented harness

`tools/evaluate-memory.ts` defines 50 synthetic cases spanning direct facts, paraphrases, identifiers, multi-document concepts, conflict/version, missing information, cross-tenant requests, prompt injection, and English/Hindi/Gujarati phrasing. `measureRetrieval` calculates Hit@K, Precision@K, Recall@K, and MRR deterministically from supplied result IDs.

## Actual findings

No real-provider benchmark has been run. The workspace has no disposable PostgreSQL+pgvector database, S3 bucket, Gemini credential, or authenticated browser identity. Therefore no latency, cost, answer-correctness, citation-faithfulness, or live tenant-isolation metric is claimed.

## Required next measurement

Run the same fixture set in an isolated database for keyword-only, vector-only, and RRF hybrid strategy; retain per-case retrieved IDs; add deterministic assertions that organization B IDs never appear in organization A results; then record the measured metrics and model usage here.
