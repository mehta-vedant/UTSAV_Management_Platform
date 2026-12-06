import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    transaction: vi.fn(),
    transactionFindUnique: vi.fn(),
    transactionCreate: vi.fn(),
    transactionUpdate: vi.fn(),
    rootFindUnique: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
    prisma: {
        $transaction: mocks.transaction,
        idempotencyRecord: {
            findUnique: mocks.rootFindUnique,
        },
    },
}));

import { runIdempotent } from "./idempotency";

const transactionClient = {
    idempotencyRecord: {
        findUnique: mocks.transactionFindUnique,
        create: mocks.transactionCreate,
        update: mocks.transactionUpdate,
    },
};

describe("runIdempotent", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.transaction.mockImplementation(async (callback) => callback(transactionClient));
    });

    it("uses one transaction for the reservation, write, and completed result", async () => {
        mocks.transactionFindUnique.mockResolvedValue(null);
        mocks.transactionCreate.mockResolvedValue({});
        mocks.transactionUpdate.mockResolvedValue({});
        const execute = vi.fn().mockResolvedValue({ id: "donation_1" });

        const result = await runIdempotent({
            organizationId: "org_1",
            key: "key_1",
            operation: "create-donation",
            payload: { amount: 10000 },
            execute,
        });

        expect(result).toEqual({ created: true, entityId: "donation_1" });
        expect(mocks.transaction).toHaveBeenCalledTimes(1);
        expect(mocks.transactionCreate).toHaveBeenCalledTimes(1);
        expect(execute).toHaveBeenCalledWith(transactionClient);
        expect(mocks.transactionUpdate).toHaveBeenCalledTimes(1);
        expect(mocks.rootFindUnique).not.toHaveBeenCalled();
    });

    it("does not persist an incomplete reservation when the transactional write fails", async () => {
        mocks.transactionFindUnique.mockResolvedValue(null);
        mocks.transactionCreate.mockResolvedValue({});
        const writeError = new Error("audit write failed");
        const execute = vi.fn().mockRejectedValue(writeError);
        mocks.rootFindUnique.mockResolvedValue(null);

        await expect(runIdempotent({
            organizationId: "org_1",
            key: "key_1",
            operation: "create-expense",
            payload: { amount: 10000 },
            execute,
        })).rejects.toThrow(writeError);

        expect(mocks.transactionUpdate).not.toHaveBeenCalled();
        expect(mocks.rootFindUnique).toHaveBeenCalledTimes(1);
    });

    it("reuses a completed result after a concurrent request wins the key", async () => {
        mocks.transaction.mockRejectedValue(new Error("unique key race"));
        mocks.rootFindUnique.mockResolvedValue({
            operation: "create-donation",
            requestHash: "5f3b3137d88f498b65704f4554465403a34def4af349b91addd8614825f90226",
            entityId: "donation_1",
        });
        const execute = vi.fn();

        const result = await runIdempotent({
            organizationId: "org_1",
            key: "key_1",
            operation: "create-donation",
            payload: { amount: 10000 },
            execute,
        });

        expect(result).toEqual({ created: false, entityId: "donation_1" });
        expect(execute).not.toHaveBeenCalled();
    });
});
