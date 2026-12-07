"use client";

import { ChangeEvent, FormEvent, useMemo, useState } from "react";
import { Archive, FileText, Loader2, MessageSquareText, Send, Upload, ExternalLink } from "lucide-react";
import { KnowledgeDocumentCategory, KnowledgeDocumentVisibility } from "@prisma/client";
import { archiveDocumentAction, askKnowledgeQuestionAction, confirmDocumentUploadAction, getDocumentDownloadUrlAction, retryDocumentIngestionAction, startDocumentUploadAction } from "@/actions/memory.actions";

interface MemoryDocument {
    id: string;
    title: string;
    category: KnowledgeDocumentCategory;
    visibility: KnowledgeDocumentVisibility;
    status: string;
    updatedAt: string;
    versions: Array<{ id: string; versionNumber: number; originalFileName: string; processedAt: string | null; failureReason: string | null }>;
}

interface Citation { documentId: string; versionId: string; chunkId: string; label: string; originalFileName: string; }

export default function MemoryWorkspace({ organizationId, documents, canManage }: { organizationId: string; documents: MemoryDocument[]; canManage: boolean }) {
    const [isUploading, setIsUploading] = useState(false);
    const [question, setQuestion] = useState("");
    const [isAsking, setIsAsking] = useState(false);
    const [answer, setAnswer] = useState<{ text: string; insufficientEvidence: boolean; citations: Citation[] } | null>(null);
    const [category, setCategory] = useState<KnowledgeDocumentCategory | "ALL">("ALL");
    const visibleDocuments = useMemo(() => category === "ALL" ? documents : documents.filter((document) => document.category === category), [category, documents]);

    async function upload(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const file = form.get("file");
        if (!(file instanceof File)) return;
        setIsUploading(true);
        const start = await startDocumentUploadAction({
            organizationId, title: String(form.get("title") || file.name), category: String(form.get("category")) as KnowledgeDocumentCategory,
            visibility: String(form.get("visibility")) as KnowledgeDocumentVisibility, fileName: file.name, contentType: file.type || contentTypeFromName(file.name), byteSize: file.size,
        });
        if (!start.success || !start.data) { alert(start.error || "Could not start the upload."); setIsUploading(false); return; }
        const body = new FormData();
        Object.entries(start.data.upload.fields).forEach(([key, value]) => body.append(key, value));
        body.append("file", file);
        const response = await fetch(start.data.upload.url, { method: "POST", body });
        if (!response.ok) { alert("S3 rejected the upload. Please check the file and retry."); setIsUploading(false); return; }
        const confirmed = await confirmDocumentUploadAction({ organizationId, documentId: start.data.documentId, versionId: start.data.versionId });
        if (!confirmed.success) alert(confirmed.error || "The document was uploaded but could not be queued.");
        event.currentTarget.reset();
        setIsUploading(false);
    }

    async function ask(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (question.trim().length < 3) return;
        setIsAsking(true);
        const result = await askKnowledgeQuestionAction({ organizationId, question });
        if (result.success && result.data) setAnswer({ text: result.data.answer, insufficientEvidence: result.data.insufficientEvidence, citations: result.data.citations });
        else setAnswer({ text: result.error || "I could not answer that right now.", insufficientEvidence: true, citations: [] });
        setIsAsking(false);
    }

    async function openSource(documentId: string, versionId?: string) {
        const result = await getDocumentDownloadUrlAction({ organizationId, documentId, versionId });
        if (result.success && result.data) window.open(result.data, "_blank", "noopener,noreferrer");
        else alert(result.error || "This source is not available.");
    }

    return <div className="grid gap-8 xl:grid-cols-[1.1fr_0.9fr]">
        <section className="space-y-6">
            <div className="rounded-[2rem] border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
                <div className="flex items-center gap-3"><div className="rounded-2xl bg-saffron-50 p-3 text-saffron-600"><MessageSquareText className="h-5 w-5" /></div><div><p className="text-[10px] font-black uppercase tracking-widest text-saffron-600">Evidence-first assistant</p><h2 className="text-xl font-black text-slate-900">Ask UTSAV Memory</h2></div></div>
                <p className="mt-4 text-sm font-medium leading-relaxed text-slate-500">Answers use only the documents you are authorized to view. If evidence is missing or conflicting, Memory will say so.</p>
                <form onSubmit={ask} className="mt-5 flex gap-2"><input value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={1000} className="h-12 min-w-0 flex-1 rounded-2xl border border-slate-200 bg-slate-50 px-4 text-sm outline-none focus:border-saffron-400" placeholder="Ask about a policy, event, vendor, or handover…" /><button disabled={isAsking || question.trim().length < 3} className="inline-flex h-12 items-center gap-2 rounded-2xl bg-slate-950 px-4 text-xs font-black uppercase tracking-widest text-white disabled:opacity-40">{isAsking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Ask</button></form>
                {answer && <div className="mt-5 rounded-2xl border border-slate-100 bg-slate-50 p-4"><p className="whitespace-pre-wrap text-sm font-medium leading-relaxed text-slate-700">{answer.text}</p>{answer.insufficientEvidence ? <p className="mt-3 text-xs font-bold text-amber-700">No answer is shown without verified supporting evidence.</p> : null}{answer.citations.length ? <div className="mt-4 flex flex-wrap gap-2">{answer.citations.map((citation) => <button key={citation.chunkId} type="button" onClick={() => openSource(citation.documentId, citation.versionId)} className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-2 text-[10px] font-black text-saffron-700 shadow-sm hover:underline"><ExternalLink className="h-3 w-3" /> {citation.label}</button>)}</div> : null}</div>}
            </div>
            {canManage && <form onSubmit={upload} className="rounded-[2rem] border border-dashed border-saffron-300 bg-saffron-50/40 p-6 sm:p-8"><div className="flex items-center gap-3"><Upload className="h-5 w-5 text-saffron-600" /><div><h2 className="font-black text-slate-900">Add organization knowledge</h2><p className="text-xs font-medium text-slate-500">PDF text, DOCX, TXT, or Markdown · up to 15 MB</p></div></div><div className="mt-5 grid gap-3 sm:grid-cols-2"><input name="title" required maxLength={180} className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm" placeholder="Document title" /><select name="category" defaultValue="GENERAL" className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm">{Object.values(KnowledgeDocumentCategory).map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}</select><select name="visibility" defaultValue="ALL_MEMBERS" className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm"><option value="ALL_MEMBERS">All authorized members</option><option value="LEADERS_ONLY">Leaders only</option></select><input name="file" type="file" required accept=".pdf,.docx,.txt,.md,.markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown" className="h-11 text-xs" /></div><button disabled={isUploading} className="mt-4 inline-flex h-11 items-center gap-2 rounded-2xl bg-saffron-500 px-4 text-xs font-black uppercase tracking-widest text-white disabled:opacity-50">{isUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Upload and process</button></form>}
        </section>
        <section className="rounded-[2rem] border border-slate-200 bg-white p-5 shadow-sm sm:p-6"><div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-[10px] font-black uppercase tracking-widest text-saffron-600">Private library</p><h2 className="text-xl font-black text-slate-900">Organization documents</h2></div><select value={category} onChange={(event) => setCategory(event.target.value as KnowledgeDocumentCategory | "ALL")} className="h-10 rounded-xl border border-slate-200 px-3 text-xs"><option value="ALL">All categories</option>{Object.values(KnowledgeDocumentCategory).map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}</select></div><div className="mt-5 space-y-3">{visibleDocuments.length ? visibleDocuments.map((document) => { const version = document.versions[0]; return <article key={document.id} className="rounded-2xl border border-slate-100 p-4"><div className="flex gap-3"><FileText className="mt-0.5 h-5 w-5 shrink-0 text-saffron-500" /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="truncate font-black text-slate-900">{document.title}</h3><span className="rounded-full bg-slate-100 px-2 py-1 text-[9px] font-black uppercase tracking-wider text-slate-500">{document.status.replaceAll("_", " ")}</span></div><p className="mt-1 text-xs font-medium text-slate-500">{document.category.replaceAll("_", " ")} · {document.visibility === "LEADERS_ONLY" ? "Leaders only" : "Authorized members"}</p><p className="mt-2 text-[11px] text-slate-400">{version ? `${version.originalFileName} · version ${version.versionNumber}` : "Awaiting first version"}</p>{version?.failureReason ? <div className="mt-3 flex gap-2"><span className="text-xs text-rose-600">Processing failed. Retry after correcting the document.</span>{canManage && <button type="button" onClick={() => retryDocumentIngestionAction({ organizationId, documentId: document.id, versionId: version.id })} className="text-xs font-black text-saffron-700 hover:underline">Retry</button>}</div> : null}<div className="mt-3 flex gap-3">{version?.processedAt ? <button type="button" onClick={() => openSource(document.id)} className="text-xs font-black text-saffron-700 hover:underline">Open source</button> : null}{canManage ? <button type="button" onClick={() => archiveDocumentAction({ organizationId, documentId: document.id })} className="inline-flex items-center gap-1 text-xs font-black text-slate-500 hover:text-rose-600"><Archive className="h-3.5 w-3.5" /> Archive</button> : null}</div></div></div></article>; }) : <div className="rounded-2xl bg-slate-50 p-8 text-center text-sm font-medium text-slate-500">No authorized documents match this filter.</div>}</div></section>
    </div>;
}

function contentTypeFromName(name: string) {
    const lower = name.toLowerCase();
    if (lower.endsWith(".pdf")) return "application/pdf";
    if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "text/markdown";
    return "text/plain";
}
