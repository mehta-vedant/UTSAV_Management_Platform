import { OutboxEventStatus, OutboxEventType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sendInvitationEmail } from "@/lib/email";

export type InvitationEmailPayload = {
    email: string;
    inviteLink: string;
    organizationName: string;
};

export async function enqueueInvitationEmail(
    tx: Pick<Prisma.TransactionClient, "outboxEvent">,
    organizationId: string,
    payload: InvitationEmailPayload,
) {
    return tx.outboxEvent.create({
        data: {
            organizationId,
            type: OutboxEventType.INVITATION_EMAIL,
            payload: payload as Prisma.InputJsonValue,
        },
    });
}

function retryAt(attempts: number) {
    // 1, 2, 4, 8 ... minutes, capped at one hour. Retrying is safe for the
    // invite workflow because accepting an already accepted token is idempotent.
    return new Date(Date.now() + Math.min(60, 2 ** Math.min(attempts, 6)) * 60_000);
}

async function deliver(event: { type: OutboxEventType; payload: Prisma.JsonValue }) {
    if (event.type !== OutboxEventType.INVITATION_EMAIL) return;
    const payload = event.payload as unknown as InvitationEmailPayload;
    if (!payload.email || !payload.inviteLink || !payload.organizationName) {
        throw new Error("Invitation outbox event has an invalid payload.");
    }
    const result = await sendInvitationEmail(payload.email, payload.inviteLink, payload.organizationName);
    if (result.error) throw new Error(String(result.error));
}

/**
 * Claims and delivers a small batch of durable events. Invoke this from a
 * platform scheduler or a protected worker entry point; it intentionally does
 * not run in a request transaction or require another queueing product.
 */
export async function processOutboxBatch(limit = 25) {
    const now = new Date();
    const staleClaim = new Date(now.getTime() - 10 * 60_000);
    const candidates = await prisma.outboxEvent.findMany({
        where: {
            OR: [
                { status: { in: [OutboxEventStatus.PENDING, OutboxEventStatus.FAILED] }, availableAt: { lte: now } },
                { status: OutboxEventStatus.PROCESSING, claimedAt: { lt: staleClaim } },
            ],
        },
        orderBy: { createdAt: "asc" },
        take: limit,
        select: { id: true },
    });

    let delivered = 0;
    let failed = 0;
    for (const candidate of candidates) {
        const claimed = await prisma.outboxEvent.updateMany({
            where: {
                id: candidate.id,
                OR: [
                    { status: { in: [OutboxEventStatus.PENDING, OutboxEventStatus.FAILED] }, availableAt: { lte: now } },
                    { status: OutboxEventStatus.PROCESSING, claimedAt: { lt: staleClaim } },
                ],
            },
            data: { status: OutboxEventStatus.PROCESSING, claimedAt: now, attempts: { increment: 1 }, lastError: null },
        });
        if (claimed.count !== 1) continue;

        const event = await prisma.outboxEvent.findUniqueOrThrow({
            where: { id: candidate.id },
            select: { id: true, type: true, payload: true, attempts: true },
        });
        try {
            await deliver(event);
            await prisma.outboxEvent.update({
                where: { id: event.id },
                data: { status: OutboxEventStatus.DELIVERED, processedAt: new Date(), claimedAt: null, lastError: null },
            });
            delivered += 1;
        } catch (error) {
            const message = error instanceof Error ? error.message.slice(0, 1_000) : "Unknown delivery failure.";
            await prisma.outboxEvent.update({
                where: { id: event.id },
                data: { status: OutboxEventStatus.FAILED, claimedAt: null, availableAt: retryAt(event.attempts), lastError: message },
            });
            failed += 1;
        }
    }
    return { claimed: candidates.length, delivered, failed };
}
