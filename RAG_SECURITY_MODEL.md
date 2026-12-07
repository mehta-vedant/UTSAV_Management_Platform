# UTSAV Memory security model

## Controls

- Every document mutation, list, retrieval, citation download, and question resolves current membership and explicit knowledge permissions server-side.
- `LEADERS_ONLY` is restricted to Admin/Treasurer; `ALL_MEMBERS` requires a knowledge-enabled member role. SQL retrieval repeats organization, active-version, readiness, archive, and visibility filters before model context construction.
- S3 objects remain private. Upload policies bind an exact key, content type, size, and SSE; server confirmation verifies object metadata and a file signature. Downloads are two-minute signed URLs after a fresh access check.
- PDF/DOCX/TXT/Markdown are treated as untrusted data. No macros or scripts execute. Parsing has size/text/chunk limits; scanned PDFs are rejected. Malware scanning is not implemented and is a required deployment control.
- The generation model has no tools or mutation capability. Retrieved text is labeled untrusted; Zod validates output; citation IDs are resolved only from the authorized retrieved set.

## Threat-model findings

Cross-tenant retrieval and IDOR are addressed by organization filters plus composite FKs. Version activation prevents incomplete-index exposure. Archiving deactivates versions before best-effort S3 cleanup. Logged failures exclude raw documents, prompts, and answers.

Prompt injection remains an intrinsic model risk. Following [OWASP prompt-injection guidance](https://genai.owasp.org/llmrisk/llm01-prompt-injection/), this design limits impact through least privilege, no tools, strict output validation, evidence separation, and adversarial test cases; it does not claim prompt injection can be perfectly detected.

## Remaining assumptions

The PostgreSQL role can create/use `vector`; application IAM is scoped to the Memory prefix; the scheduler endpoint is authenticated; logs are protected; S3 lifecycle/quarantine and malware scanning are configured outside this repository; Gemini data handling has been approved by the deploying organization.
