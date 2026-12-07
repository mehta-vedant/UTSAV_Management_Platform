import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    requirePermission: vi.fn(),
    updateMany: vi.fn(),
    createAudit: vi.fn(),
    transaction: vi.fn(),
}));

vi.mock("@/lib/access-control", () => ({
    requirePermission: mocks.requirePermission,
    validateAccess: vi.fn(),
    getTenantPrisma: vi.fn(),
}));

vi.mock("@/lib/action", () => ({
    withAction: vi.fn(),
    withActionNoReturn: async (callback: () => Promise<unknown>) => callback(),
}));

vi.mock("@/modules/core/audit.service", () => ({ record: mocks.createAudit }));
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: mocks.transaction } }));

import { revokeInvitationAction } from "./member.actions";

describe("revokeInvitationAction", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.requirePermission.mockResolvedValue({ member: { id: "member_1" } });
        mocks.updateMany.mockResolvedValue({ count: 1 });
        mocks.transaction.mockImplementation(async (callback) => callback({ organizationInvitation: { updateMany: mocks.updateMany } }));
    });

    it("revokes an invitation only when it belongs to the authorized organization", async () => {
        await revokeInvitationAction("org_authorized", "invite_other_tenant");

        expect(mocks.requirePermission).toHaveBeenCalledWith("org_authorized", "members:manage");
        expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ id: "invite_other_tenant", organizationId: "org_authorized", accepted: false, revokedAt: null }),
        }));
    });

    it("does not report success when the invitation is outside the authorized organization", async () => {
        mocks.updateMany.mockResolvedValue({ count: 0 });

        await expect(revokeInvitationAction("org_authorized", "invite_other_tenant"))
            .rejects.toThrow("Invitation not found or no longer revocable in this organization.");
    });
});
