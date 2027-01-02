import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { getLocalDate, toUtcFromLocal } from '@iconicedu/utils';
import type {
  BillingDocumentDetailVM,
  BillingExceptionQueueVM,
  BillingExceptionVM,
  BillingOverviewTotalsVM,
  BillingOverviewVM,
  BillingReportKind,
  BillingReportVM,
  PayoutsVM,
  ReceivedPaymentMethod,
  ReceivedPaymentsVM,
  ReceivedPaymentVM,
  ResendBillingDocumentResultVM,
  StaffFamilyDetailVM,
  StaffFamilyFilter,
  StaffFamilySearchVM,
} from '@iconicedu/shared-types';
import { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { addDays, monthStart } from './billing-documents-plan';
import { readDocumentDetail } from './billing-documents.service';
import { enqueueBillingNotice } from './billing-notice-event';
import { billingDocumentFileName, renderBillingDocumentPdf } from './billing-pdf';
import {
  ageBucket,
  monthRange,
  nextBillingDates,
  refundExceptions,
  stripePaymentUrl,
  toMajor,
  summarizePayout,
  type LedgerPaymentRef,
} from './billing-staff-area';
import { UNPLACED_CREDIT_REFUND_DAYS } from './credit-refund-plan';
import { FamilyBillingService } from './family-billing.service';
import { billingScope, requireBillingStaff } from './require-billing-staff';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import { academyTotals, chargeInAcademy } from './academy-currency-figures';
import { academyCurrencyOf } from './family-currency';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, '$queryRaw'>;

const DAY_MS = 86_400_000;
const LIST_LIMIT = 500;

interface OrgBilling {
  timezone: string;
  today: string;
  noticeWindowDays: number;
  completionCutoffDays: number;
  configured: boolean;
}

const METHOD_LABEL: Record<ReceivedPaymentMethod, string> = {
  online_checkout: 'Online checkout',
  saved_card: 'Saved card (autopay or auto-reload)',
  booking_checkout: 'Booking checkout',
  recorded_external: 'Recorded (cash or transfer)',
};

const SWITCH_LABEL = { lesson_credit: 'lesson credit', pay_after: 'pay after lessons' };

function methodOf(provider: string, origin: string): ReceivedPaymentMethod {
  if (origin === 'staff_record' || provider === 'manual') return 'recorded_external';
  return origin === 'autopay' || origin === 'auto_reload'
    ? 'saved_card'
    : 'online_checkout';
}

const num = (value: bigint | number | null | undefined) => Number(value ?? 0);
const isoDate = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;

/**
 * The staff billing area (§1.3): overview, payments received, payouts to bank,
 * family search and detail, the one exception queue, reports with CSV, and
 * document PDF and resend (TASK-009, TASK-019, TASK-024, TASK-035). Every
 * method checks billing permission and reads only the caller's organization.
 */
@Injectable()
export class BillingStaffAreaService {
  private readonly logger = new Logger(BillingStaffAreaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripePaymentProvider,
    private readonly familyBilling: FamilyBillingService,
  ) {}

  // --- Overview -------------------------------------------------------------

  async overview(
    authUserId: string,
    orgId: string,
    now = new Date(),
  ): Promise<BillingOverviewVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const org = await this.orgBilling(orgId, now);
    const month = org.today.slice(0, 7);
    const { from, to } = this.instantRange(monthRange(month), org.timezone);

    const [collected, outstanding, credit, refunds, queue] = await Promise.all([
      this.prisma.$queryRaw<Array<{ currency: string; total: bigint }>>`
        select currency, sum(amount)::bigint as total from (
          select payment.currency, payment.amount_minor as amount
            from public.family_payments payment
           where payment.org_id = ${orgId}::uuid and payment.status = 'paid'
             and payment.paid_at >= ${from} and payment.paid_at < ${to}
          union all
          select attempt.currency, attempt.amount_minor
            from public.booking_checkout_attempts attempt
           where attempt.org_id = ${orgId}::uuid and attempt.payment_verified_at >= ${from}
             and attempt.payment_verified_at < ${to}
        ) paid group by currency`,
      this.outstandingRows(this.prisma, orgId),
      this.prisma.$queryRaw<Array<{ currency: string; total: bigint }>>`
        select line.currency, sum(line.amount)::bigint as total
          from public.billing_ledger_lines line
          join public.family_billing_accounts account on account.id = line.billing_account_id
         where account.org_id = ${orgId}::uuid
           and line.bucket in ('paid_available', 'promo_available')
         group by line.currency`,
      this.prisma.$queryRaw<Array<{ currency: string; total: bigint; count: bigint }>>`
        select currency, sum(amount_minor)::bigint as total, count(*)::bigint as count
          from public.credit_refund_requests
         where org_id = ${orgId}::uuid and status in ('requested', 'approved')
         group by currency`,
      this.buildQueue(orgId, org, now),
    ]);

    const totals = new Map<string, BillingOverviewTotalsVM>();
    const totalsFor = (currency: string) => {
      const existing = totals.get(currency);
      if (existing) return existing;
      const created: BillingOverviewTotalsVM = {
        currency,
        collectedMinor: 0,
        dueMinor: 0,
        pastDueMinor: 0,
        unusedCreditMinor: 0,
        refundsPendingMinor: 0,
      };
      totals.set(currency, created);
      return created;
    };
    for (const row of collected) totalsFor(row.currency).collectedMinor = num(row.total);
    for (const row of outstanding) {
      const entry = totalsFor(row.currency);
      if (row.dueDate < org.today) entry.pastDueMinor += num(row.outstanding);
      else entry.dueMinor += num(row.outstanding);
    }
    for (const row of credit) totalsFor(row.currency).unusedCreditMinor = num(row.total);
    for (const row of refunds)
      totalsFor(row.currency).refundsPendingMinor = num(row.total);

    const next = org.configured ? nextBillingDates(org.today, org) : null;
    const lessonsInAcademy = await this.lessonsInAcademy(orgId, monthRange(month), now);
    return {
      month,
      billingTimezone: org.timezone,
      totals: [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
      ...(lessonsInAcademy ? { lessonsInAcademy } : {}),
      refundsPendingCount: refunds.reduce((sum, row) => sum + num(row.count), 0),
      openExceptionCount: queue.length,
      nextStatementDate: next?.nextStatementDate ?? null,
      nextTopUpDate: next?.nextTopUpDate ?? null,
    };
  }

  /**
   * ADR-035 phase 3b: the billable lessons of a date range in the academy
   * currency; undefined when every one was billed in it.
   */
  private async lessonsInAcademy(
    orgId: string,
    dates: { from: string; to: string },
    now: Date,
  ) {
    const academy = await academyCurrencyOf(this.prisma, orgId, now);
    if (!academy) return undefined;
    const rows = await this.prisma.$queryRaw<
      Array<{
        currency: string;
        price: bigint;
        margin: bigint;
        marginAcademy: bigint | null;
        monthRate: string | null;
        quoteRate: string | null;
      }>
    >`
      select charge.currency, charge.family_price_minor as price, charge.margin_minor as margin,
             charge.margin_academy_minor as "marginAcademy", fx.rate::text as "monthRate",
             charge.pricing -> 'academyFx' ->> 'rate' as "quoteRate"
        from (
          select distinct on (enrollment_id, occurrence_key) *
            from public.lesson_charges
           where org_id = ${orgId}::uuid
             and billing_date >= ${dates.from}::date and billing_date < ${dates.to}::date
           order by enrollment_id, occurrence_key, version desc
        ) charge
        left join public.tutor_pay_fx_rates fx on fx.id = charge.academy_fx_rate_id
       where charge.outcome = 'billable'`;
    if (!rows.some((row) => row.currency !== academy)) return undefined;
    return academyTotals(
      rows.map((row) => ({
        currency: row.currency,
        familyPriceMinor: num(row.price),
        marginMinor: num(row.margin),
        marginAcademyMinor: row.marginAcademy === null ? null : num(row.marginAcademy),
        monthRate: row.monthRate,
        quoteRate: row.quoteRate,
      })),
      academy,
    );
  }

  // --- Payments received ------------------------------------------------------

  async paymentsReceived(
    authUserId: string,
    orgId: string,
    range: { from?: string; to?: string; familyId?: string },
    now = new Date(),
  ): Promise<ReceivedPaymentsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const org = await this.orgBilling(orgId, now);
    const dates = this.dateRange(range, org);
    return {
      ...dates,
      payments: await this.readPayments(orgId, {
        ...this.instantRange(dates, org.timezone),
        familyId: range.familyId ?? null,
      }),
    };
  }

  private async readPayments(
    orgId: string,
    filter: { from: Date | null; to: Date | null; familyId: string | null },
  ): Promise<ReceivedPaymentVM[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        source: 'family_payment' | 'booking_checkout';
        paidAt: Date;
        familyId: string | null;
        familyName: string | null;
        provider: string;
        origin: string;
        currency: string;
        amountMinor: bigint;
        unappliedMinor: bigint;
        externalReference: string | null;
        stripeAccountId: string | null;
        stripePaymentIntentId: string | null;
        bookingDescription: string | null;
      }>
    >`
      select * from (
        select payment.id, 'family_payment' as source, payment.paid_at as "paidAt",
               account.family_id as "familyId", family.display_name as "familyName",
               payment.provider, payment.origin, payment.currency,
               payment.amount_minor as "amountMinor", payment.unapplied_minor as "unappliedMinor",
               payment.external_reference as "externalReference",
               payment.stripe_account_id as "stripeAccountId",
               payment.stripe_payment_intent_id as "stripePaymentIntentId",
               null::text as "bookingDescription"
          from public.family_payments payment
          join public.family_billing_accounts account on account.id = payment.billing_account_id
          left join public.families family on family.org_id = account.org_id and family.id = account.family_id
         where payment.org_id = ${orgId}::uuid and payment.status = 'paid'
        union all
        select attempt.id, 'booking_checkout', attempt.payment_verified_at,
               hold.billing_family_id, family.display_name, 'stripe', 'booking',
               attempt.currency, attempt.amount_minor, 0::bigint, null,
               attempt.stripe_account_id, attempt.stripe_payment_intent_id,
               concat_ws(', ', coalesce(nullif(learner.display_name, ''), learner.first_name),
                         case attempt.settlement_outcome when 'credit_only' then 'kept as credit' end)
          from public.booking_checkout_attempts attempt
          join public.booking_holds hold on hold.org_id = attempt.org_id and hold.id = attempt.hold_id
          left join public.families family on family.org_id = hold.org_id and family.id = hold.billing_family_id
          left join public.profiles learner on learner.id = hold.learner_profile_id
         where attempt.org_id = ${orgId}::uuid and attempt.payment_verified_at is not null
      ) paid
      where (${filter.from}::timestamptz is null or "paidAt" >= ${filter.from}::timestamptz)
        and (${filter.to}::timestamptz is null or "paidAt" < ${filter.to}::timestamptz)
        and (${filter.familyId}::uuid is null or "familyId" = ${filter.familyId}::uuid)
      order by "paidAt" desc
      limit ${LIST_LIMIT}::int
    `;
    const paymentIds = rows
      .filter((row) => row.source === 'family_payment')
      .map((row) => row.id);
    const items = paymentIds.length
      ? await this.prisma.$queryRaw<
          Array<{
            paymentId: string;
            kind: 'document' | 'owed_lesson' | 'credit';
            documentKind: string | null;
            documentNumber: bigint | null;
            periodMonth: Date | null;
            lessonDate: Date | null;
            learner: string | null;
            quotedMinor: bigint;
            appliedMinor: bigint | null;
          }>
        >`
          select item.payment_id as "paymentId", item.item_kind as kind,
                 document.kind as "documentKind", document.number as "documentNumber",
                 document.period_month as "periodMonth", charge.billing_date as "lessonDate",
                 coalesce(nullif(learner.display_name, ''), learner.first_name) as learner,
                 item.quoted_minor as "quotedMinor", item.applied_minor as "appliedMinor"
            from public.family_payment_items item
            left join public.billing_documents document on document.id = item.document_id
            left join public.lesson_charges charge on charge.id = item.lesson_charge_id
            left join public.profiles learner on learner.id = charge.learner_profile_id
           where item.org_id = ${orgId}::uuid and item.payment_id = any(${paymentIds}::uuid[])
           order by item.payment_id, item.position`
      : [];
    return rows.map((row) => {
      const method: ReceivedPaymentMethod =
        row.source === 'booking_checkout'
          ? 'booking_checkout'
          : methodOf(row.provider, row.origin);
      return {
        id: row.id,
        source: row.source,
        paidAt: row.paidAt.toISOString(),
        familyId: row.familyId,
        familyName: row.familyName,
        method,
        currency: row.currency,
        amountMinor: num(row.amountMinor),
        unappliedMinor: num(row.unappliedMinor),
        externalReference: row.externalReference,
        stripePaymentIntentId: row.stripePaymentIntentId,
        stripeUrl: stripePaymentUrl(row.stripeAccountId, row.stripePaymentIntentId),
        splits:
          row.source === 'booking_checkout'
            ? [
                {
                  kind: 'booking' as const,
                  description: `New booking${row.bookingDescription ? ` (${row.bookingDescription})` : ''}`,
                  quotedMinor: num(row.amountMinor),
                  appliedMinor: num(row.amountMinor),
                },
              ]
            : items
                .filter((item) => item.paymentId === row.id)
                .map((item) => ({
                  kind: item.kind,
                  description:
                    item.kind === 'document'
                      ? `${(item.documentKind ?? 'document').replace(/_/g, ' ')}${item.documentNumber !== null ? ` #${item.documentNumber}` : ''}${item.periodMonth ? ` (${item.periodMonth.toISOString().slice(0, 7)})` : ''}`
                      : item.kind === 'owed_lesson'
                        ? `${item.learner ? `${item.learner}: ` : ''}lesson on ${isoDate(item.lessonDate)}`
                        : 'Credit',
                  quotedMinor: num(item.quotedMinor),
                  appliedMinor:
                    item.appliedMinor === null ? null : num(item.appliedMinor),
                })),
      };
    });
  }

  // --- Payouts to bank --------------------------------------------------------

  async payouts(
    authUserId: string,
    orgId: string,
    month: string | undefined,
    now = new Date(),
  ): Promise<PayoutsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const org = await this.orgBilling(orgId, now);
    const chosen = month ?? org.today.slice(0, 7);
    const [provider] = await this.prisma.$queryRaw<Array<{ accountId: string | null }>>`
      select external_account_id as "accountId" from public.org_payment_providers
       where org_id = ${orgId}::uuid and provider = 'stripe'`;
    const accountId = provider?.accountId ?? null;
    const gateway = this.stripe.gateway;
    if (!accountId || !gateway?.listPayouts)
      return { month: chosen, connected: false, error: null, payouts: [] };
    // Payout arrival dates are calendar dates; read the month in UTC.
    const range = monthRange(chosen);
    let payouts;
    try {
      payouts = await gateway.listPayouts({
        accountId,
        from: new Date(`${range.from}T00:00:00Z`),
        to: new Date(`${range.to}T00:00:00Z`),
      });
    } catch (error) {
      this.logger.warn(`Payouts for org ${orgId} could not be read: ${String(error)}`);
      return {
        month: chosen,
        connected: true,
        error: 'Stripe payouts could not be read. Try again shortly.',
        payouts: [],
      };
    }
    const paymentIds = payouts.flatMap((payout) =>
      payout.transactions.flatMap((row) =>
        row.type === 'payment' && row.sourceId ? [row.sourceId] : [],
      ),
    );
    const refundIds = payouts.flatMap((payout) =>
      payout.transactions.flatMap((row) =>
        row.type === 'refund' && row.sourceId ? [row.sourceId] : [],
      ),
    );
    const ledger = await this.payoutLedger(orgId, accountId, paymentIds, refundIds);
    return {
      month: chosen,
      connected: true,
      error: null,
      payouts: payouts.map((payout) => summarizePayout(payout, ledger, accountId)),
    };
  }

  private async payoutLedger(
    orgId: string,
    accountId: string,
    paymentIds: string[],
    refundIds: string[],
  ) {
    const payments = new Map<string, LedgerPaymentRef>();
    const refunds = new Map<string, LedgerPaymentRef>();
    if (paymentIds.length) {
      const rows = await this.prisma.$queryRaw<
        Array<{ id: string; amount: bigint; familyName: string | null }>
      >`
        select payment.stripe_payment_intent_id as id, payment.amount_minor as amount,
               family.display_name as "familyName"
          from public.family_payments payment
          join public.family_billing_accounts account on account.id = payment.billing_account_id
          left join public.families family on family.org_id = account.org_id and family.id = account.family_id
         where payment.org_id = ${orgId}::uuid and payment.stripe_account_id = ${accountId}
           and payment.status = 'paid' and payment.stripe_payment_intent_id = any(${paymentIds}::text[])
        union all
        select attempt.stripe_payment_intent_id, attempt.amount_minor, family.display_name
          from public.booking_checkout_attempts attempt
          join public.booking_holds hold on hold.org_id = attempt.org_id and hold.id = attempt.hold_id
          left join public.families family on family.org_id = hold.org_id and family.id = hold.billing_family_id
         where attempt.org_id = ${orgId}::uuid and attempt.stripe_account_id = ${accountId}
           and attempt.payment_verified_at is not null
           and attempt.stripe_payment_intent_id = any(${paymentIds}::text[])`;
      for (const row of rows)
        payments.set(row.id, {
          amountMinor: num(row.amount),
          familyName: row.familyName,
        });
    }
    if (refundIds.length) {
      const rows = await this.prisma.$queryRaw<
        Array<{ id: string; amount: bigint; familyName: string | null }>
      >`
        select portion.provider_refund_id as id, portion.amount_minor as amount,
               family.display_name as "familyName"
          from public.credit_refund_portions portion
          join public.family_billing_accounts account on account.id = portion.billing_account_id
          left join public.families family on family.org_id = account.org_id and family.id = account.family_id
         where portion.org_id = ${orgId}::uuid and portion.provider_refund_id = any(${refundIds}::text[])`;
      for (const row of rows)
        refunds.set(row.id, { amountMinor: num(row.amount), familyName: row.familyName });
    }
    return { payments, refunds };
  }

  // --- Families ---------------------------------------------------------------

  async searchFamilies(
    authUserId: string,
    orgId: string,
    query: { q?: string; filter?: StaffFamilyFilter },
    now = new Date(),
  ): Promise<StaffFamilySearchVM> {
    // Everyone from the role, or the families a team gives billing on (ADR-037).
    const families = await billingScope(authUserId, orgId, 'family');
    const org = await this.orgBilling(orgId, now);
    const pattern = query.q?.trim()
      ? `%${query.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      : null;
    const rows = await this.prisma.$queryRaw<
      Array<{
        familyId: string;
        familyName: string;
        learnerNames: string[] | null;
        topUpDue: boolean;
        pastDue: boolean;
        refundRequested: boolean;
        disputed: boolean;
        reconciliation: boolean;
      }>
    >`
      with billed as (
        select distinct family_id from public.family_billing_accounts where org_id = ${orgId}::uuid
        union
        select distinct billing_family_id from public.tutoring_enrollments where org_id = ${orgId}::uuid
      ), open_docs as (
        select account.family_id, document.kind, document.due_date
          from public.billing_documents document
          join public.family_billing_accounts account on account.id = document.billing_account_id
         where document.org_id = ${orgId}::uuid and document.status = 'issued'
           and document.kind <> 'credit_note'
           and document.total_due_minor > coalesce((select sum(item.applied_minor)
                 from public.family_payment_items item where item.document_id = document.id), 0)
      ), flags as (
        select family.id as "familyId", family.display_name as "familyName",
          (select array_agg(distinct coalesce(nullif(learner.display_name, ''), learner.first_name))
             from public.tutoring_enrollments enrollment
             join public.profiles learner on learner.id = enrollment.learner_profile_id
            where enrollment.org_id = family.org_id and enrollment.billing_family_id = family.id
              and enrollment.status <> 'withdrawn') as "learnerNames",
          exists (select 1 from open_docs d where d.family_id = family.id
                   and d.kind in ('credit_top_up', 'catch_up_top_up')
                   and d.due_date >= ${org.today}::date) as "topUpDue",
          exists (select 1 from open_docs d where d.family_id = family.id
                   and d.due_date < ${org.today}::date) as "pastDue",
          exists (select 1 from public.credit_refund_requests request
                    join public.family_billing_accounts account on account.id = request.billing_account_id
                   where request.org_id = family.org_id and account.family_id = family.id
                     and request.status in ('requested', 'approved')) as "refundRequested",
          exists (select 1 from public.lesson_billing_states state
                    join public.tutoring_enrollments enrollment
                      on enrollment.org_id = state.org_id and enrollment.id = state.enrollment_id
                   where state.org_id = family.org_id and enrollment.billing_family_id = family.id
                     and state.status = 'on_hold') as disputed,
          (exists (select 1 from public.family_payments payment
                     join public.family_billing_accounts account on account.id = payment.billing_account_id
                    where payment.org_id = family.org_id and account.family_id = family.id
                      and payment.status = 'paid' and payment.reconciled_at is null
                      and (payment.settled_at is null or payment.unapplied_minor > 0
                           or payment.unreserved_lesson_count > 0))
           or exists (select 1 from public.booking_checkout_attempts attempt
                        join public.booking_holds hold on hold.org_id = attempt.org_id and hold.id = attempt.hold_id
                       where attempt.org_id = family.org_id and hold.billing_family_id = family.id
                         and attempt.payment_verified_at is not null
                         and (attempt.settled_at is null or attempt.unreserved_lesson_count > 0))) as reconciliation
          from public.families family
          join billed on billed.family_id = family.id
         where family.org_id = ${orgId}::uuid and family.deleted_at is null
           and (${families}::uuid[] is null or family.id = any(${families}::uuid[]))
           and (${pattern}::text is null or family.display_name ilike ${pattern}
                or exists (select 1 from public.tutoring_enrollments enrollment
                             join public.profiles learner on learner.id = enrollment.learner_profile_id
                            where enrollment.org_id = family.org_id and enrollment.billing_family_id = family.id
                              and (learner.display_name ilike ${pattern} or learner.first_name ilike ${pattern})))
      )
      select * from flags
       where (${query.filter ?? null}::text is null
          or (${query.filter ?? null} = 'top_up_due' and "topUpDue")
          or (${query.filter ?? null} = 'past_due' and "pastDue")
          or (${query.filter ?? null} = 'refund_requested' and "refundRequested")
          or (${query.filter ?? null} = 'disputed' and disputed)
          or (${query.filter ?? null} = 'reconciliation_needed' and reconciliation))
       order by "familyName"
       limit 100
    `;
    return {
      families: rows.map((row) => ({
        familyId: row.familyId,
        familyName: row.familyName,
        learnerNames: (row.learnerNames ?? []).filter(Boolean).sort(),
        flags: [
          ...(row.topUpDue ? (['top_up_due'] as const) : []),
          ...(row.pastDue ? (['past_due'] as const) : []),
          ...(row.refundRequested ? (['refund_requested'] as const) : []),
          ...(row.disputed ? (['disputed'] as const) : []),
          ...(row.reconciliation ? (['reconciliation_needed'] as const) : []),
        ],
      })),
    };
  }

  async familyDetail(
    authUserId: string,
    orgId: string,
    familyId: string,
  ): Promise<StaffFamilyDetailVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view', { familyId });
    const [family] = await this.prisma.$queryRaw<Array<{ name: string }>>`
      select display_name as name from public.families
       where org_id = ${orgId}::uuid and id = ${familyId}::uuid and deleted_at is null`;
    if (!family) throw new NotFoundException('Family not found');

    const [classrooms, optionHistory, ledger, documentIds, refunds, summary, payments] =
      await Promise.all([
        this.prisma.$queryRaw<
          Array<{
            enrollmentId: string;
            classroomTitle: string | null;
            learnerId: string;
            learnerName: string | null;
            tutorName: string | null;
            paymentOption: 'lesson_credit' | 'pay_after';
            status: string;
            billingStartDate: Date | null;
            lessonCounts: Record<string, number> | null;
          }>
        >`
        select enrollment.id as "enrollmentId", space.title as "classroomTitle",
               enrollment.learner_profile_id as "learnerId",
               coalesce(nullif(learner.display_name, ''), learner.first_name) as "learnerName",
               coalesce(nullif(tutor.display_name, ''), tutor.first_name) as "tutorName",
               enrollment.payment_option as "paymentOption", enrollment.status,
               enrollment.billing_start_date as "billingStartDate",
               (select jsonb_object_agg(status, total) from (
                  select state.status, count(*)::int as total from public.lesson_billing_states state
                   where state.org_id = enrollment.org_id and state.enrollment_id = enrollment.id
                   group by state.status) counts) as "lessonCounts"
          from public.tutoring_enrollments enrollment
          left join public.learning_spaces space on space.id = enrollment.classroom_id
          left join public.profiles learner on learner.id = enrollment.learner_profile_id
          left join public.profiles tutor on tutor.id = enrollment.tutor_profile_id
         where enrollment.org_id = ${orgId}::uuid and enrollment.billing_family_id = ${familyId}::uuid
         order by enrollment.created_at`,
        this.prisma.$queryRaw<
          Array<{
            changeId: string;
            enrollmentId: string;
            classroomTitle: string | null;
            fromOption: 'lesson_credit' | 'pay_after';
            toOption: 'lesson_credit' | 'pay_after';
            effectiveFrom: string;
            reason: string;
            releasedCreditMinor: bigint;
            createdAt: Date;
          }>
        >`
        select change.id as "changeId", change.enrollment_id as "enrollmentId",
               space.title as "classroomTitle", change.from_option as "fromOption",
               change.to_option as "toOption",
               to_char(change.effective_from, 'YYYY-MM-DD') as "effectiveFrom", change.reason,
               change.released_credit_minor as "releasedCreditMinor", change.created_at as "createdAt"
          from public.tutoring_payment_option_changes change
          join public.tutoring_enrollments enrollment
            on enrollment.org_id = change.org_id and enrollment.id = change.enrollment_id
          left join public.learning_spaces space on space.id = enrollment.classroom_id
         where change.org_id = ${orgId}::uuid and enrollment.billing_family_id = ${familyId}::uuid
         order by change.effective_from desc, change.created_at desc`,
        this.prisma.$queryRaw<
          Array<{
            postingId: string;
            createdAt: Date;
            currency: string;
            entryType: string;
            available: bigint | null;
            reserved: bigint | null;
            lessonAt: Date | null;
            reason: string | null;
            externalReference: string | null;
            actorKind: string;
          }>
        >`
        select posting.id as "postingId", posting.created_at as "createdAt", account.currency,
               posting.entry_type as "entryType",
               sum(line.amount) filter (where line.bucket in ('paid_available', 'promo_available'))::bigint as available,
               sum(line.amount) filter (where line.bucket in ('paid_reserved', 'promo_reserved'))::bigint as reserved,
               posting.occurrence_key as "lessonAt", posting.reason,
               posting.external_reference as "externalReference", posting.actor_kind as "actorKind"
          from public.billing_ledger_postings posting
          join public.family_billing_accounts account on account.id = posting.billing_account_id
          left join public.billing_ledger_lines line on line.posting_id = posting.id
         where posting.org_id = ${orgId}::uuid and account.family_id = ${familyId}::uuid
         group by posting.id, account.currency
         order by posting.created_at desc, posting.id
         limit 200`,
        this.prisma.$queryRaw<Array<{ id: string }>>`
        select document.id from public.billing_documents document
          join public.family_billing_accounts account on account.id = document.billing_account_id
         where document.org_id = ${orgId}::uuid and account.family_id = ${familyId}::uuid
         order by document.created_at desc limit 24`,
        this.prisma.$queryRaw<
          Array<{
            id: string;
            status: string;
            origin: string;
            currency: string;
            amountMinor: bigint;
            createdAt: Date;
            sendBy: Date | null;
            completedAt: Date | null;
          }>
        >`
        select request.id, request.status, request.origin, request.currency,
               request.amount_minor as "amountMinor", request.created_at as "createdAt",
               request.send_by as "sendBy", request.completed_at as "completedAt"
          from public.credit_refund_requests request
          join public.family_billing_accounts account on account.id = request.billing_account_id
         where request.org_id = ${orgId}::uuid and account.family_id = ${familyId}::uuid
         order by request.created_at desc limit 100`,
        this.familyBilling.summaryForStaff(authUserId, orgId, familyId),
        this.readPayments(orgId, { from: null, to: null, familyId }),
      ]);
    const documents: BillingDocumentDetailVM[] = [];
    for (const { id } of documentIds)
      documents.push(await readDocumentDetail(this.prisma, orgId, id));

    const learners = new Map<string, string | null>();
    for (const row of classrooms) learners.set(row.learnerId, row.learnerName);
    return {
      familyId,
      familyName: family.name,
      learners: [...learners].map(([profileId, name]) => ({ profileId, name })),
      classrooms: classrooms.map(({ learnerId: _learnerId, ...row }) => ({
        ...row,
        billingStartDate: isoDate(row.billingStartDate),
        lessonCounts: row.lessonCounts ?? {},
      })),
      optionHistory: optionHistory.map((row) => ({
        ...row,
        releasedCreditMinor: num(row.releasedCreditMinor),
        createdAt: row.createdAt.toISOString(),
      })),
      ledger: ledger.map((row) => ({
        postingId: row.postingId,
        createdAt: row.createdAt.toISOString(),
        currency: row.currency,
        entryType: row.entryType,
        availableDeltaMinor: num(row.available),
        reservedDeltaMinor: num(row.reserved),
        lessonAt: row.lessonAt?.toISOString() ?? null,
        reason: row.reason,
        externalReference: row.externalReference,
        actorKind: row.actorKind,
      })),
      documents,
      payments,
      refunds: refunds.map((row) => ({
        ...row,
        amountMinor: num(row.amountMinor),
        createdAt: row.createdAt.toISOString(),
        sendBy: row.sendBy?.toISOString() ?? null,
        completedAt: row.completedAt?.toISOString() ?? null,
      })),
      summary,
    };
  }

  // --- Exception queue ----------------------------------------------------------

  async exceptionQueue(
    authUserId: string,
    orgId: string,
    now = new Date(),
  ): Promise<BillingExceptionQueueVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const exceptions = await this.buildQueue(
      orgId,
      await this.orgBilling(orgId, now),
      now,
    );
    const counts: BillingExceptionQueueVM['counts'] = {};
    for (const item of exceptions) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
    return { exceptions, counts };
  }

  /**
   * TASK-024: every unresolved billing exception in one list, oldest first.
   * Each stays until its outcome is recorded: a payment reconciled or settled,
   * a difference resolved, a refund decided and sent, a bill paid or voided,
   * or a switch's effective date reached.
   */
  private async buildQueue(
    orgId: string,
    org: OrgBilling,
    now: Date,
  ): Promise<BillingExceptionVM[]> {
    const db = this.prisma;
    const [checkouts, payments, differences, refunds, portions, documents, switches] =
      await Promise.all([
        db.$queryRaw<
          Array<{
            id: string;
            familyId: string | null;
            familyName: string | null;
            currency: string;
            amountMinor: bigint;
            verifiedAt: Date;
            settledAt: Date | null;
            outcome: string | null;
            unreserved: number;
            lastError: string | null;
            learner: string | null;
            refundRequested: boolean;
          }>
        >`
        select attempt.id, hold.billing_family_id as "familyId", family.display_name as "familyName",
               attempt.currency, attempt.amount_minor as "amountMinor",
               attempt.payment_verified_at as "verifiedAt", attempt.settled_at as "settledAt",
               attempt.settlement_outcome as outcome, attempt.unreserved_lesson_count as unreserved,
               attempt.settlement_last_error as "lastError",
               coalesce(nullif(learner.display_name, ''), learner.first_name) as learner,
               exists (select 1 from public.credit_refund_requests request
                        where request.booking_checkout_attempt_id = attempt.id) as "refundRequested"
          from public.booking_checkout_attempts attempt
          join public.booking_holds hold on hold.org_id = attempt.org_id and hold.id = attempt.hold_id
          left join public.families family on family.org_id = hold.org_id and family.id = hold.billing_family_id
          left join public.profiles learner on learner.id = hold.learner_profile_id
         where attempt.org_id = ${orgId}::uuid and attempt.payment_verified_at is not null
           and (attempt.settled_at is null or attempt.unreserved_lesson_count > 0
                or attempt.settlement_outcome = 'credit_only')
         order by attempt.payment_verified_at limit 200`,
        db.$queryRaw<
          Array<{
            id: string;
            familyId: string;
            familyName: string | null;
            currency: string;
            amountMinor: bigint;
            unappliedMinor: bigint;
            unreserved: number;
            paidAt: Date | null;
            settledAt: Date | null;
            lastError: string | null;
          }>
        >`
        select payment.id, account.family_id as "familyId", family.display_name as "familyName",
               payment.currency, payment.amount_minor as "amountMinor",
               payment.unapplied_minor as "unappliedMinor",
               payment.unreserved_lesson_count as unreserved, payment.paid_at as "paidAt",
               payment.settled_at as "settledAt", payment.settlement_last_error as "lastError"
          from public.family_payments payment
          join public.family_billing_accounts account on account.id = payment.billing_account_id
          left join public.families family on family.org_id = account.org_id and family.id = account.family_id
         where payment.org_id = ${orgId}::uuid and payment.status = 'paid'
           and payment.reconciled_at is null
           and (payment.settled_at is null or payment.unapplied_minor > 0
                or payment.unreserved_lesson_count > 0)
         order by payment.paid_at limit 200`,
        db.$queryRaw<
          Array<{
            id: string;
            kind: string;
            objectKind: string;
            providerObjectId: string;
            providerAmount: bigint | null;
            ledgerAmount: bigint | null;
            currency: string;
            occurredAt: Date;
          }>
        >`
        select id, kind, object_kind as "objectKind", provider_object_id as "providerObjectId",
               provider_amount_minor as "providerAmount", ledger_amount_minor as "ledgerAmount",
               currency, occurred_at as "occurredAt"
          from public.billing_reconciliation_differences
         where org_id = ${orgId}::uuid and resolved_at is null
         order by occurred_at limit 200`,
        db.$queryRaw<
          Array<{
            id: string;
            status: string;
            familyId: string;
            familyName: string | null;
            currency: string;
            amountMinor: bigint;
            createdAt: Date;
            sendBy: Date | null;
          }>
        >`
        select request.id, request.status, account.family_id as "familyId",
               family.display_name as "familyName", request.currency,
               request.amount_minor as "amountMinor", request.created_at as "createdAt",
               request.send_by as "sendBy"
          from public.credit_refund_requests request
          join public.family_billing_accounts account on account.id = request.billing_account_id
          left join public.families family on family.org_id = account.org_id and family.id = account.family_id
         where request.org_id = ${orgId}::uuid and request.status in ('requested', 'approved')
         order by request.created_at limit 200`,
        db.$queryRaw<
          Array<{
            id: string;
            requestId: string;
            status: string;
            failureReason: string | null;
            amountMinor: bigint;
          }>
        >`
        select portion.id, portion.request_id as "requestId", portion.status,
               portion.failure_reason as "failureReason", portion.amount_minor as "amountMinor"
          from public.credit_refund_portions portion
          join public.credit_refund_requests request
            on request.org_id = portion.org_id and request.id = portion.request_id
         where portion.org_id = ${orgId}::uuid and request.status = 'approved'`,
        this.outstandingRows(db, orgId),
        db.$queryRaw<
          Array<{
            id: string;
            enrollmentId: string;
            familyId: string;
            familyName: string | null;
            classroomTitle: string | null;
            learner: string | null;
            fromOption: 'lesson_credit' | 'pay_after';
            toOption: 'lesson_credit' | 'pay_after';
            effectiveFrom: string;
            createdAt: Date;
          }>
        >`
        select change.id, change.enrollment_id as "enrollmentId",
               enrollment.billing_family_id as "familyId", family.display_name as "familyName",
               space.title as "classroomTitle",
               coalesce(nullif(learner.display_name, ''), learner.first_name) as learner,
               change.from_option as "fromOption", change.to_option as "toOption",
               to_char(change.effective_from, 'YYYY-MM-DD') as "effectiveFrom",
               change.created_at as "createdAt"
          from public.tutoring_payment_option_changes change
          join public.tutoring_enrollments enrollment
            on enrollment.org_id = change.org_id and enrollment.id = change.enrollment_id
          left join public.families family
            on family.org_id = enrollment.org_id and family.id = enrollment.billing_family_id
          left join public.learning_spaces space on space.id = enrollment.classroom_id
          left join public.profiles learner on learner.id = enrollment.learner_profile_id
         where change.org_id = ${orgId}::uuid and change.effective_from > ${org.today}::date
         order by change.effective_from`,
      ]);

    const queue: BillingExceptionVM[] = [];
    const push = (item: Omit<BillingExceptionVM, 'id'>) =>
      queue.push({ id: `${item.kind}:${item.sourceId}`, ...item });

    for (const row of checkouts) {
      const base = {
        category: 'payment' as const,
        sourceId: row.id,
        familyId: row.familyId,
        familyName: row.familyName,
        currency: row.currency,
        amountMinor: num(row.amountMinor),
        occurredAt: row.verifiedAt.toISOString(),
        affected: `Booking${row.learner ? ` for ${row.learner}` : ''}`,
        detail: row.lastError,
      };
      if (!row.settledAt)
        push({
          ...base,
          kind: 'checkout_settlement_failed',
          dueDate: null,
          familyStatus: 'Paid; booking being confirmed',
          nextActions: ['open_family'],
        });
      else if (row.outcome === 'credit_only') {
        // Kept as credit; it is refunded automatically if still unused (DEP-003).
        if (row.refundRequested) continue;
        push({
          ...base,
          kind: 'paid_after_hold_ended',
          dueDate: addDays(
            row.settledAt.toISOString().slice(0, 10),
            UNPLACED_CREDIT_REFUND_DAYS,
          ),
          familyStatus:
            'Paid after the hold ended; kept as credit and refunded automatically if unused',
          nextActions: ['open_family'],
        });
      } else if (row.unreserved > 0)
        push({
          ...base,
          kind: 'checkout_lessons_not_reserved',
          dueDate: null,
          familyStatus: 'Booked; some lessons waiting for credit',
          detail: `${row.unreserved} lesson(s) not reserved`,
          nextActions: ['open_family'],
        });
    }

    for (const row of payments) {
      const base = {
        category: 'payment' as const,
        sourceId: row.id,
        familyId: row.familyId,
        familyName: row.familyName,
        currency: row.currency,
        amountMinor: num(row.amountMinor),
        occurredAt: (row.paidAt ?? now).toISOString(),
        dueDate: null,
        affected: 'Family payment',
      };
      if (!row.settledAt)
        push({
          ...base,
          kind: 'payment_settlement_failed',
          familyStatus: 'Paid; being applied to bills',
          detail: row.lastError,
          nextActions: ['retry_settlement', 'mark_reconciled'],
        });
      else if (num(row.unappliedMinor) > 0)
        push({
          ...base,
          kind: 'payment_unapplied_remainder',
          familyStatus: 'Paid; remainder kept as credit',
          detail: `${num(row.unappliedMinor)} minor units kept as credit`,
          nextActions: ['mark_reconciled'],
        });
      else
        push({
          ...base,
          kind: 'payment_lessons_not_reserved',
          familyStatus: 'Paid; some lessons waiting for credit',
          detail: `${row.unreserved} lesson(s) not reserved`,
          nextActions: ['mark_reconciled'],
        });
    }

    for (const row of differences)
      push({
        kind: 'reconciliation_difference',
        category: 'reconciliation',
        sourceId: row.id,
        familyId: null,
        familyName: null,
        currency: row.currency,
        amountMinor:
          row.providerAmount === null ? num(row.ledgerAmount) : num(row.providerAmount),
        occurredAt: row.occurredAt.toISOString(),
        dueDate: null,
        familyStatus: 'Not shown to the family',
        affected: `Stripe ${row.objectKind} ${row.providerObjectId}`,
        detail: `${row.kind.replace(/_/g, ' ')}: Stripe ${row.providerAmount === null ? 'none' : num(row.providerAmount)}, billing ${row.ledgerAmount === null ? 'none' : num(row.ledgerAmount)}`,
        nextActions: ['resolve_difference'],
      });

    const portionRows = portions.map((row) => ({
      ...row,
      amountMinor: num(row.amountMinor),
    }));
    for (const row of refunds)
      for (const found of refundExceptions(row, portionRows, now)) {
        const portion = portionRows.find((p) => p.id === found.sourceId);
        push({
          kind: found.kind,
          category: 'refund',
          sourceId: found.sourceId,
          familyId: row.familyId,
          familyName: row.familyName,
          currency: row.currency,
          amountMinor: portion?.amountMinor ?? num(row.amountMinor),
          occurredAt: row.createdAt.toISOString(),
          dueDate: isoDate(row.sendBy),
          familyStatus: found.familyStatus,
          affected: 'Credit refund',
          detail: found.detail,
          nextActions: found.nextActions,
        });
      }

    for (const row of documents) {
      if (row.kind === 'owed_lesson') {
        if (row.dueDate >= org.today) continue;
        push({
          kind: 'bill_past_due',
          category: 'document',
          sourceId: row.id,
          familyId: row.familyId,
          familyName: row.familyName,
          currency: row.currency,
          amountMinor: num(row.outstanding),
          occurredAt: new Date(`${row.dueDate}T00:00:00Z`).toISOString(),
          dueDate: row.dueDate,
          familyStatus: 'Lesson payment past due',
          affected: row.description,
          detail: null,
          nextActions: ['open_family'],
        });
        continue;
      }
      const pastDue = row.dueDate < org.today;
      const topUp = row.kind === 'credit_top_up' || row.kind === 'catch_up_top_up';
      if (!pastDue && !topUp) continue;
      push({
        kind: pastDue ? 'bill_past_due' : 'top_up_due',
        category: 'document',
        sourceId: row.id,
        familyId: row.familyId,
        familyName: row.familyName,
        currency: row.currency,
        amountMinor: num(row.outstanding),
        occurredAt: new Date(`${row.dueDate}T00:00:00Z`).toISOString(),
        dueDate: row.dueDate,
        familyStatus: pastDue ? 'Past due' : `Due ${row.dueDate}`,
        affected: row.description,
        detail: null,
        nextActions: ['record_payment', 'resend_notice', 'void_document'],
      });
    }

    for (const row of switches)
      push({
        kind: 'pending_switch',
        category: 'switch',
        sourceId: row.id,
        familyId: row.familyId,
        familyName: row.familyName,
        currency: null,
        amountMinor: null,
        occurredAt: row.createdAt.toISOString(),
        dueDate: row.effectiveFrom,
        familyStatus: `Switching to ${SWITCH_LABEL[row.toOption]} on ${row.effectiveFrom}`,
        affected:
          [row.learner, row.classroomTitle].filter(Boolean).join(', ') || 'Classroom',
        detail: `From ${SWITCH_LABEL[row.fromOption]}`,
        nextActions: ['open_family'],
      });

    return queue.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  }

  /**
   * Issued documents and owed lessons with money outstanding, with their due dates.
   * Checks no permission: the caller must.
   */
  async outstandingRows(db: Db, orgId: string) {
    return db.$queryRaw<
      Array<{
        kind: string;
        id: string;
        familyId: string;
        familyName: string | null;
        currency: string;
        dueDate: string;
        outstanding: bigint;
        description: string;
      }>
    >`
      select document.kind, document.id, account.family_id as "familyId",
             family.display_name as "familyName", document.currency,
             to_char(document.due_date, 'YYYY-MM-DD') as "dueDate",
             (document.total_due_minor - coalesce(sum(item.applied_minor), 0))::bigint as outstanding,
             concat(replace(document.kind, '_', ' '), ' #', document.number, ' (',
                    to_char(document.period_month, 'YYYY-MM'), ')') as description
        from public.billing_documents document
        join public.family_billing_accounts account on account.id = document.billing_account_id
        left join public.families family on family.org_id = account.org_id and family.id = account.family_id
        left join public.family_payment_items item on item.document_id = document.id
         and item.applied_minor is not null
       where document.org_id = ${orgId}::uuid and document.status = 'issued'
         and document.kind <> 'credit_note'
       group by document.id, account.family_id, family.display_name
      having document.total_due_minor - coalesce(sum(item.applied_minor), 0) > 0
      union all
      select 'owed_lesson', charge.id, charge.billing_family_id, family.display_name,
             charge.currency, to_char(charge.billing_date, 'YYYY-MM-DD'),
             (charge.owed_minor - coalesce((
                select sum(item.applied_minor) from public.family_payment_items item
                  join public.lesson_charges paid on paid.id = item.lesson_charge_id
                 where paid.org_id = charge.org_id and paid.enrollment_id = charge.enrollment_id
                   and paid.occurrence_key = charge.occurrence_key and item.applied_minor is not null
              ), 0))::bigint,
             concat('Lesson on ', to_char(charge.billing_date, 'YYYY-MM-DD'))
        from (
          select distinct on (enrollment_id, occurrence_key) *
            from public.lesson_charges
           where org_id = ${orgId}::uuid
           order by enrollment_id, occurrence_key, version desc
        ) charge
        left join public.families family
          on family.org_id = charge.org_id and family.id = charge.billing_family_id
       where charge.outcome = 'billable' and charge.owed_minor > 0
         and charge.owed_minor > coalesce((
                select sum(item.applied_minor) from public.family_payment_items item
                  join public.lesson_charges paid on paid.id = item.lesson_charge_id
                 where paid.org_id = charge.org_id and paid.enrollment_id = charge.enrollment_id
                   and paid.occurrence_key = charge.occurrence_key and item.applied_minor is not null
              ), 0)
    `;
  }

  // --- Reports ------------------------------------------------------------------

  async report(
    authUserId: string,
    orgId: string,
    report: BillingReportKind,
    range: { from?: string; to?: string },
    now = new Date(),
  ): Promise<BillingReportVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const org = await this.orgBilling(orgId, now);
    const dates = this.dateRange(range, org);
    const { from, to } = this.instantRange(dates, org.timezone);
    const base = { report, ...dates };
    switch (report) {
      case 'collected': {
        const payments = await this.readPayments(orgId, { from, to, familyId: null });
        return {
          ...base,
          columns: [
            'Paid at',
            'Family',
            'Method',
            'Currency',
            'Amount',
            'Unapplied',
            'Reference',
            'Stripe payment',
            'Split',
          ],
          rows: payments.map((payment) => [
            payment.paidAt,
            payment.familyName,
            METHOD_LABEL[payment.method],
            payment.currency,
            toMajor(payment.amountMinor, payment.currency),
            toMajor(payment.unappliedMinor, payment.currency),
            payment.externalReference,
            payment.stripePaymentIntentId,
            payment.splits
              .map(
                (split) =>
                  `${split.description}: ${toMajor(split.appliedMinor ?? split.quotedMinor, payment.currency)}`,
              )
              .join('; '),
          ]),
        };
      }
      case 'refunds': {
        const rows = await this.prisma.$queryRaw<
          Array<{
            createdAt: Date;
            familyName: string | null;
            origin: string;
            status: string;
            currency: string;
            amount: bigint;
            completedAt: Date | null;
            reason: string | null;
          }>
        >`
          select request.created_at as "createdAt", family.display_name as "familyName",
                 request.origin, request.status, request.currency, request.amount_minor as amount,
                 request.completed_at as "completedAt", request.request_reason as reason
            from public.credit_refund_requests request
            join public.family_billing_accounts account on account.id = request.billing_account_id
            left join public.families family on family.org_id = account.org_id and family.id = account.family_id
           where request.org_id = ${orgId}::uuid and request.created_at >= ${from} and request.created_at < ${to}
           order by request.created_at`;
        return {
          ...base,
          columns: [
            'Requested at',
            'Family',
            'Origin',
            'Status',
            'Currency',
            'Amount',
            'Completed at',
            'Reason',
          ],
          rows: rows.map((row) => [
            row.createdAt.toISOString(),
            row.familyName,
            row.origin,
            row.status,
            row.currency,
            toMajor(num(row.amount), row.currency),
            row.completedAt?.toISOString() ?? null,
            row.reason,
          ]),
        };
      }
      case 'unpaid_by_age': {
        const rows = await this.outstandingRows(this.prisma, orgId);
        return {
          ...base,
          columns: ['Family', 'Item', 'Due date', 'Age', 'Currency', 'Outstanding'],
          rows: rows
            .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
            .map((row) => [
              row.familyName,
              row.description,
              row.dueDate,
              ageBucket(row.dueDate, org.today),
              row.currency,
              toMajor(num(row.outstanding), row.currency),
            ]),
        };
      }
      case 'unused_credit': {
        const rows = await this.prisma.$queryRaw<
          Array<{
            familyName: string | null;
            currency: string;
            paid: bigint | null;
            promo: bigint | null;
            reserved: bigint | null;
          }>
        >`
          select family.display_name as "familyName", account.currency,
                 sum(line.amount) filter (where line.bucket = 'paid_available')::bigint as paid,
                 sum(line.amount) filter (where line.bucket = 'promo_available')::bigint as promo,
                 sum(line.amount) filter (where line.bucket in ('paid_reserved', 'promo_reserved'))::bigint as reserved
            from public.family_billing_accounts account
            left join public.families family on family.org_id = account.org_id and family.id = account.family_id
            join public.billing_ledger_lines line on line.billing_account_id = account.id
           where account.org_id = ${orgId}::uuid
           group by account.id, family.display_name, account.currency
          having coalesce(sum(line.amount) filter (where line.bucket in
                  ('paid_available', 'promo_available', 'paid_reserved', 'promo_reserved')), 0) <> 0
           order by family.display_name`;
        return {
          ...base,
          columns: [
            'Family',
            'Currency',
            'Paid credit available',
            'Promotional credit available',
            'Reserved for lessons',
          ],
          rows: rows.map((row) => [
            row.familyName,
            row.currency,
            toMajor(num(row.paid), row.currency),
            toMajor(num(row.promo), row.currency),
            toMajor(num(row.reserved), row.currency),
          ]),
        };
      }
      case 'revenue_margin': {
        const rows = await this.prisma.$queryRaw<
          Array<{
            billingDate: Date;
            familyName: string | null;
            learner: string | null;
            classroom: string | null;
            tutor: string | null;
            option: string;
            currency: string;
            minutes: number;
            price: bigint;
            pay: bigint;
            margin: bigint;
            marginAcademy: bigint | null;
            monthRate: string | null;
            quoteRate: string | null;
          }>
        >`
          select charge.billing_date as "billingDate", family.display_name as "familyName",
                 coalesce(nullif(learner.display_name, ''), learner.first_name) as learner,
                 space.title as classroom,
                 coalesce(nullif(tutor.display_name, ''), tutor.first_name) as tutor,
                 charge.payment_option as option, charge.currency, charge.charge_minutes as minutes,
                 charge.family_price_minor as price, charge.tutor_pay_minor as pay,
                 charge.margin_minor as margin, charge.margin_academy_minor as "marginAcademy",
                 fx.rate::text as "monthRate", charge.pricing -> 'academyFx' ->> 'rate' as "quoteRate"
            from (
              select distinct on (enrollment_id, occurrence_key) *
                from public.lesson_charges
               where org_id = ${orgId}::uuid
               order by enrollment_id, occurrence_key, version desc
            ) charge
            left join public.families family on family.org_id = charge.org_id and family.id = charge.billing_family_id
            left join public.profiles learner on learner.id = charge.learner_profile_id
            left join public.profiles tutor on tutor.id = charge.tutor_profile_id
            left join public.learning_spaces space on space.id = charge.classroom_id
            left join public.tutor_pay_fx_rates fx on fx.id = charge.academy_fx_rate_id
           where charge.outcome = 'billable'
             and charge.billing_date >= ${dates.from}::date and charge.billing_date < ${dates.to}::date
           order by charge.billing_date`;
        // ADR-035 phase 3b: every charge in the academy currency at its stored
        // rate, with what the rate's move since the quote gained or lost.
        const academy = (await academyCurrencyOf(this.prisma, orgId, now)) ?? null;
        const charges = rows.map((row) => ({
          currency: row.currency,
          familyPriceMinor: num(row.price),
          marginMinor: num(row.margin),
          marginAcademyMinor: row.marginAcademy === null ? null : num(row.marginAcademy),
          monthRate: row.monthRate,
          quoteRate: row.quoteRate,
        }));
        const inAcademy = (index: number) =>
          academy ? chargeInAcademy(charges[index]!, academy) : null;
        const academyMoney = (minor: number | undefined) =>
          minor === undefined || !academy ? null : toMajor(minor, academy);
        const totals = academy ? academyTotals(charges, academy) : null;
        return {
          ...base,
          columns: [
            'Lesson date',
            'Family',
            'Learner',
            'Classroom',
            'Tutor',
            'Payment option',
            'Currency',
            'Minutes',
            'Family price',
            'Tutor pay',
            'Margin',
            'Academy currency',
            'Family price (academy)',
            'Margin (academy)',
            'Exchange gain or loss (academy)',
          ],
          rows: [
            ...rows.map((row, index) => {
              const converted = inAcademy(index);
              return [
                isoDate(row.billingDate),
                row.familyName,
                row.learner,
                row.classroom,
                row.tutor,
                row.option,
                row.currency,
                row.minutes,
                toMajor(num(row.price), row.currency),
                toMajor(num(row.pay), row.currency),
                toMajor(num(row.margin), row.currency),
                academy,
                academyMoney(converted?.familyPriceMinor),
                academyMoney(converted?.marginMinor),
                academyMoney(converted?.exchangeMinor),
              ];
            }),
            ...(totals && rows.length
              ? [
                  [
                    totals.unconvertedCount
                      ? `Total (${totals.unconvertedCount} not yet converted)`
                      : 'Total',
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    totals.currency,
                    academyMoney(totals.familyPriceMinor),
                    academyMoney(totals.marginMinor),
                    academyMoney(totals.exchangeMinor),
                  ],
                ]
              : []),
          ],
        };
      }
      default:
        throw new BadRequestException('Unknown report');
    }
  }

  // --- Document PDF and resend (TASK-009) -----------------------------------------

  /**
   * The family a document bills, for a team's check (ADR-037). Unknown documents check the
   * role alone, and are then not found.
   */
  private async documentFamily(orgId: string, documentId: string) {
    if (!UUID.test(documentId)) return undefined;
    const [row] = await this.prisma.$queryRaw<Array<{ familyId: string }>>`
      select account.family_id as "familyId"
        from public.billing_documents document
        join public.family_billing_accounts account on account.id = document.billing_account_id
       where document.org_id = ${orgId}::uuid and document.id = ${documentId}::uuid`;
    return row ? { familyId: row.familyId } : undefined;
  }

  async documentPdf(authUserId: string, orgId: string, documentId: string) {
    await requireBillingStaff(
      authUserId,
      orgId,
      'billing.view',
      await this.documentFamily(orgId, documentId),
    );
    const document = await readDocumentDetail(this.prisma, orgId, documentId);
    const [org] = await this.prisma.$queryRaw<Array<{ name: string }>>`
      select name from public.orgs where id = ${orgId}::uuid`;
    return {
      fileName: billingDocumentFileName(document),
      content: renderBillingDocumentPdf(document, org?.name ?? 'Billing'),
    };
  }

  /**
   * Sends the family the notice for an issued document again. The same
   * operation key never sends twice (a double click or a retried request);
   * each send is audited once.
   */
  async resendDocument(
    authUserId: string,
    orgId: string,
    documentId: string,
    operationKey: string,
  ): Promise<ResendBillingDocumentResultVM> {
    const staffId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.operate',
      await this.documentFamily(orgId, documentId),
    );
    return this.prisma.$transaction(async (tx) => {
      const [document] = await tx.$queryRaw<
        Array<{
          kind: string;
          status: string;
          number: bigint | null;
          currency: string;
          familyId: string;
          dueDate: string | null;
          totalDue: bigint;
        }>
      >`
        select document.kind, document.status, document.number, document.currency,
               account.family_id as "familyId", to_char(document.due_date, 'YYYY-MM-DD') as "dueDate",
               (document.total_due_minor - coalesce((select sum(item.applied_minor)
                  from public.family_payment_items item where item.document_id = document.id), 0))::bigint as "totalDue"
          from public.billing_documents document
          join public.family_billing_accounts account on account.id = document.billing_account_id
         where document.org_id = ${orgId}::uuid and document.id = ${documentId}::uuid`;
      if (!document) throw new NotFoundException('Document not found');
      if (
        document.kind === 'credit_note' ||
        (document.status !== 'issued' && document.status !== 'paid')
      )
        throw new ConflictException('Only an issued top-up or bill can be sent again.');
      const dedupeKey = `billing_notice:${documentId}:resend:${operationKey}`;
      const [existing] = await tx.$queryRaw<Array<{ id: string }>>`
        select id from public.event_outbox
         where org_id = ${orgId}::uuid and dedupe_key = ${dedupeKey} limit 1`;
      if (existing) return { documentId, resent: false, reason: 'already_sent' as const };
      const outstanding =
        document.status === 'paid' ? 0 : Math.max(num(document.totalDue), 0);
      const sent = await enqueueBillingNotice(tx, {
        orgId,
        familyId: document.familyId,
        verb:
          document.kind === 'lessons_bill'
            ? 'billing.statement.ready'
            : outstanding > 0
              ? 'billing.top_up.issued'
              : 'billing.top_up.not_needed',
        dedupeKey,
        amountMinor: outstanding,
        currency: document.currency,
        documentId,
        documentNumber: document.number === null ? null : String(document.number),
        dueDate: document.dueDate,
      });
      if (!sent) return { documentId, resent: false, reason: 'no_recipient' as const };
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: staffId,
        action: 'billing_document_resent',
        targetId: documentId,
        reason: 'Notice sent to the family again',
        requestSource: 'billing-api',
        beforeValues: { status: document.status },
        afterValues: { operationKey, outstandingMinor: outstanding },
      });
      return { documentId, resent: true, reason: 'sent' as const };
    });
  }

  // --- Helpers --------------------------------------------------------------------

  private async orgBilling(orgId: string, now: Date): Promise<OrgBilling> {
    const setting = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: now } },
      orderBy: { effectiveFrom: 'desc' },
      select: {
        billingTimezone: true,
        noticeWindowDays: true,
        completionCutoffDays: true,
      },
    });
    const timezone = setting?.billingTimezone ?? 'UTC';
    return {
      timezone,
      today: getLocalDate(now.toISOString(), timezone) ?? now.toISOString().slice(0, 10),
      noticeWindowDays: setting?.noticeWindowDays ?? 5,
      completionCutoffDays: setting?.completionCutoffDays ?? 3,
      configured: Boolean(setting),
    };
  }

  /** Defaults to the current billing month; at most a year at a time. */
  private dateRange(range: { from?: string; to?: string }, org: OrgBilling) {
    const from = range.from ?? monthStart(org.today);
    const to = range.to ?? monthStart(from, 1);
    if (from >= to)
      throw new BadRequestException('The start date must be before the end date.');
    if (Date.parse(to) - Date.parse(from) > 366 * DAY_MS)
      throw new BadRequestException('Choose a range of at most a year.');
    return { from, to };
  }

  private instantRange(range: { from: string; to: string }, timezone: string) {
    const at = (date: string) =>
      new Date(toUtcFromLocal(date, '00:00', timezone) ?? `${date}T00:00:00Z`);
    return { from: at(range.from), to: at(range.to) };
  }
}
