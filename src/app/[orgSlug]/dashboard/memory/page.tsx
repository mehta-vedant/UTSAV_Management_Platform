import { OrganizationRole } from "@prisma/client";
import MemoryWorkspace from "@/components/dashboard/memory/MemoryWorkspace";
import { resolveOrgContext } from "@/lib/org-context";
import { listDocuments } from "@/modules/memory/document.service";

export default async function MemoryPage({ params }: { params: { orgSlug: string } }) {
    const { organization, member } = await resolveOrgContext(params.orgSlug);
    const documents = await listDocuments(organization.id);
    const canManage = member.role === OrganizationRole.ADMIN || member.role === OrganizationRole.COMMITTEE_MEMBER;
    return <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-700"><div><p className="text-xs font-black uppercase tracking-[0.2em] text-saffron-600">UTSAV Memory</p><h1 className="mt-2 text-3xl font-black uppercase tracking-tight text-slate-900 sm:text-4xl">Knowledge library</h1><p className="mt-2 max-w-2xl font-medium text-slate-500">Keep organizational knowledge private, versioned, and available to the members who need it.</p></div><MemoryWorkspace organizationId={organization.id} documents={documents.map((document) => ({ ...document, createdAt: document.createdAt.toISOString(), updatedAt: document.updatedAt.toISOString(), versions: document.versions.map((version) => ({ ...version, processedAt: version.processedAt?.toISOString() || null })) }))} canManage={canManage} /></div>;
}
