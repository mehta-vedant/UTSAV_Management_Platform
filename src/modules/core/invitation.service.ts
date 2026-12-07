import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { OrganizationRole } from "@prisma/client";
import { enqueueInvitationEmail } from "@/modules/core/outbox.service";
import { record as recordAudit } from "@/modules/core/audit.service";
import { withSerializableRetry } from "@/lib/transaction";
import { ConflictAppError, ValidationAppError } from "@/lib/errors";

export async function inviteMember({
    organizationId,
    email,
    role,
    invitedById,
    eventId,
    skipEmail,
}: {
    organizationId: string;
    email: string;
    role: OrganizationRole;
    invitedById: string;
    eventId?: string;
    skipEmail?: boolean;
}) {
    // 1. Generate secure token
    const token = crypto.randomBytes(32).toString("hex");

    // 2. Set expiry (48 hours)
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

    // The invitation and its delivery intent are written together. SES runs
    // later from the outbox processor, so a network failure cannot orphan an
    // invite or make the request transaction ambiguous.
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || 'http://localhost:3000';
    const inviteLink = `${baseUrl}/accept-invite?token=${token}`;
    const invitation = await prisma.$transaction(async (tx) => {
        const created = await tx.organizationInvitation.create({
            data: { organizationId, email, role, token, expiresAt, invitedById, eventId },
            include: { organization: { select: { name: true } } },
        });
        if (!skipEmail) {
            await enqueueInvitationEmail(tx, organizationId, {
                email,
                inviteLink,
                organizationName: created.organization.name,
            });
        }
        return created;
    });

    return {
        invitation,
        emailQueued: !skipEmail,
        inviteLink // Return for immediate use if needed
    };
}

/**
 * Atomically consumes a still-valid invitation and creates/restores membership.
 * The conditional consume is the serialization point between acceptance and
 * revocation: exactly one transition can win.
 */
export async function acceptInvitation(input: { token: string; userEmail: string; userId: string }) {
    const normalizedEmail = input.userEmail.toLowerCase();
    return withSerializableRetry(async (tx) => {
        const now = new Date();
        const invite = await tx.organizationInvitation.findUnique({
            where: { token: input.token },
            include: { organization: { select: { slug: true } } },
        });
        if (!invite || invite.accepted || invite.revokedAt || invite.expiresAt < now) {
            throw new ConflictAppError("This invitation is invalid, revoked, expired, or already used.");
        }
        if (invite.email.toLowerCase() !== normalizedEmail) {
            throw new ValidationAppError("This invitation belongs to a different email address.");
        }

        const consumed = await tx.organizationInvitation.updateMany({
            where: { id: invite.id, accepted: false, revokedAt: null, expiresAt: { gte: now } },
            data: { accepted: true, acceptedAt: now },
        });
        if (consumed.count !== 1) {
            throw new ConflictAppError("This invitation was changed by another request. Please refresh.");
        }

        const existingMember = await tx.organizationMember.findFirst({
            where: {
                organizationId: invite.organizationId,
                OR: [{ userId: input.userId }, { email: input.userEmail }],
            },
            select: { id: true, isArchived: true },
        });
        const member = existingMember
            ? await tx.organizationMember.update({
                where: { id: existingMember.id },
                data: existingMember.isArchived ? { isArchived: false, role: invite.role, userId: input.userId } : {},
            })
            : await tx.organizationMember.create({
                data: {
                    organizationId: invite.organizationId,
                    userId: input.userId,
                    email: input.userEmail,
                    role: invite.role,
                },
            });

        if (invite.eventId) {
            await tx.eventAssignment.upsert({
                where: { eventId_organizationMemberId: { eventId: invite.eventId, organizationMemberId: member.id } },
                update: {},
                create: { eventId: invite.eventId, organizationMemberId: member.id, organizationId: invite.organizationId },
            });
        }
        await recordAudit({
            organizationId: invite.organizationId,
            actorMemberId: member.id,
            entityType: "OrganizationInvitation",
            entityId: invite.id,
            action: "accept",
            after: { memberId: member.id, eventId: invite.eventId },
        }, tx);

        return {
            targetUrl: invite.eventId
                ? `/${invite.organization.slug}/dashboard/events/${invite.eventId}`
                : `/${invite.organization.slug}/dashboard`,
        };
    });
}
