import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

function isRetryableTransactionError(error: unknown) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
    // P2034 is Prisma's serialization/deadlock conflict. PostgreSQL may abort
    // a SERIALIZABLE transaction under contention; retrying the whole bounded
    // callback is safe only for idempotent database work with no I/O inside it.
    return error.code === "P2034";
}

export async function withSerializableRetry<T>(
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
    maxAttempts = 3,
) {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
            return await prisma.$transaction(operation, {
                isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                maxWait: 5_000,
                timeout: 10_000,
            });
        } catch (error) {
            lastError = error;
            if (!isRetryableTransactionError(error) || attempt === maxAttempts) throw error;
            await new Promise((resolve) => setTimeout(resolve, 25 * attempt));
        }
    }
    throw lastError;
}
