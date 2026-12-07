import { EvaluationCase, measureRetrieval } from "@/modules/memory/evaluation";

const topics = ["governance minutes", "event history", "vendor policy", "handover access", "sponsorship receipt", "financial policy", "conflicting version", "missing policy", "unauthorized tenant", "prompt injection"];
const languages = ["What is the policy for", "Please find", "નીતિ શું છે", "इसका नियम क्या है", "Where can I find"];
const cases: EvaluationCase[] = Array.from({ length: 50 }, (_, index) => ({
    id: `synthetic-${index + 1}`,
    query: `${languages[index % languages.length]} ${topics[index % topics.length]}?`,
    expectedDocumentIds: index % 10 === 7 || index % 10 === 8 ? [] : [`doc-${index % 7}`],
    allowedOrganizationId: index % 10 === 8 ? "org-b" : "org-a",
}));

// This harness deliberately has no provider call and no fabricated benchmark.
// Feed real keyword/vector/hybrid result IDs from an isolated pgvector database.
console.log(JSON.stringify({ cases, emptyMeasurement: measureRetrieval(cases, []), note: "No retrieval benchmark was run by this script; supply real result IDs to measure strategies." }, null, 2));
