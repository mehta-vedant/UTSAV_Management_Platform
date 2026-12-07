import { ExpenseCorrectionStatus, ExpenseStatus, Prisma } from "@prisma/client";
import { getTenantPrisma, requirePermission } from "@/lib/access-control";
import { prisma } from "@/lib/prisma";
import { ConflictAppError, NotFoundAppError, ValidationAppError } from "@/lib/errors";
import { record as recordAudit } from "@/modules/core/audit.service";
import { withSerializableRetry } from "@/lib/transaction";

export async function requestExpenseCorrection(input: {
    organizationId: string;
    expenseId: string;
    amountDelta: number | Prisma.Decimal;
    reason: string;
}) {
    const { member } = await requirePermission(input.organizationId, "finance:update");
    const amountDelta = new Prisma.Decimal(input.amountDelta.toString());
    const reason = input.reason.trim();
    if (amountDelta.isZero()) throw new ValidationAppError("A correction amount must not be zero.");
    if (!reason) throw new ValidationAppError("A correction reason is required.");
    if (reason.length > 1_000) throw new ValidationAppError("A correction reason is too long.");

    return prisma.$transaction(async (tx) => {
        const expense = await tx.expense.findFirst({
            where: { id: input.expenseId, organizationId: input.organizationId, status: ExpenseStatus.APPROVED, isArchived: false },
            select: { id: true },
        });
        if (!expense) throw new NotFoundAppError("Only an active approved expense can be corrected.");
        const correction = await tx.expenseCorrection.create({
            data: {
                organizationId: input.organizationId,
                expenseId: expense.id,
                amountDelta,
                reason,
                requestedById: member.id,
            },
        });
        await recordAudit({
            organizationId: input.organizationId,
            actorMemberId: member.id,
            entityType: "ExpenseCorrection",
            entityId: correction.id,
            action: "request",
            after: { expenseId: expense.id, amountDelta: amountDelta.toString(), reason },
        }, tx);
        return correction;
    });
}

async function processExpenseCorrection(organizationId: string, correctionId: string, status: "APPROVED" | "REJECTED") {
    const { member } = await requirePermission(organizationId, "finance:approve");
    return withSerializableRetry(async (tx) => {
        const now = new Date();
        const correction = await tx.expenseCorrection.findFirst({
            where: { id: correctionId, organizationId, status: ExpenseCorrectionStatus.PENDING },
            select: {
                amountDelta: true,
                expense: {
                    select: {
                        amount: true,
                        corrections: { where: { status: ExpenseCorrectionStatus.APPROVED }, select: { amountDelta: true } },
                    },
                },
            },
        });
        if (!correction) throw new ConflictAppError("This correction was already processed or is outside this organization.");
        if (status === "APPROVED") {
            const resultingAmount = correction.expense.corrections.reduce(
                (total, approved) => total.add(approved.amountDelta),
                new Prisma.Decimal(correction.expense.amount),
            ).add(correction.amountDelta);
            if (resultingAmount.isNegative()) {
                throw new ValidationAppError("This correction would make approved spending negative.");
            }
        }
        const result = await tx.expenseCorrection.updateMany({
            where: { id: correctionId, organizationId, status: ExpenseCorrectionStatus.PENDING },
            data: status === ExpenseCorrectionStatus.APPROVED
                ? { status, approvedById: member.id, approvedAt: now, processedAt: now }
                : { status, approvedById: member.id, rejectedAt: now, processedAt: now },
        });
        if (result.count !== 1) throw new ConflictAppError("This correction was already processed or is outside this organization.");
        await recordAudit({
            organizationId,
            actorMemberId: member.id,
            entityType: "ExpenseCorrection",
            entityId: correctionId,
            action: status === ExpenseCorrectionStatus.APPROVED ? "approve" : "reject",
            after: { status },
        }, tx);
        return { success: true };
    });
}

export function approveExpenseCorrection(organizationId: string, correctionId: string) {
    return processExpenseCorrection(organizationId, correctionId, "APPROVED");
}

export function rejectExpenseCorrection(organizationId: string, correctionId: string) {
    return processExpenseCorrection(organizationId, correctionId, "REJECTED");
}

export function adjustedExpenseAmount(expense: { amount: Prisma.Decimal; corrections?: { amountDelta: Prisma.Decimal; status: ExpenseCorrectionStatus }[] }) {
    return (expense.corrections || []).reduce(
        (total, correction) => correction.status === ExpenseCorrectionStatus.APPROVED ? total.add(correction.amountDelta) : total,
        new Prisma.Decimal(expense.amount),
    );
}

export async function getApprovedExpenseLedger(organizationId: string, where: Prisma.ExpenseWhereInput = {}) {
    const tenantPrisma = getTenantPrisma(organizationId);
    const expenses = await tenantPrisma.expense.findMany({
        where: { status: ExpenseStatus.APPROVED, isArchived: false, ...where },
        select: {
            id: true,
            amount: true,
            category: true,
            paymentMode: true,
            requestedAt: true,
            eventId: true,
            corrections: {
                where: { status: ExpenseCorrectionStatus.APPROVED },
                select: { amountDelta: true, status: true },
            },
        },
    });
    return expenses.map((expense) => ({ ...expense, adjustedAmount: adjustedExpenseAmount(expense) }));
}
