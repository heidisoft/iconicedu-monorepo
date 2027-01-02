import type { Prisma } from '@prisma/client';
import {
  allocationOrderFor,
  applyLines,
  emptyBalances,
  LEDGER_BUCKETS,
  outflowOf,
  planAllocations,
  planLedgerLines,
  planReversalLines,
  type Allocation,
  type AllocationSource,
  type LedgerBalances,
  type LedgerBucket,
  type LedgerLine,
  type LedgerOperation,
  type LessonReservation,
} from './credit-ledger';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

type Tx = Prisma.TransactionClient;

export interface LedgerActor {
  kind: 'staff' | 'guardian' | 'tutor' | 'system' | 'stripe';
  id: string | null;
}

export interface LessonRef {
  enrollmentId: string;
  occurrenceKey: Date;
  learnerProfileId: string;
  classroomId?: string | null;
}

interface PostingCommon {
  orgId: string;
  billingAccountId: string;
  operationKey: string;
  actor: LedgerActor;
  reason?: string;
  externalReference?: string;
  requestSource?: string;
  /**
   * Draw the outflow only from this funded posting. A refund names the
   * purchase it returns money to, so each Stripe refund matches its payment.
   */
  allocateFrom?: string;
}

export type PostingInput =
  | (PostingCommon & { operation: LedgerOperation; lesson?: LessonRef })
  | (PostingCommon & { reversesPostingId: string });

export type PostingResult =
  | { status: 'posted'; postingId: string; lines: LedgerLine[] }
  | { status: 'duplicate'; postingId: string };

function toSafeNumber(value: bigint | number | null | undefined) {
  const result = Number(value ?? 0);
  if (!Number.isSafeInteger(result)) throw new RangeError('Ledger amount out of range');
  return result;
}

function isBucket(value: string): value is LedgerBucket {
  return (LEDGER_BUCKETS as readonly string[]).includes(value);
}

/** Returns the family's account for a currency, creating it on first use. */
export async function ensureBillingAccount(
  tx: Tx,
  input: { orgId: string; familyId: string; currency: string },
) {
  await tx.familyBillingAccount.createMany({ data: [input], skipDuplicates: true });
  return tx.familyBillingAccount.findUniqueOrThrow({
    where: { orgId_familyId_currency: input },
    select: { id: true, currency: true },
  });
}

export async function readBalances(tx: Pick<Tx, '$queryRaw'>, billingAccountId: string) {
  const rows = await tx.$queryRaw<Array<{ bucket: string; total: bigint }>>`
    select bucket, sum(amount)::bigint as total from public.billing_ledger_lines
     where billing_account_id = ${billingAccountId}::uuid group by bucket
  `;
  const balances = emptyBalances();
  for (const row of rows)
    if (isBucket(row.bucket)) balances[row.bucket] = toSafeNumber(row.total);
  return balances;
}

/** Credit currently reserved for one lesson, from every posting that names it. */
export async function readLessonReservation(
  tx: Pick<Tx, '$queryRaw'>,
  input: {
    orgId: string;
    billingAccountId: string;
    enrollmentId: string;
    occurrenceKey: Date;
  },
): Promise<LessonReservation> {
  const [row] = await tx.$queryRaw<Array<{ paid: bigint | null; promo: bigint | null }>>`
    select sum(line.amount) filter (where line.bucket = 'paid_reserved')::bigint as paid,
           sum(line.amount) filter (where line.bucket = 'promo_reserved')::bigint as promo
      from public.billing_ledger_postings posting
      join public.billing_ledger_lines line on line.posting_id = posting.id
     where posting.org_id = ${input.orgId}::uuid
       and posting.billing_account_id = ${input.billingAccountId}::uuid
       and posting.enrollment_id = ${input.enrollmentId}::uuid
       and posting.occurrence_key = ${input.occurrenceKey}
  `;
  return { paidMinor: toSafeNumber(row?.paid), promoMinor: toSafeNumber(row?.promo) };
}

export async function readAllocationSources(tx: Tx, billingAccountId: string) {
  const rows = await tx.$queryRaw<
    Array<{
      postingId: string;
      credit: 'paid' | 'promo';
      remaining: bigint;
      createdAt: Date;
    }>
  >`
    select posting.id as "postingId",
           case when funded.bucket = 'paid_available' then 'paid' else 'promo' end as credit,
           (funded.amount - coalesce(allocated.total, 0))::bigint as remaining,
           posting.created_at as "createdAt"
      from public.billing_ledger_postings posting
      join lateral (
        select bucket, sum(amount) as amount from public.billing_ledger_lines
         where posting_id = posting.id and bucket in ('paid_available', 'promo_available') and amount > 0
         group by bucket
      ) funded on true
      left join lateral (
        select sum(amount) as total from public.billing_credit_allocations
         where source_posting_id = posting.id
      ) allocated on true
     where posting.billing_account_id = ${billingAccountId}::uuid
       and posting.entry_type in ('purchase', 'promotional_grant', 'staff_adjustment')
       and funded.amount - coalesce(allocated.total, 0) > 0
  `;
  return rows.map<AllocationSource>((row) => ({
    postingId: row.postingId,
    credit: row.credit,
    remainingMinor: toSafeNumber(row.remaining),
    createdAt: row.createdAt,
  }));
}

async function insertPosting(
  tx: Tx,
  input: PostingCommon & {
    entryType: string;
    reversesPostingId?: string;
    lesson?: LessonRef;
  },
  lines: LedgerLine[],
  allocations: Allocation[],
  currency: string,
) {
  const posting = await tx.billingLedgerPosting.create({
    data: {
      orgId: input.orgId,
      billingAccountId: input.billingAccountId,
      operationKey: input.operationKey,
      entryType: input.entryType,
      reversesPostingId: input.reversesPostingId,
      enrollmentId: input.lesson?.enrollmentId,
      occurrenceKey: input.lesson?.occurrenceKey,
      learnerProfileId: input.lesson?.learnerProfileId,
      classroomId: input.lesson?.classroomId ?? undefined,
      externalReference: input.externalReference?.trim() || undefined,
      actorKind: input.actor.kind,
      actorId: input.actor.id,
      reason: input.reason?.trim() || undefined,
    },
    select: { id: true },
  });
  await tx.billingLedgerLine.createMany({
    data: lines.map((line) => ({
      orgId: input.orgId,
      postingId: posting.id,
      billingAccountId: input.billingAccountId,
      currency,
      bucket: line.bucket,
      amount: BigInt(line.amount),
    })),
  });
  if (allocations.length) {
    await tx.billingCreditAllocation.createMany({
      data: allocations.map((allocation) => ({
        orgId: input.orgId,
        billingAccountId: input.billingAccountId,
        sourcePostingId: allocation.sourcePostingId,
        targetPostingId: posting.id,
        amount: BigInt(allocation.amount),
      })),
    });
  }
  return posting.id;
}

/**
 * Posts one ledger operation inside the caller's transaction. The account row
 * is locked first so concurrent writers see each other's balances, and the
 * operation key makes retries and replayed events a no-op (CON-003).
 */
export async function postLedgerOperation(
  tx: Tx,
  input: PostingInput,
): Promise<PostingResult> {
  const [account] = await tx.$queryRaw<Array<{ id: string; currency: string }>>`
    select id, currency from public.family_billing_accounts
     where org_id = ${input.orgId}::uuid and id = ${input.billingAccountId}::uuid
     for update
  `;
  if (!account) throw new RangeError('Billing account not found in this organization');

  const existing = await tx.billingLedgerPosting.findUnique({
    where: {
      orgId_operationKey: { orgId: input.orgId, operationKey: input.operationKey },
    },
    select: { id: true, billingAccountId: true },
  });
  if (existing) {
    if (existing.billingAccountId !== input.billingAccountId) {
      throw new RangeError('Operation key already used for another billing account');
    }
    return { status: 'duplicate', postingId: existing.id };
  }

  const balances: LedgerBalances = await readBalances(tx, input.billingAccountId);

  if ('reversesPostingId' in input) {
    const original = await tx.billingLedgerPosting.findFirst({
      where: {
        orgId: input.orgId,
        id: input.reversesPostingId,
        billingAccountId: input.billingAccountId,
      },
      select: {
        id: true,
        entryType: true,
        enrollmentId: true,
        occurrenceKey: true,
        learnerProfileId: true,
        classroomId: true,
      },
    });
    if (!original) throw new RangeError('Posting to reverse not found');
    const originalLines = await tx.billingLedgerLine.findMany({
      where: { postingId: original.id },
      select: { bucket: true, amount: true },
    });
    const lines = planReversalLines(
      originalLines.map((line) => {
        if (!isBucket(line.bucket)) throw new RangeError('Unknown ledger bucket');
        return { bucket: line.bucket, amount: toSafeNumber(line.amount) };
      }),
    );
    const priorAllocations = await tx.billingCreditAllocation.findMany({
      where: { targetPostingId: original.id },
      select: { sourcePostingId: true, amount: true },
    });
    // Undo the original's trace; reversing a funding posting consumes that source itself.
    const allocations: Allocation[] = priorAllocations.length
      ? priorAllocations.map((allocation) => ({
          sourcePostingId: allocation.sourcePostingId,
          amount: -toSafeNumber(allocation.amount),
        }))
      : (() => {
          const outflow = outflowOf(lines);
          const amount = outflow.paid + outflow.promo;
          return amount ? [{ sourcePostingId: original.id, amount }] : [];
        })();
    const lesson =
      original.enrollmentId && original.occurrenceKey && original.learnerProfileId
        ? {
            enrollmentId: original.enrollmentId,
            occurrenceKey: original.occurrenceKey,
            learnerProfileId: original.learnerProfileId,
            classroomId: original.classroomId,
          }
        : undefined;
    const postingId = await insertPosting(
      tx,
      { ...input, entryType: 'reversal', lesson },
      lines,
      allocations,
      account.currency,
    );
    await auditPosting(tx, input, postingId, 'reversal', balances, lines);
    return { status: 'posted', postingId, lines };
  }

  const { operation, lesson } = input;
  if (
    (operation.type === 'reservation' ||
      operation.type === 'release' ||
      operation.type === 'use') &&
    !lesson
  ) {
    throw new RangeError('Lesson credit operations must name their lesson');
  }
  const reserved =
    lesson && (operation.type === 'release' || operation.type === 'use')
      ? await readLessonReservation(tx, {
          orgId: input.orgId,
          billingAccountId: input.billingAccountId,
          enrollmentId: lesson.enrollmentId,
          occurrenceKey: lesson.occurrenceKey,
        })
      : undefined;
  const lines = planLedgerLines(operation, balances, reserved);
  const outflow = outflowOf(lines);
  const allocations =
    outflow.paid || outflow.promo
      ? planAllocations(
          (await readAllocationSources(tx, input.billingAccountId)).filter(
            (source) => !input.allocateFrom || source.postingId === input.allocateFrom,
          ),
          outflow,
          allocationOrderFor(operation.type),
        )
      : [];
  const postingId = await insertPosting(
    tx,
    { ...input, entryType: operation.type, lesson },
    lines,
    allocations,
    account.currency,
  );
  await auditPosting(tx, input, postingId, operation.type, balances, lines);
  return { status: 'posted', postingId, lines };
}

/** Ledger changes are audited within the posting transaction (REQ-024). */
async function auditPosting(
  tx: Tx,
  input: PostingCommon,
  postingId: string,
  entryType: string,
  balances: LedgerBalances,
  lines: LedgerLine[],
) {
  const reason = input.reason?.trim();
  if (input.actor.kind === 'staff' && (!input.actor.id || !reason)) {
    throw new RangeError('Staff ledger changes require an actor and a reason');
  }
  await recordBillingAudit(tx, {
    orgId: input.orgId,
    actorKind: input.actor.kind,
    actorId: input.actor.id,
    action: `ledger_${entryType}_posted`,
    targetId: postingId,
    reason: reason || `Ledger ${entryType.replace(/_/g, ' ')} posted`,
    requestSource: input.requestSource ?? 'billing-api',
    beforeValues: { balances },
    afterValues: {
      billingAccountId: input.billingAccountId,
      operationKey: input.operationKey,
      balances: applyLines(balances, lines),
      lines: lines.map((line) => ({ bucket: line.bucket, amount: line.amount })),
    },
  });
}
