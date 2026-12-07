import { createHash } from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ConflictAppError } from "@/lib/errors";

export async function runIdempotent<T extends { id: string }>(input: {
    organizationId: string;
    key: string;
    operation: string;
    payload: unknown;
    execute: (tx: Prisma.TransactionClient) => Promise<T>;
}) {
    const requestHash = createHash("sha256").update(JSON.stringify(input.payload)).digest("hex");

    const resolveExistingResult = (existing: {
        operation: string;
        requestHash: string;
        entityId: string | null;
    }) => {
        if (existing.operation !== input.operation || existing.requestHash !== requestHash) {
            throw new ConflictAppError("This request key cannot be reused with different details.");
        }
        if (!existing.entityId) {
            throw new ConflictAppError("This request is already being processed. Please wait a moment.");
        }
        return { created: false, entityId: existing.entityId };
    };

    try {
        return await prisma.$transaction(async (tx) => {
            const existing = await tx.idempotencyRecord.findUnique({
                where: { organizationId_key: { organizationId: input.organizationId, key: input.key } },
            });
            if (existing) return resolveExistingResult(existing);

            await tx.idempotencyRecord.create({
                data: {
                    organizationId: input.organizationId,
                    key: input.key,
                    operation: input.operation,
                    requestHash,
                },
            });

            const entity = await input.execute(tx);
            await tx.idempotencyRecord.update({
                where: { organizationId_key: { organizationId: input.organizationId, key: input.key } },
                data: { entityId: entity.id },
            });

            return { created: true, entityId: entity.id };
        });
    } catch (error) {
        // A concurrent request can lose the unique-key race after the winning
        // transaction commits. Reuse that completed result rather than creating
        // another financial record. Any failed transaction leaves no reservation.
        const existing = await prisma.idempotencyRecord.findUnique({
            where: { organizationId_key: { organizationId: input.organizationId, key: input.key } },
        });
        if (existing) return resolveExistingResult(existing);
        throw error;
    }
}
