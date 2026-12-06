import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    requirePermission: vi.fn(),
    deleteMany: vi.fn(),
}));

vi.mock("@/lib/access-control", () => ({
    requirePermission: mocks.requirePermission,
    validateAccess: vi.fn(),
    getTenantPrisma: vi.fn(() => ({
        organizationInvitation: { deleteMany: mocks.deleteMany },
    })),
}));

vi.mock("@/lib/action", () => ({
    withAction: vi.fn(),
    withActionNoReturn: async (callback: () => Promise<unknown>) => callback(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { revokeInvitationAction } from "./member.actions";

describe("revokeInvitationAction", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.requirePermission.mockResolvedValue({ member: { id: "member_1" } });
        mocks.deleteMany.mockResolvedValue({ count: 1 });
    });

    it("deletes an invitation only when it belongs to the authorized organization", async () => {
        await revokeInvitationAction("org_authorized", "invite_other_tenant");

        expect(mocks.requirePermission).toHaveBeenCalledWith("org_authorized", "members:manage");
        expect(mocks.deleteMany).toHaveBeenCalledWith({
            where: { id: "invite_other_tenant", organizationId: "org_authorized" },
        });
    });

    it("does not report success when the invitation is outside the authorized organization", async () => {
        mocks.deleteMany.mockResolvedValue({ count: 0 });

        await expect(revokeInvitationAction("org_authorized", "invite_other_tenant"))
            .rejects.toThrow("Invitation not found in this organization.");
    });
});
