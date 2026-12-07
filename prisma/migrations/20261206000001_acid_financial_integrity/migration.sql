-- ACID and financial-integrity hardening.
-- This migration deliberately stops when historical rows violate a new invariant.
-- It never rewrites, deletes, or "repairs" historical financial data silently.

CREATE TYPE "ExpenseCorrectionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "OutboxEventType" AS ENUM ('INVITATION_EMAIL');
CREATE TYPE "OutboxEventStatus" AS ENUM ('PENDING', 'PROCESSING', 'DELIVERED', 'FAILED');

-- Fail safely before constraints are added. Operators must investigate and make
-- any historical repair through an explicitly reviewed migration or runbook.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Donation" WHERE "amount" <= 0) THEN
    RAISE EXCEPTION 'Cannot add financial integrity constraints: Donation contains a non-positive amount.';
  END IF;
  IF EXISTS (SELECT 1 FROM "Expense" WHERE "amount" <= 0) THEN
    RAISE EXCEPTION 'Cannot add financial integrity constraints: Expense contains a non-positive amount.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Expense"
    WHERE ("status" = 'PENDING' AND ("approvedById" IS NOT NULL OR "approvedAt" IS NOT NULL OR "rejectedAt" IS NOT NULL OR "processedAt" IS NOT NULL))
       OR ("status" = 'APPROVED' AND ("approvedById" IS NULL OR "approvedAt" IS NULL OR "rejectedAt" IS NOT NULL OR "processedAt" IS NULL))
       OR ("status" = 'REJECTED' AND ("approvedById" IS NULL OR "approvedAt" IS NOT NULL OR "rejectedAt" IS NULL OR "processedAt" IS NULL))
  ) THEN
    RAISE EXCEPTION 'Cannot add financial integrity constraints: Expense contains an invalid approval state.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Donation" d JOIN "Event" e ON e."id" = d."eventId"
    WHERE d."eventId" IS NOT NULL AND e."organizationId" <> d."organizationId"
  ) THEN
    RAISE EXCEPTION 'Cannot add tenant integrity constraints: Donation references an event from another organization.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Expense" e JOIN "Event" event ON event."id" = e."eventId"
    WHERE e."eventId" IS NOT NULL AND event."organizationId" <> e."organizationId"
  ) THEN
    RAISE EXCEPTION 'Cannot add tenant integrity constraints: Expense references an event from another organization.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "ExpenseReceipt" r JOIN "Expense" e ON e."id" = r."expenseId"
    WHERE e."organizationId" <> r."organizationId"
  ) THEN
    RAISE EXCEPTION 'Cannot add tenant integrity constraints: ExpenseReceipt references an expense from another organization.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Donation" d JOIN "OrganizationMember" m ON m."id" = d."addedById"
    WHERE d."addedById" IS NOT NULL AND m."organizationId" <> d."organizationId"
  ) OR EXISTS (
    SELECT 1 FROM "Donation" d JOIN "OrganizationMember" m ON m."id" = d."archivedById"
    WHERE d."archivedById" IS NOT NULL AND m."organizationId" <> d."organizationId"
  ) OR EXISTS (
    SELECT 1 FROM "Expense" e JOIN "OrganizationMember" m ON m."id" = e."addedById"
    WHERE m."organizationId" <> e."organizationId"
  ) OR EXISTS (
    SELECT 1 FROM "Expense" e JOIN "OrganizationMember" m ON m."id" = e."approvedById"
    WHERE e."approvedById" IS NOT NULL AND m."organizationId" <> e."organizationId"
  ) OR EXISTS (
    SELECT 1 FROM "Expense" e JOIN "OrganizationMember" m ON m."id" = e."archivedById"
    WHERE e."archivedById" IS NOT NULL AND m."organizationId" <> e."organizationId"
  ) OR EXISTS (
    SELECT 1 FROM "AuditLog" a JOIN "OrganizationMember" m ON m."id" = a."actorMemberId"
    WHERE a."actorMemberId" IS NOT NULL AND m."organizationId" <> a."organizationId"
  ) THEN
    RAISE EXCEPTION 'Cannot add tenant integrity constraints: a financial actor or audit actor belongs to another organization.';
  END IF;
END $$;

ALTER TABLE "Donation"
  ADD CONSTRAINT "Donation_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "Expense"
  ADD CONSTRAINT "Expense_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "Expense_valid_processing_state" CHECK (
    ("status" = 'PENDING' AND "approvedById" IS NULL AND "approvedAt" IS NULL AND "rejectedAt" IS NULL AND "processedAt" IS NULL)
    OR ("status" = 'APPROVED' AND "approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL AND "rejectedAt" IS NULL AND "processedAt" IS NOT NULL)
    OR ("status" = 'REJECTED' AND "approvedById" IS NOT NULL AND "approvedAt" IS NULL AND "rejectedAt" IS NOT NULL AND "processedAt" IS NOT NULL)
  );

CREATE UNIQUE INDEX "Expense_id_organizationId_key" ON "Expense"("id", "organizationId");

-- Composite FKs defend tenant ownership even if a future application path omits
-- an organization filter. Existing single-column FKs retain their current
-- deletion behaviour; these constraints only add same-tenant validation.
ALTER TABLE "Donation"
  ADD CONSTRAINT "Donation_eventId_organizationId_fkey"
  FOREIGN KEY ("eventId", "organizationId") REFERENCES "Event"("id", "organizationId");
ALTER TABLE "Donation"
  ADD CONSTRAINT "Donation_addedById_organizationId_fkey"
  FOREIGN KEY ("addedById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId");
ALTER TABLE "Donation"
  ADD CONSTRAINT "Donation_archivedById_organizationId_fkey"
  FOREIGN KEY ("archivedById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId");
ALTER TABLE "Expense"
  ADD CONSTRAINT "Expense_eventId_organizationId_fkey"
  FOREIGN KEY ("eventId", "organizationId") REFERENCES "Event"("id", "organizationId");
ALTER TABLE "Expense"
  ADD CONSTRAINT "Expense_addedById_organizationId_fkey"
  FOREIGN KEY ("addedById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId");
ALTER TABLE "Expense"
  ADD CONSTRAINT "Expense_approvedById_organizationId_fkey"
  FOREIGN KEY ("approvedById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId");
ALTER TABLE "Expense"
  ADD CONSTRAINT "Expense_archivedById_organizationId_fkey"
  FOREIGN KEY ("archivedById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId");
ALTER TABLE "ExpenseReceipt"
  ADD CONSTRAINT "ExpenseReceipt_expenseId_organizationId_fkey"
  FOREIGN KEY ("expenseId", "organizationId") REFERENCES "Expense"("id", "organizationId");
ALTER TABLE "ExpenseReceipt"
  ADD CONSTRAINT "ExpenseReceipt_uploadedById_organizationId_fkey"
  FOREIGN KEY ("uploadedById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId");
ALTER TABLE "ExpenseReceipt"
  ADD CONSTRAINT "ExpenseReceipt_deletedById_organizationId_fkey"
  FOREIGN KEY ("deletedById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId");
ALTER TABLE "OrganizationInvitation"
  ADD CONSTRAINT "OrganizationInvitation_eventId_organizationId_fkey"
  FOREIGN KEY ("eventId", "organizationId") REFERENCES "Event"("id", "organizationId");
ALTER TABLE "OrganizationInvitation"
  ADD CONSTRAINT "OrganizationInvitation_invitedById_organizationId_fkey"
  FOREIGN KEY ("invitedById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId");
ALTER TABLE "AuditLog"
  ADD CONSTRAINT "AuditLog_actorMemberId_organizationId_fkey"
  FOREIGN KEY ("actorMemberId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId");

CREATE TABLE "ExpenseCorrection" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "expenseId" TEXT NOT NULL,
  "amountDelta" DECIMAL(12,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "ExpenseCorrectionStatus" NOT NULL DEFAULT 'PENDING',
  "requestedById" TEXT NOT NULL,
  "approvedById" TEXT,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "approvedAt" TIMESTAMP(3),
  "rejectedAt" TIMESTAMP(3),
  "processedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ExpenseCorrection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ExpenseCorrection_amount_delta_nonzero" CHECK ("amountDelta" <> 0),
  CONSTRAINT "ExpenseCorrection_valid_processing_state" CHECK (
    ("status" = 'PENDING' AND "approvedById" IS NULL AND "approvedAt" IS NULL AND "rejectedAt" IS NULL AND "processedAt" IS NULL)
    OR ("status" = 'APPROVED' AND "approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL AND "rejectedAt" IS NULL AND "processedAt" IS NOT NULL)
    OR ("status" = 'REJECTED' AND "approvedById" IS NOT NULL AND "approvedAt" IS NULL AND "rejectedAt" IS NOT NULL AND "processedAt" IS NOT NULL)
  )
);
CREATE INDEX "ExpenseCorrection_organizationId_status_idx" ON "ExpenseCorrection"("organizationId", "status");
CREATE INDEX "ExpenseCorrection_expenseId_status_idx" ON "ExpenseCorrection"("expenseId", "status");
ALTER TABLE "ExpenseCorrection"
  ADD CONSTRAINT "ExpenseCorrection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE,
  ADD CONSTRAINT "ExpenseCorrection_expenseId_organizationId_fkey" FOREIGN KEY ("expenseId", "organizationId") REFERENCES "Expense"("id", "organizationId") ON DELETE RESTRICT,
  ADD CONSTRAINT "ExpenseCorrection_requestedById_organizationId_fkey" FOREIGN KEY ("requestedById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT,
  ADD CONSTRAINT "ExpenseCorrection_approvedById_organizationId_fkey" FOREIGN KEY ("approvedById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT;

CREATE TABLE "OutboxEvent" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "type" "OutboxEventType" NOT NULL,
  "payload" JSONB NOT NULL,
  "status" "OutboxEventStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "claimedAt" TIMESTAMP(3),
  "processedAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OutboxEvent_attempts_nonnegative" CHECK ("attempts" >= 0)
);
CREATE INDEX "OutboxEvent_status_availableAt_idx" ON "OutboxEvent"("status", "availableAt");
CREATE INDEX "OutboxEvent_organizationId_createdAt_idx" ON "OutboxEvent"("organizationId", "createdAt");
ALTER TABLE "OutboxEvent"
  ADD CONSTRAINT "OutboxEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE;

-- Financial and audit history is append-only. Corrections, rather than edits,
-- adjust approved spending. These triggers also make accidental raw-SQL changes
-- fail fast for the application database role.
CREATE OR REPLACE FUNCTION "prevent_approved_expense_mutation"()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD."status" = 'APPROVED' THEN
    RAISE EXCEPTION 'Approved expenses are immutable; create an approved correction or reversal instead.';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "Expense_prevent_approved_mutation"
  BEFORE UPDATE OR DELETE ON "Expense"
  FOR EACH ROW EXECUTE FUNCTION "prevent_approved_expense_mutation"();

CREATE OR REPLACE FUNCTION "prevent_processed_correction_mutation"()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'Expense corrections are append-only and cannot be changed after processing.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ExpenseCorrection_prevent_processed_mutation"
  BEFORE UPDATE OR DELETE ON "ExpenseCorrection"
  FOR EACH ROW EXECUTE FUNCTION "prevent_processed_correction_mutation"();

CREATE OR REPLACE FUNCTION "prevent_audit_log_mutation"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'AuditLog is append-only.';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "AuditLog_prevent_mutation"
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION "prevent_audit_log_mutation"();
