import { getTenantPrisma, requirePermission } from "@/lib/access-control";
import { prisma } from "@/lib/prisma";
import { ExpenseCategory, ExpenseStatus, PaymentMode, Prisma, ReceiptUploadStatus } from "@prisma/client";
import { record as recordAudit } from "@/modules/core/audit.service";
import { ConflictAppError, ValidationAppError } from "@/lib/errors";
import { PageQuery, getPaginationArgs, paginate } from "@/lib/pagination";
import { getApprovedExpenseLedger, adjustedExpenseAmount } from "@/modules/finance/expense-correction.service";

/**
 * Create a new expense request
 * Roles: ADMIN, COMMITTEE_MEMBER
 */
export async function createExpense(
    organizationId: string,
    data: {
        title: string;
        amount: number | Prisma.Decimal;
        category: ExpenseCategory;
        paymentMode?: PaymentMode;
        notes?: string;
        eventId?: string;
        requestedAt?: Date;
    },
    options?: {
        memberId?: string;
        db?: Prisma.TransactionClient;
    }
) {
    // 1. Validate Access
    const memberId = options?.memberId ?? (await requirePermission(organizationId, "finance:create")).member.id;

    // 2. Business Logic: Validate input
    const title = data.title?.trim();
    if (!title) {
        throw new ValidationAppError("Expense title is required.");
    }
    if (title.length > 200) {
        throw new ValidationAppError("Expense title is too long. Use 200 characters or fewer.");
    }

    const amount = new Prisma.Decimal(data.amount.toString());
    if (amount.lte(0)) {
        throw new ValidationAppError("Amount must be greater than zero.");
    }

    // Use the idempotency transaction, when supplied, for both the expense and
    // its audit event.
    const db = options?.db ?? prisma;
    if (data.eventId) {
        const event = await db.event.findFirst({ where: { id: data.eventId, organizationId, isArchived: false }, select: { id: true } });
        if (!event) throw new ValidationAppError("Choose an active event in this organization.");
    }

    const expense = await db.expense.create({
        data: {
            title: title,
            amount: amount,
            category: data.category,
            paymentMode: data.paymentMode || PaymentMode.CASH,
            notes: data.notes,
            status: ExpenseStatus.PENDING,
            requestedAt: data.requestedAt || new Date(),
            addedById: memberId,
            organizationId: organizationId,
            eventId: data.eventId,
        },
    });

    await recordAudit({
        organizationId,
        actorMemberId: memberId,
        entityType: "Expense",
        entityId: expense.id,
        action: "create",
        after: {
            title,
            amount: amount.toString(),
            category: data.category,
            paymentMode: data.paymentMode || PaymentMode.CASH,
            status: ExpenseStatus.PENDING,
        },
    }, options?.db);

    return expense;
}

/**
 * Approve a PENDING expense
 * Role: TREASURER only
 */
export async function approveExpense(organizationId: string, expenseId: string) {
    // 1. Validate Access (ADMIN or TREASURER)
    const { member } = await requirePermission(organizationId, "finance:approve");

    await prisma.$transaction(async (tx) => {
        const now = new Date();
        const result = await tx.expense.updateMany({
            where: { id: expenseId, organizationId, status: ExpenseStatus.PENDING, isArchived: false },
            data: { status: ExpenseStatus.APPROVED, approvedById: member.id, approvedAt: now, processedAt: now },
        });
        if (result.count === 0) throw new ConflictAppError("This expense was already processed.");
        await recordAudit({
            organizationId,
            actorMemberId: member.id,
            entityType: "Expense",
            entityId: expenseId,
            action: "approve",
            after: { status: ExpenseStatus.APPROVED },
        }, tx);
    });

    return { success: true };
}

/**
 * Reject a PENDING expense
 * Role: TREASURER only
 */
export async function rejectExpense(organizationId: string, expenseId: string) {
    // 1. Validate Access (ADMIN or TREASURER)
    const { member } = await requirePermission(organizationId, "finance:approve");

    await prisma.$transaction(async (tx) => {
        const now = new Date();
        const result = await tx.expense.updateMany({
            where: { id: expenseId, organizationId, status: ExpenseStatus.PENDING, isArchived: false },
            data: { status: ExpenseStatus.REJECTED, approvedById: member.id, rejectedAt: now, processedAt: now },
        });
        if (result.count === 0) throw new ConflictAppError("This expense was already processed.");
        await recordAudit({
            organizationId,
            actorMemberId: member.id,
            entityType: "Expense",
            entityId: expenseId,
            action: "reject",
            after: { status: ExpenseStatus.REJECTED },
        }, tx);
    });

    return { success: true };
}

export async function getPaginatedExpenses(organizationId: string, query: PageQuery) {
    await requirePermission(organizationId, "finance:read");

    const tenantPrisma = getTenantPrisma(organizationId);
    const where: Prisma.ExpenseWhereInput = {
        isArchived: false,
        ...(query.status && isExpenseStatus(query.status) ? { status: query.status } : {}),
        ...(query.category && isExpenseCategory(query.category) ? { category: query.category } : {}),
        ...(query.search ? {
            OR: [
                { title: { contains: query.search, mode: "insensitive" } },
                { notes: { contains: query.search, mode: "insensitive" } },
            ],
        } : {}),
        ...(query.dateFrom || query.dateTo ? {
            requestedAt: {
                ...(query.dateFrom ? { gte: query.dateFrom } : {}),
                ...(query.dateTo ? { lte: query.dateTo } : {}),
            },
        } : {}),
    };

    const [items, totalItems] = await Promise.all([
        tenantPrisma.expense.findMany({
            where,
            ...getPaginationArgs(query),
            include: {
                addedBy: {
                    select: { user: { select: { name: true } } }
                },
                event: {
                    select: { title: true, status: true }
                },
                receipts: {
                    where: { status: { not: ReceiptUploadStatus.FAILED }, deletedAt: null },
                    select: { id: true, originalFileName: true, status: true, extractionStatus: true, extraction: true, uploadExpiresAt: true },
                    orderBy: { createdAt: "desc" },
                },
            },
            orderBy: { requestedAt: "desc" },
        }),
        tenantPrisma.expense.count({ where }),
    ]);

    return paginate(items, totalItems, query);
}

/**
 * Update an existing expense
 */
export async function updateExpense(
    organizationId: string,
    expenseId: string,
    data: {
        title?: string;
        amount?: number | Prisma.Decimal;
        category?: ExpenseCategory;
        paymentMode?: PaymentMode;
        notes?: string;
        eventId?: string;
    }
) {
    const { member } = await requirePermission(organizationId, "finance:update");

    if (data.eventId) {
        const event = await prisma.event.findFirst({ where: { id: data.eventId, organizationId, isArchived: false }, select: { id: true } });
        if (!event) throw new ValidationAppError("Choose an active event in this organization.");
    }
    if (data.amount !== undefined && new Prisma.Decimal(data.amount.toString()).lte(0)) {
        throw new ValidationAppError("Amount must be greater than zero.");
    }

    return prisma.$transaction(async (tx) => {
        const before = await tx.expense.findFirst({ where: { id: expenseId, organizationId } });
        if (!before) throw new ValidationAppError("Expense not found in this organization.");
        if (before.status === ExpenseStatus.APPROVED) {
            throw new ConflictAppError("Approved expenses are immutable. Request a correction or reversal instead.");
        }
        const updated = await tx.expense.updateMany({
            where: { id: expenseId, organizationId, status: ExpenseStatus.PENDING, isArchived: false },
            data: { ...data, amount: data.amount !== undefined ? new Prisma.Decimal(data.amount.toString()) : undefined },
        });
        if (updated.count !== 1) throw new ConflictAppError("This expense was already processed or archived.");
        const expense = await tx.expense.findFirstOrThrow({ where: { id: expenseId, organizationId } });
        await recordAudit({
            organizationId,
            actorMemberId: member.id,
            entityType: "Expense",
            entityId: expenseId,
            action: "update",
            before: { amount: before.amount.toString(), status: before.status, paymentMode: before.paymentMode },
            after: { amount: expense.amount.toString(), status: expense.status, paymentMode: expense.paymentMode },
        }, tx);
        return expense;
    });
}

/**
 * Comprehensive Financial Analysis of Expenses
 */
export async function getExpenseSummary(organizationId: string) {
    // 1. Validate Access (ADMIN, TREASURER, COMMITTEE_MEMBER)
    await requirePermission(organizationId, "finance:read");

    const tenantPrisma = getTenantPrisma(organizationId);

    // Multi-pass aggregation for categorical and status insights
    const [statusAggregates, approvedExpenseLedger] = await Promise.all([
        // 1. Group by status
        tenantPrisma.expense.groupBy({
            by: ["status"],
            where: { isArchived: false },
            _sum: { amount: true },
            _count: { _all: true },
        }),
        getApprovedExpenseLedger(organizationId),
    ]);

    // Format results for frontend consumption
    const summary = {
        approvedTotal: new Prisma.Decimal(0),
        pendingTotal: new Prisma.Decimal(0),
        statusCounts: {} as Record<string, number>,
        categoryBreakdown: [] as { category: ExpenseCategory; amount: Prisma.Decimal }[],
    };

    statusAggregates.forEach(item => {
        summary.statusCounts[item.status] = item._count._all;
        if (item.status === ExpenseStatus.PENDING) {
            summary.pendingTotal = item._sum.amount || new Prisma.Decimal(0);
        }
    });
    const categoryTotals = new Map<ExpenseCategory, Prisma.Decimal>();
    for (const expense of approvedExpenseLedger) {
        summary.approvedTotal = summary.approvedTotal.add(expense.adjustedAmount);
        categoryTotals.set(expense.category, (categoryTotals.get(expense.category) || new Prisma.Decimal(0)).add(expense.adjustedAmount));
    }
    summary.categoryBreakdown = Array.from(categoryTotals.entries()).map(([category, amount]) => ({ category, amount }));

    return summary;
}

export async function getExpensePaymentModeSummary(organizationId: string) {
    await requirePermission(organizationId, "finance:read");

    const tenantPrisma = getTenantPrisma(organizationId);

    const approvedExpenseLedger = await getApprovedExpenseLedger(organizationId);
    const raw: Record<string, number> = {};
    let total = 0;
    for (const expense of approvedExpenseLedger) {
        const adjusted = expense.adjustedAmount.toNumber();
        total += adjusted;
        raw[expense.paymentMode] = (raw[expense.paymentMode] || 0) + adjusted;
    }

    return {
        total,
        breakdown: {
            CASH: raw[PaymentMode.CASH] || 0,
            UPI: raw[PaymentMode.UPI] || 0,
            BANK_TRANSFER: raw[PaymentMode.BANK_TRANSFER] || 0,
        },
    };
}

/**
 * Archive (soft-delete) an expense
 */
export async function archiveExpense(organizationId: string, expenseId: string) {
    const { member } = await requirePermission(organizationId, "finance:update");

    return prisma.$transaction(async (tx) => {
        const expense = await tx.expense.findFirst({ where: { id: expenseId, organizationId } });
        if (!expense) throw new ValidationAppError("Expense not found in this organization.");
        if (expense.status === ExpenseStatus.APPROVED) {
            throw new ConflictAppError("Approved expenses are immutable and cannot be archived.");
        }
        const archived = await tx.expense.updateMany({
            where: { id: expenseId, organizationId, status: { not: ExpenseStatus.APPROVED }, isArchived: false },
            data: { isArchived: true, archivedAt: new Date(), archivedById: member.id },
        });
        if (archived.count !== 1) throw new ConflictAppError("This expense was already changed. Refresh and try again.");
        await recordAudit({
            organizationId,
            actorMemberId: member.id,
            entityType: "Expense",
            entityId: expenseId,
            action: "archive",
            after: { isArchived: true },
        }, tx);
        return tx.expense.findFirstOrThrow({ where: { id: expenseId, organizationId } });
    });
}

function isExpenseStatus(value: string): value is ExpenseStatus {
    return Object.values(ExpenseStatus).includes(value as ExpenseStatus);
}

function isExpenseCategory(value: string): value is ExpenseCategory {
    return Object.values(ExpenseCategory).includes(value as ExpenseCategory);
}

export interface ExpenseExportRow {
    id: string;
    title: string;
    amount: number;
    category: string;
    paymentMode: string;
    status: string;
    requestedAt: Date;
    notes: string | null;
    eventTitle: string | null;
    requestedBy: string | null;
}

export interface ExpenseExportSummary {
    totalAmount: number;
    count: number;
    byStatus: { status: string; amount: number; count: number }[];
    byCategory: { category: string; amount: number; count: number }[];
}

export interface ExpenseExportData {
    rows: ExpenseExportRow[];
    summary: ExpenseExportSummary;
}

/**
 * Fetch every non-archived expense matching the active filters (ignores pagination)
 * so CSV/PDF exports capture the full filtered dataset.
 * Gated by "finance:read".
 */
export async function getExpensesForExport(organizationId: string, query: Partial<PageQuery> = {}): Promise<ExpenseExportData> {
    await requirePermission(organizationId, "finance:read");

    const tenantPrisma = getTenantPrisma(organizationId);

    const where: Prisma.ExpenseWhereInput = {
        isArchived: false,
        ...(query.status && isExpenseStatus(query.status) ? { status: query.status } : {}),
        ...(query.category && isExpenseCategory(query.category) ? { category: query.category } : {}),
        ...(query.search ? {
            OR: [
                { title: { contains: query.search, mode: "insensitive" } },
                { notes: { contains: query.search, mode: "insensitive" } },
            ],
        } : {}),
        ...(query.dateFrom || query.dateTo ? {
            requestedAt: {
                ...(query.dateFrom ? { gte: query.dateFrom } : {}),
                ...(query.dateTo ? { lte: query.dateTo } : {}),
            },
        } : {}),
    };

    const expenses = await tenantPrisma.expense.findMany({
        where,
        include: {
            addedBy: { select: { user: { select: { name: true } } } },
            event: { select: { title: true } },
            corrections: { where: { status: "APPROVED" }, select: { amountDelta: true, status: true } },
        },
        orderBy: { requestedAt: "desc" },
    });

    const rows: ExpenseExportRow[] = expenses.map((e) => ({
        id: e.id,
        title: e.title,
        amount: Number(adjustedExpenseAmount(e)),
        category: e.category.replace("_", " "),
        paymentMode: e.paymentMode.replace("_", " "),
        status: e.status,
        requestedAt: e.requestedAt,
        notes: e.notes || null,
        eventTitle: e.event?.title || null,
        requestedBy: e.addedBy?.user?.name || null,
    }));

    const statusMap = new Map<string, { amount: number; count: number }>();
    const categoryMap = new Map<string, { amount: number; count: number }>();
    let totalAmount = 0;

    for (const r of rows) {
        totalAmount += r.amount;
        const st = statusMap.get(r.status) || { amount: 0, count: 0 };
        st.amount += r.amount;
        st.count += 1;
        statusMap.set(r.status, st);
        const cat = categoryMap.get(r.category) || { amount: 0, count: 0 };
        cat.amount += r.amount;
        cat.count += 1;
        categoryMap.set(r.category, cat);
    }

    const statusBreakdown = Array.from(statusMap.entries()).map(([status, v]) => ({
        status,
        amount: v.amount,
        count: v.count,
    }));
    const categoryBreakdown = Array.from(categoryMap.entries()).map(([category, v]) => ({
        category,
        amount: v.amount,
        count: v.count,
    }));

    return {
        rows,
        summary: {
            totalAmount,
            count: rows.length,
            byStatus: statusBreakdown,
            byCategory: categoryBreakdown,
        },
    };
}
