import type { Logger } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { getLocalDate, getLocalTime } from '@iconicedu/utils';
import {
  DUE_SOON_DAYS,
  planCardExpiryReminder,
  planFamilyReminders,
  type ReminderDocument,
} from './billing-reminders';
import { enqueueBillingNotice } from './billing-notice-event';

type Db = Pick<PrismaClient, '$queryRaw' | '$transaction'>;

interface ReminderRow {
  id: string;
  orgId: string;
  accountId: string;
  familyId: string;
  currency: string;
  dueDate: Date;
  outstanding: bigint;
  billingTimezone: string;
  gracePeriodDays: number;
  autopay: boolean;
}

/**
 * TASK-017 and TASK-025: due-soon, due-today, past-due and autopay-tomorrow
 * reminders, one per family account for each event and day, covering every
 * open top-up and bill due by then with a single **Pay all due** link. Only
 * documents with money still outstanding are read, so reminders stop as soon
 * as an item is paid. The dedupe key is per account, event and local date.
 */
export async function sendCombinedPaymentReminders(
  prisma: Db,
  logger: Pick<Logger, 'error'>,
  now = new Date(),
) {
  const rows = await prisma.$queryRaw<ReminderRow[]>`
    select document.id, document.org_id as "orgId", account.id as "accountId",
           account.family_id as "familyId", document.currency,
           document.due_date as "dueDate",
           (document.total_due_minor - coalesce((
             select sum(item.applied_minor) from public.family_payment_items item
              where item.document_id = document.id and item.applied_minor is not null
           ), 0))::bigint as outstanding,
           setting.billing_timezone as "billingTimezone",
           setting.grace_period_days as "gracePeriodDays",
           exists (
             select 1 from public.family_payment_methods method
              where method.billing_account_id = account.id and method.status = 'active'
                and method.autopay_consented_at is not null
           ) as autopay
      from public.billing_documents document
      join public.family_billing_accounts account on account.id = document.billing_account_id
      join lateral (
        select billing_timezone, grace_period_days from public.org_billing_settings
         where org_id = document.org_id and effective_from <= ${now}::date
         order by effective_from desc limit 1
      ) setting on true
     where document.status = 'issued' and document.kind <> 'credit_note'
       and document.total_due_minor > 0
       and document.due_date between ${now}::date - (setting.grace_period_days + 2)
                                 and ${now}::date + ${DUE_SOON_DAYS + 2}::int
     order by account.id, document.due_date, document.id
     limit 2000
  `;
  const accounts = new Map<string, ReminderRow[]>();
  for (const row of rows)
    accounts.set(row.accountId, [...(accounts.get(row.accountId) ?? []), row]);

  let sent = 0;
  for (const [accountId, documents] of accounts) {
    const first = documents[0]!;
    const iso = now.toISOString();
    const today = getLocalDate(iso, first.billingTimezone);
    const localTime = getLocalTime(iso, first.billingTimezone);
    if (!today || !localTime) continue;
    const reminders = planFamilyReminders({
      today,
      localTime,
      gracePeriodDays: first.gracePeriodDays,
      autopay: first.autopay,
      documents: documents.map(
        (row): ReminderDocument => ({
          id: row.id,
          dueDate: row.dueDate.toISOString().slice(0, 10),
          outstandingMinor: Number(row.outstanding),
        }),
      ),
    });
    for (const reminder of reminders) {
      try {
        const written = await prisma.$transaction((tx) =>
          enqueueBillingNotice(tx, {
            orgId: first.orgId,
            familyId: first.familyId,
            verb: reminder.verb,
            dedupeKey: `billing_notice:family:${accountId}:${reminder.key}`,
            amountMinor: reminder.amountMinor,
            currency: first.currency,
            documentIds: reminder.documentIds,
            documentId:
              reminder.documentIds.length === 1 ? reminder.documentIds[0] : null,
            dueDate: reminder.dueDate,
          }),
        );
        if (written) sent += 1;
      } catch (error) {
        logger.error(`Reminder for account ${accountId} failed: ${String(error)}`);
      }
    }
  }
  return sent;
}

/**
 * REQ-015 (TASK-013): tells the guardians who manage billing when the saved
 * card autopay uses expires this month or next, once per card for each of the
 * two months. Card expiry comes from Stripe when the card is saved.
 */
export async function sendCardExpiryReminders(
  prisma: Db,
  logger: Pick<Logger, 'error'>,
  now = new Date(),
) {
  const cards = await prisma.$queryRaw<
    Array<{
      id: string;
      orgId: string;
      familyId: string;
      currency: string;
      last4: string | null;
      expMonth: number | null;
      expYear: number | null;
      billingTimezone: string | null;
    }>
  >`
    select method.id, method.org_id as "orgId", account.family_id as "familyId",
           method.currency, method.card_last4 as last4,
           method.card_exp_month as "expMonth", method.card_exp_year as "expYear",
           (select billing_timezone from public.org_billing_settings setting
             where setting.org_id = method.org_id and setting.effective_from <= ${now}::date
             order by setting.effective_from desc limit 1) as "billingTimezone"
      from public.family_payment_methods method
      join public.family_billing_accounts account on account.id = method.billing_account_id
     where method.status = 'active' and method.autopay_consented_at is not null
       and method.card_exp_year is not null and method.card_exp_month is not null
       and make_date(method.card_exp_year, method.card_exp_month, 1)
           <= (${now}::date + interval '2 months')
       and make_date(method.card_exp_year, method.card_exp_month, 1)
           >= date_trunc('month', ${now}::date - interval '1 day')
     limit 1000
  `;
  let sent = 0;
  for (const card of cards) {
    const iso = now.toISOString();
    const timezone = card.billingTimezone ?? 'UTC';
    const today = getLocalDate(iso, timezone);
    const localTime = getLocalTime(iso, timezone);
    if (!today || !localTime) continue;
    const plan = planCardExpiryReminder({
      today,
      localTime,
      expMonth: card.expMonth,
      expYear: card.expYear,
    });
    if (!plan) continue;
    try {
      const written = await prisma.$transaction((tx) =>
        enqueueBillingNotice(tx, {
          orgId: card.orgId,
          familyId: card.familyId,
          verb: 'billing.card.expiring',
          dedupeKey: `billing_notice:card_expiring:${card.id}:${plan.key}`,
          amountMinor: null,
          currency: card.currency,
          cardLast4: card.last4,
          cardExpiry: plan.expiry,
        }),
      );
      if (written) sent += 1;
    } catch (error) {
      logger.error(`Card expiry reminder for ${card.id} failed: ${String(error)}`);
    }
  }
  return sent;
}
