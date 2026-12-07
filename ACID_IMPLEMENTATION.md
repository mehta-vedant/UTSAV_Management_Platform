# UTSAV ACID and financial-integrity implementation

## Evidence-based assessment

UTSAV is a Next.js modular monolith backed by PostgreSQL and Prisma. PostgreSQL provides ACID guarantees **for work performed in a committed database transaction**. This change makes the critical database workflows transactional and adds database constraints. It does not claim that every external system, deployment, or disaster-recovery process is proven ACID-compliant.

## Before this change

- Donation and expense creation used an idempotency record, but earlier versions could split a financial write, audit entry, and completed idempotency result.
- Approval/rejection updated an expense before its audit write.
- An approved expense could be edited or archived.
- Invitation acceptance read, created membership, and marked the invitation accepted in separate writes, allowing a revocation race.
- Invitation email delivery happened in the request path rather than through a durable queue.
- Tenant equality for some event, member, receipt, and invitation relationships was application-enforced only.

## What changed

### Atomicity

- `src/lib/idempotency.ts` executes idempotency reservation, financial creation, audit creation, and completed result persistence in one Prisma transaction.
- `src/modules/finance/expense.service.ts` commits an approval/rejection and its audit entry in the same transaction. Updates and archives also write their audit in the same transaction.
- `src/modules/finance/donation.service.ts` performs donation update/archive and audit writes transactionally.
- `src/modules/finance/receipt.service.ts` makes receipt start, confirmation, failure marking, and AI-suggestion application pair their state change with an audit write. S3 inspection/upload remains outside the transaction by design.
- `src/modules/core/invitation.service.ts` consumes the invitation, creates/restores the membership, assigns an event where applicable, and records an audit event in one serializable transaction.

Example: a donation retry cannot leave an inserted donation without its audit record or completed idempotency result. If audit insertion throws, the transaction rolls back all of those writes.

### Consistency and tenant integrity

`prisma/migrations/20261206000001_acid_financial_integrity/migration.sql`:

- rejects non-positive donation/expense amounts and invalid approval-state combinations;
- adds composite foreign keys for donation/event/member, expense/event/member, receipt/expense/member, and invitation/event/member tenant relationships;
- stops rather than silently repairing inconsistent historical data;
- makes `AuditLog` append-only with a database trigger;
- prevents mutation/deletion of approved expenses at the database boundary;
- adds append-only `ExpenseCorrection` records. An approved correction is a signed amount delta; the original expense is not edited.

Financial views use the approved correction delta through `adjustedExpenseAmount()` and `getApprovedExpenseLedger()` in `src/modules/finance/expense-correction.service.ts`. Core financial overview, public overview, organization/event financial summaries, transparency, and reports use this ledger value.

### Isolation

- Expense approvals use `UPDATE ... WHERE status = PENDING`; one concurrent requester changes the row, and the other receives a conflict.
- `acceptInvitation()` uses `Serializable` isolation and bounded retries in `src/lib/transaction.ts`. Its conditional invitation consume means acceptance and revocation cannot both win.
- Serializable isolation is intentionally limited to invitation acceptance, which has a multi-row race. Ordinary conditional financial transitions use short transactions at the database default isolation level.

### Durability and external effects

`OutboxEvent` is a PostgreSQL-backed transactional outbox. `inviteMember()` inserts the invitation and an `INVITATION_EMAIL` event in the same transaction. `processOutboxBatch()` in `src/modules/core/outbox.service.ts` claims events, records attempts, retries with bounded backoff, and records delivery/failure after the SES call.

This is **at-least-once** delivery: a process failure after SES accepts a message but before the database marks it delivered may result in a retry. The invitation token is safe to reuse and acceptance is idempotent. Exactly-once delivery to an email provider is not claimed.

Committed PostgreSQL data is durable only under appropriate operational controls: WAL must remain enabled, the database must acknowledge commits, backups/PITR must be configured by the deployment operator, and restores must be tested. Application code alone cannot prove those conditions.

## Restore-drill checklist

1. Confirm the intended recovery point and obtain approval before any restore.
2. Restore a production backup to an isolated database; never test destructive recovery against production.
3. Apply the target migrations and verify migration history.
4. Check counts and sampled tenant relationships for `Donation`, `Expense`, `ExpenseCorrection`, `ExpenseReceipt`, `OrganizationInvitation`, `AuditLog`, and `OutboxEvent`.
5. Reconcile approved spending as `approved expense amount + approved correction deltas`.
6. Verify a historical audit record cannot be updated/deleted by the application role.
7. Verify a duplicate idempotency key returns its original entity ID.
8. Process a non-production outbox event and confirm retry/delivery status changes.
9. Record recovery time, recovery-point gap, issues, and follow-up actions.

## Interview-ready explanation

> “UTSAV uses PostgreSQL transactions for financially coupled writes. For a donation, the idempotency key, donation row, audit record, and completed idempotency result commit together or roll back together. Constraints enforce positive money values and tenant ownership. A conditional update prevents two treasurers from approving one pending expense. Approved expenses are immutable; corrections are separate, approved, append-only signed deltas. For email, PostgreSQL cannot roll back SES, so we write an outbox event in the same transaction and deliver it later with retries. PostgreSQL gives the transaction guarantee; WAL, backups, point-in-time recovery, and restore drills are the operational durability layer.”

## Remaining limitations

- The local development environment used for this implementation has no `DATABASE_URL`; the migration preflight and real PostgreSQL concurrency integration tests must run against a disposable PostgreSQL database before deployment.
- The outbox processor needs a protected scheduler/worker invocation in the deployed environment.
- S3 objects and SES messages cannot participate in a PostgreSQL transaction. Receipt handling uses explicit state transitions and compensation, not a distributed transaction.
- Prisma timestamps in this existing schema are `TIMESTAMP(3)` rather than `TIMESTAMPTZ`; changing them safely is a separate, data-reviewed migration.
