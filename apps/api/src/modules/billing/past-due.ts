import type { Prisma } from '@prisma/client';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

/** How long a staff approval lets a past-due family book pay-after again (TASK-023). */
export const PAST_DUE_APPROVAL_DAYS = 7;

export interface FamilyPastDue {
  currency: string;
  pastDueMinor: number;
  /** YYYY-MM-DD */
  oldestDueDate: string;
}

/**
 * Top-ups and bills still unpaid after their due date, per currency, for a
 * family (TASK-017, TASK-023). "Today" is the date in the organization's
 * billing timezone, so a bill due today is not yet past due.
 */
export async function readFamilyPastDue(
  db: Db,
  orgId: string,
  familyId: string,
): Promise<FamilyPastDue[]> {
  const rows = await db.$queryRaw<
    Array<{ currency: string; pastDue: bigint; oldestDueDate: string }>
  >`
    with today as (
      select coalesce((
        select (now() at time zone billing_timezone)::date from public.org_billing_settings
         where org_id = ${orgId}::uuid and effective_from <= current_date
         order by effective_from desc limit 1
      ), current_date) as day
    ), open_document as (
      select document.currency, document.due_date,
             document.total_due_minor - coalesce((
               select sum(item.applied_minor) from public.family_payment_items item
                where item.document_id = document.id and item.applied_minor is not null
             ), 0) as outstanding
        from public.billing_documents document
        join public.family_billing_accounts account on account.id = document.billing_account_id
       where document.org_id = ${orgId}::uuid and account.family_id = ${familyId}::uuid
         and document.status = 'issued' and document.kind <> 'credit_note'
         and document.due_date < (select day from today)
    )
    select currency, sum(outstanding)::bigint as "pastDue",
           to_char(min(due_date), 'YYYY-MM-DD') as "oldestDueDate"
      from open_document where outstanding > 0
     group by currency
  `;
  return rows.map((row) => ({
    currency: row.currency,
    pastDueMinor: Number(row.pastDue),
    oldestDueDate: row.oldestDueDate,
  }));
}

/** Whether staff approved pay-after bookings for this family recently. */
export async function hasPastDueApproval(db: Db, orgId: string, familyId: string) {
  const [row] = await db.$queryRaw<Array<{ id: string }>>`
    select id from public.audit_events
     where org_id = ${orgId}::uuid and target_id = ${familyId}
       and action = 'billing.pay_after_past_due_approved'
       and occurred_at > now() - make_interval(days => ${PAST_DUE_APPROVAL_DAYS}::int)
     limit 1
  `;
  return Boolean(row);
}

/**
 * Records the guardian's pay-after booking for staff approval, once per hold.
 * Called in the confirmation transaction, which then refuses the booking with
 * `past_due_needs_approval`, so the record is written and committed by the
 * caller before it throws.
 */
export async function requestPastDueApproval(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string;
    holdId: string;
    familyId: string;
    guardianAccountId: string;
    termsVersion: string;
    pastDue: FamilyPastDue[];
  },
) {
  const [existing] = await tx.$queryRaw<Array<{ id: string }>>`
    select id from public.audit_events
     where org_id = ${input.orgId}::uuid and target_id = ${input.holdId}
       and action = 'billing.pay_after_approval_requested'
     limit 1
  `;
  if (existing) return existing.id;
  const first = input.pastDue[0]!;
  const event = await recordBillingAudit(tx, {
    orgId: input.orgId,
    actorKind: 'guardian',
    actorId: input.guardianAccountId,
    action: 'pay_after_approval_requested',
    targetId: input.holdId,
    reason: 'Pay-after booking from a family with a past-due balance',
    requestSource: 'booking-api',
    beforeValues: {},
    afterValues: {
      familyId: input.familyId,
      guardianAccountId: input.guardianAccountId,
      termsVersion: input.termsVersion,
      currency: first.currency,
      pastDueMinor: first.pastDueMinor,
      oldestDueDate: first.oldestDueDate,
    },
  });
  return event.id;
}
