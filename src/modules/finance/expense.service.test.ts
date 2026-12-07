import { beforeEach, describe, expect, it, vi } from "vitest";
import { approveExpense } from "./expense.service";

const mocks = vi.hoisted(() => ({
    updateMany: vi.fn(),
    createAudit: vi.fn(),
    transaction: vi.fn(),
}));

vi.mock("@/lib/access-control", () => ({
    requirePermission: vi.fn().mockResolvedValue({
        member: { id: "member_1", role: "TREASURER" },
    }),
    getTenantPrisma: () => ({
        expense: { updateMany: mocks.updateMany },
        auditLog: { create: mocks.createAudit },
    }),
}));

vi.mock("@/modules/core/audit.service", () => ({
    record: mocks.createAudit,
}));

vi.mock("@/lib/prisma", () => ({
    prisma: { $transaction: mocks.transaction },
}));

describe("ExpenseService", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.transaction.mockImplementation(async (callback) => callback({ expense: { updateMany: mocks.updateMany } }));
    });

    it("returns a helpful conflict when approving an already processed expense", async () => {
        mocks.updateMany.mockResolvedValue({ count: 0 });

        await expect(approveExpense("org_1", "expense_1")).rejects.toThrow(
            "This expense was already processed."
        );
    });

    it("records an audit log when approving an expense", async () => {
        mocks.updateMany.mockResolvedValue({ count: 1 });
        mocks.createAudit.mockResolvedValue({});

        await expect(approveExpense("org_1", "expense_1")).resolves.toEqual({ success: true });
        expect(mocks.createAudit).toHaveBeenCalledWith(
            expect.objectContaining({
                organizationId: "org_1",
                actorMemberId: "member_1",
                entityType: "Expense",
                entityId: "expense_1",
                action: "approve",
            }),
            expect.anything(),
        );
    });
});
