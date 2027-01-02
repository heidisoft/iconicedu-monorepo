import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { getLocalDate, getLocalTime, toUtcFromLocal } from '@iconicedu/utils';
import type { BillingDocumentDetailVM, MonthEndReviewVM } from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  addDays,
  monthlyRunDue,
  monthStart,
  planCreditTopUp,
  planLessonsBill,
  topUpLineDescription,
  type BillAdjustment,
  type BillableCharge,
  type UpcomingLesson,
} from './billing-documents-plan';
import { postLedgerOperation, readBalances } from './credit-ledger.repository';
import { listScheduledOccurrences, type OccurrenceLister } from './lesson-charge.reader';
import { requireBillingStaff } from './require-billing-staff';
import {
  enqueueBillingNotice,
  enqueueProfileBillingNotice,
} from './billing-notice-event';
import { REMINDER_EARLIEST_LOCAL_TIME } from './billing-reminders';
import { enqueueComingUp, enqueueFamilyStatement } from './family-statement';
import {
  MONTH_END_REVIEW_DAYS,
  readReviewFacts,
  reviewFlags,
  reviewWindowEnded,
} from './month-end-review';
import { readUpcomingCreditLessons } from './upcoming-lessons.reader';
import { familiesAwaitingPastLessons } from './lesson-inputs';
import { settleMonthlyOffers } from './monthly-offers.reader';
import { lockTutorPayAndNotify } from './tutor-pay.repository';
import { readBillingStaffProfileIds } from './tutor-rate-notices';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

type Tx = Prisma.TransactionClient;

interface Account {
  id: string;
  orgId: string;
  familyId: string;
  currency: string;
}

interface Settings {
  billingTimezone: string;
  noticeWindowDays: number;
  completionCutoffDays: number;
  dueWindowDays: number;
  monthEndReview: string;
}

const SYSTEM = { kind: 'system' as const, id: null };
const RUN_SOURCE = 'billing-monthly-run';
const RUN_INTERVAL_MS = 15 * 60_000;

function utcStartOf(date: string, timezone: string) {
  const instant = toUtcFromLocal(date, '00:00', timezone);
  if (!instant) throw new RangeError('Invalid billing timezone');
  return new Date(instant);
}

/** What a document still needs paid: its due total less what settled payments applied. */
export async function documentOutstanding(tx: Pick<Tx, '$queryRaw'>, documentId: string) {
  const [row] = await tx.$queryRaw<Array<{ outstanding: bigint }>>`
    select (document.total_due_minor - coalesce(sum(item.applied_minor), 0))::bigint as outstanding
      from public.billing_documents document
      left join public.family_payment_items item on item.document_id = document.id
       and item.applied_minor is not null
     where document.id = ${documentId}::uuid
     group by document.total_due_minor
  `;
  return Number(row?.outstanding ?? 0n);
}

/**
 * One document with its lines. With a family, only that family's documents
 * are found and drafts stay hidden: families see a document once issued.
 */
export async function readDocumentDetail(
  db: Pick<Tx, '$queryRaw'>,
  orgId: string,
  documentId: string,
  familyId?: string,
): Promise<BillingDocumentDetailVM> {
  const [row] = await db.$queryRaw<
    Array<{
      id: string;
      kind: BillingDocumentDetailVM['kind'];
      status: BillingDocumentDetailVM['status'];
      number: bigint | null;
      currency: string;
      familyId: string;
      familyName: string | null;
      periodMonth: Date;
      dueDate: Date | null;
      subtotalMinor: bigint;
      creditAppliedMinor: bigint;
      totalDueMinor: bigint;
      paidMinor: bigint;
      issuedAt: Date | null;
    }>
  >`
    select document.id, document.kind, document.status, document.number, document.currency,
           account.family_id as "familyId", family.display_name as "familyName",
           document.period_month as "periodMonth", document.due_date as "dueDate",
           document.subtotal_minor as "subtotalMinor",
           document.credit_applied_minor as "creditAppliedMinor",
           document.total_due_minor as "totalDueMinor",
           coalesce((select sum(item.applied_minor) from public.family_payment_items item
                      where item.document_id = document.id), 0)::bigint as "paidMinor",
           document.issued_at as "issuedAt"
      from public.billing_documents document
      join public.family_billing_accounts account on account.id = document.billing_account_id
      left join public.families family on family.org_id = account.org_id and family.id = account.family_id
     where document.org_id = ${orgId}::uuid and document.id = ${documentId}::uuid
       and (${familyId ?? null}::uuid is null
            or (account.family_id = ${familyId ?? null}::uuid and document.status <> 'draft'))
  `;
  if (!row) throw new NotFoundException('Document not found');
  const lines = await db.$queryRaw<
    Array<{
      id: string;
      kind: BillingDocumentDetailVM['lines'][number]['kind'];
      description: string;
      lessonCount: number;
      amountMinor: bigint;
      taxMinor: bigint;
    }>
  >`
    select line.id, line.line_kind as kind, line.description, line.lesson_count as "lessonCount",
           line.amount_minor as "amountMinor",
           -- TASK-027: tax stored per lesson charge, or per funded lesson on a top-up.
           coalesce(
             (select charge.tax_minor from public.lesson_charges charge
               where charge.id = line.lesson_charge_id),
             (select sum((lesson->>'taxMinor')::bigint)
                from jsonb_array_elements(line.lessons) lesson
               where jsonb_typeof(line.lessons) = 'array'),
             0
           )::bigint as "taxMinor"
      from public.billing_document_lines line where line.document_id = ${documentId}::uuid
     order by line.created_at, line.id
  `;
  const documentDate = row.issuedAt ?? new Date();
  const [tax] = await db.$queryRaw<
    Array<{ label: string | null; basisPoints: number; inclusive: boolean | null }>
  >`
    select label, amount as "basisPoints", tax_inclusive as inclusive
      from public.tutoring_pricing_settings
     where org_id = ${orgId}::uuid and kind = 'tax_rate' and currency = ${row.currency}
       and effective_from <= ${documentDate}::date
     order by effective_from desc, created_at desc
     limit 1
  `;
  const [issuer] = await db.$queryRaw<
    Array<{
      legalName: string;
      address: string;
      taxId: string | null;
      supportEmail: string;
      logoUrl: string | null;
    }>
  >`
    select legal_name as "legalName", address, tax_id as "taxId",
           support_email as "supportEmail", logo_url as "logoUrl"
      from public.org_receipt_identities
     where org_id = ${orgId}::uuid and effective_from <= ${documentDate}::date
     order by effective_from desc
     limit 1
  `;
  const taxMinor = lines.reduce(
    (total, line) =>
      total + (line.kind === 'adjustment' ? -1 : 1) * Number(line.taxMinor),
    0,
  );
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    number: row.number === null ? null : Number(row.number),
    currency: row.currency,
    familyId: row.familyId,
    familyName: row.familyName,
    periodMonth: row.periodMonth.toISOString().slice(0, 7),
    dueDate: row.dueDate?.toISOString().slice(0, 10) ?? null,
    subtotalMinor: Number(row.subtotalMinor),
    creditAppliedMinor: Number(row.creditAppliedMinor),
    totalDueMinor: Number(row.totalDueMinor),
    outstandingMinor:
      row.status === 'issued'
        ? Math.max(Number(row.totalDueMinor) - Number(row.paidMinor), 0)
        : 0,
    issuedAt: row.issuedAt?.toISOString() ?? null,
    lines: lines.map(({ taxMinor: lineTax, ...line }) => ({
      ...line,
      amountMinor: Number(line.amountMinor),
      ...(lineTax > 0n ? { taxMinor: Number(lineTax) } : {}),
    })),
    taxMinor,
    tax:
      tax && tax.basisPoints > 0
        ? {
            label: tax.label ?? 'Tax',
            basisPoints: tax.basisPoints,
            inclusive: tax.inclusive ?? false,
          }
        : null,
    issuer: issuer ?? null,
  };
}

/**
 * Reserves credit for the lessons a paid top-up funds, as far as available
 * credit allows. Keyed by document and lesson, so a retry reserves nothing twice.
 */
export async function reserveTopUpLessons(
  tx: Tx,
  input: { orgId: string; billingAccountId: string; documentId: string },
) {
  const lines = await tx.billingDocumentLine.findMany({
    where: { documentId: input.documentId, lineKind: 'lessons_credit' },
  });
  let unreserved = 0;
  for (const line of lines) {
    for (const lesson of line.lessons as Array<{
      startAt: string;
      amountMinor: number;
    }>) {
      const balances = await readBalances(tx, input.billingAccountId);
      if (balances.paid_available + balances.promo_available < lesson.amountMinor) {
        unreserved += 1;
        continue;
      }
      await postLedgerOperation(tx, {
        orgId: input.orgId,
        billingAccountId: input.billingAccountId,
        operationKey: `${input.documentId}:reserve:${line.enrollmentId}:${lesson.startAt}`,
        operation: { type: 'reservation', amountMinor: lesson.amountMinor },
        lesson: {
          enrollmentId: line.enrollmentId!,
          occurrenceKey: new Date(lesson.startAt),
          learnerProfileId: line.learnerProfileId!,
          classroomId: line.classroomId,
        },
        actor: SYSTEM,
        requestSource: 'family-payment-settlement',
      });
    }
  }
  return unreserved;
}

/**
 * TASK-009: monthly documents for each family account. Before each month a
 * credit top-up covers its lesson-credit lessons less credit on hand; a
 * catch-up top-up covers the rest of this month when reserved credit runs
 * out; after the completion cutoff a lessons bill charges last month's
 * pay-after lessons, with later changes as adjustment lines. Every document
 * has a generation key, so a rerun never creates a second one.
 */
@Injectable()
export class BillingDocumentsService {
  private readonly logger = new Logger(BillingDocumentsService.name);
  private listOccurrences: OccurrenceLister = listScheduledOccurrences;

  constructor(private readonly prisma: PrismaService) {}

  /** Test seam for the schedule expansion, which otherwise calls Supabase. */
  useOccurrenceLister(lister: OccurrenceLister) {
    this.listOccurrences = lister;
  }

  private lastRunAt = 0;

  /**
   * The dispatch worker runs every minute; the monthly run needs to catch up
   * only every quarter hour. Generation keys keep a run on another instance
   * from creating a second document.
   */
  async runDueThrottled(now = new Date()) {
    if (now.getTime() - this.lastRunAt < RUN_INTERVAL_MS) return null;
    this.lastRunAt = now.getTime();
    return this.runDue(now);
  }

  /** Every organization with booked families. */
  async runDue(now = new Date()) {
    const orgs = await this.prisma.$queryRaw<Array<{ orgId: string }>>`
      select distinct org_id as "orgId" from public.tutoring_enrollments
       where status = 'active' and provisioning_status = 'provisioned'
    `;
    let documents = 0;
    let failed = 0;
    for (const { orgId } of orgs) {
      try {
        documents += await this.runOrg(orgId, now);
      } catch (error) {
        failed += 1;
        this.logger.error(`Billing run for ${orgId} failed: ${String(error)}`);
      }
    }
    return { orgs: orgs.length, documents, failed };
  }

  async runOrg(orgId: string, now = new Date()) {
    const settings = await this.settings(orgId, now);
    if (!settings) return 0;
    const today = getLocalDate(now.toISOString(), settings.billingTimezone);
    if (!today) throw new RangeError('Invalid billing timezone');
    const due = monthlyRunDue(today, settings);
    const accounts = await this.prisma.$queryRaw<Account[]>`
      select distinct account.id, account.org_id as "orgId", account.family_id as "familyId",
             account.currency
        from public.tutoring_enrollments enrollment
        join public.family_billing_accounts account
          on account.org_id = enrollment.org_id and account.family_id = enrollment.billing_family_id
         -- ADR-035: the class's currency now, and any it left while its last
         -- lessons there are still being billed.
         and (account.currency = enrollment.billing_currency
              or exists (
                select 1 from public.lesson_charges charge
                 where charge.org_id = enrollment.org_id
                   and charge.billing_account_id = account.id
                   and charge.enrollment_id = enrollment.id
                   and charge.billing_date >= current_date - 62))
       where enrollment.org_id = ${orgId}::uuid
         -- A classroom staff paused for a past-due bill (TASK-017) is still billed
         -- for the lessons it had; top-ups read only active classrooms.
         and enrollment.status in ('active', 'paused')
         and enrollment.provisioning_status = 'provisioned'
    `;
    // Family notices wait for a reasonable hour in the billing timezone (REQ-012).
    const localTime =
      getLocalTime(now.toISOString(), settings.billingTimezone) ?? '00:00';
    const noticeHour = localTime >= REMINDER_EARLIEST_LOCAL_TIME;
    const awaiting = await familiesAwaitingPastLessons(this.prisma, orgId);
    let created = 0;
    for (const account of accounts) {
      if (awaiting.has(account.familyId)) continue;
      await this.reservePastLessons(account, settings, today, now);
      if (due.topUpMonth) {
        created += Number(await this.topUp(account, settings, due.topUpMonth, now));
        if (noticeHour)
          await this.notice(account, (tx) =>
            enqueueComingUp(tx, account, due.topUpMonth!),
          );
      }
      created += Number(await this.catchUp(account, settings, today, now));
      if (due.billMonth) {
        // ADR-024: monthly savings are paid first, so the bill takes them as credit.
        // A failure is logged and retried on the next run; it never holds the bill.
        await settleMonthlyOffers(this.prisma, account, due.billMonth, now).catch(
          (error: unknown) =>
            this.logger.error(
              `Monthly offers for ${account.id} in ${due.billMonth} failed: ${String(error)}`,
            ),
        );
        created += Number(
          await this.lessonsBill(account, settings, due.billMonth, today),
        );
        if (noticeHour)
          await this.notice(account, (tx) =>
            this.statementWithoutBill(tx, account, due.billMonth!),
          );
      }
    }
    if (settings.monthEndReview === 'staff_review') {
      await this.autoSendReviewed(orgId, settings, today);
    }
    // Also when bills are sent automatically: one with past lessons still waits (ADR-045).
    if (noticeHour) await this.tellReviewers(orgId, settings, today);
    return created;
  }

  /**
   * TASK-036: once a draft's review window ends, an unflagged bill is sent as
   * staff would have approved it. A flagged bill waits for a person.
   */
  private async autoSendReviewed(orgId: string, settings: Settings, today: string) {
    for (const draft of await this.reviewDrafts(orgId, settings)) {
      if (draft.flags.length || !reviewWindowEnded(draft.createdOn, today)) continue;
      await this.prisma.$transaction(async (tx) => {
        const [current] = await tx.$queryRaw<Array<{ status: string }>>`
          select status from public.billing_documents where id = ${draft.id}::uuid for update
        `;
        if (current?.status !== 'draft') return;
        // Re-read: a lesson put on hold since the list was read flags it again.
        if (reviewFlags(await readReviewFacts(tx, draft.id)).length) return;
        await this.issueInTx(
          tx,
          draft.id,
          addDays(today, settings.dueWindowDays),
          SYSTEM,
        );
      });
    }
  }

  /**
   * Tells staff who can approve bills that drafts are waiting: at most once a day, and
   * only when one was made since they were last told. A flagged draft never sends by
   * itself, so without this it could wait unseen. A failure never stops billing.
   */
  private async tellReviewers(orgId: string, settings: Settings, today: string) {
    try {
      const drafts = await this.reviewDrafts(orgId, settings);
      if (!drafts.length) return;
      const documentIds = drafts.map((draft) => draft.id);
      // Matched by bill, not by time: bills and notices are stamped by different clocks.
      const told = await this.prisma.$queryRaw<Array<{ id: string }>>`
        select distinct jsonb_array_elements_text(notice.payload -> 'documentIds') as id
          from public.event_outbox notice
         where notice.org_id = ${orgId}::uuid
           and notice.dedupe_key like 'bills_to_review:%'
      `;
      const toldIds = new Set(told.map((row) => row.id));
      const unseen = documentIds.find((id) => !toldIds.has(id));
      if (!unseen) return;
      await enqueueProfileBillingNotice(this.prisma, {
        orgId,
        dedupeKey: `bills_to_review:${today}`,
        source: { table: 'billing_documents', id: unseen },
        notice: {
          verb: 'billing.bills_to_review',
          recipientProfileIds: await readBillingStaffProfileIds(
            this.prisma,
            orgId,
            'billing.close',
          ),
          amountMinor: null,
          currency: null,
          documentIds,
          billsToReview: drafts.length,
          billsFlagged: drafts.filter((draft) => draft.flags.length).length,
        },
      });
    } catch (error) {
      this.logger.error(`Review notice for ${orgId} failed: ${String(error)}`);
    }
  }

  private async reviewDrafts(orgId: string, settings: Settings) {
    const drafts = await this.prisma.$queryRaw<
      Array<{
        id: string;
        familyId: string;
        familyName: string | null;
        kind: string;
        periodMonth: Date;
        currency: string;
        subtotalMinor: bigint;
        createdAt: Date;
      }>
    >`
      select document.id, account.family_id as "familyId", family.display_name as "familyName",
             document.kind, document.period_month as "periodMonth", document.currency,
             document.subtotal_minor as "subtotalMinor", document.created_at as "createdAt"
        from public.billing_documents document
        join public.family_billing_accounts account on account.id = document.billing_account_id
        left join public.families family on family.org_id = account.org_id and family.id = account.family_id
       where document.org_id = ${orgId}::uuid and document.status = 'draft'
         and document.kind in ('lessons_bill', 'credit_note')
       order by document.created_at, document.id
       limit 1000
    `;
    const rows = [];
    for (const draft of drafts) {
      const createdOn =
        getLocalDate(draft.createdAt.toISOString(), settings.billingTimezone) ??
        draft.createdAt.toISOString().slice(0, 10);
      rows.push({
        ...draft,
        createdOn,
        flags: reviewFlags(await readReviewFacts(this.prisma, draft.id)),
      });
    }
    return rows;
  }

  /** TASK-036: the month-end review list, flagged families first. */
  async reviewList(authUserId: string, orgId: string): Promise<MonthEndReviewVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const settings = await this.settings(orgId, new Date());
    if (!settings) return { reviewDays: MONTH_END_REVIEW_DAYS, items: [] };
    const drafts = await this.reviewDrafts(orgId, settings);
    return {
      reviewDays: MONTH_END_REVIEW_DAYS,
      items: drafts
        .map((draft) => ({
          documentId: draft.id,
          familyId: draft.familyId,
          familyName: draft.familyName,
          kind: draft.kind,
          periodMonth: draft.periodMonth.toISOString().slice(0, 10),
          currency: draft.currency,
          subtotalMinor: Number(draft.subtotalMinor),
          flags: draft.flags,
          autoSendOn: addDays(draft.createdOn, MONTH_END_REVIEW_DAYS),
        }))
        .sort((a, b) => Number(b.flags.length > 0) - Number(a.flags.length > 0)),
    };
  }

  /** TASK-036: approve every draft with no flags in one action. */
  async approveUnflagged(authUserId: string, orgId: string) {
    const review = await this.reviewList(authUserId, orgId);
    return this.issueDrafts(
      authUserId,
      orgId,
      review.items.filter((item) => !item.flags.length).map((item) => item.documentId),
    );
  }

  /** The month's credit top-up (REQ-004); none when credit already covers it. */
  async topUp(account: Account, settings: Settings, month: string, now: Date) {
    const from = utcStartOf(month, settings.billingTimezone);
    const to = utcStartOf(monthStart(month, 1), settings.billingTimezone);
    return this.creditTopUp(account, {
      kind: 'credit_top_up',
      month,
      generationKey: `top-up:${account.id}:${month}`,
      lessons: await this.upcoming(account, from, to, now),
      dueDate: () => month,
    });
  }

  /**
   * A catch-up top-up for this month's remaining lessons once reserved credit
   * runs out, due before the first lesson it covers (REQ-004, REQ-009).
   */
  async catchUp(account: Account, settings: Settings, today: string, now: Date) {
    const to = utcStartOf(monthStart(today, 1), settings.billingTimezone);
    const pending = await this.lessonsOnOpenTopUps(account);
    const lessons = (await this.upcoming(account, now, to, now)).filter(
      (lesson) =>
        lesson.reservedMinor < lesson.priceMinor &&
        !pending.has(`${lesson.enrollmentId}|${lesson.startAt}`),
    );
    if (!lessons.length) return false;
    return this.creditTopUp(account, {
      kind: 'catch_up_top_up',
      month: monthStart(today),
      generationKey: `catch-up:${account.id}:${lessons[0]!.enrollmentId}:${lessons[0]!.startAt}`,
      lessons,
      dueDate: (first) => first.billingDate,
    });
  }

  /**
   * ADR-045: lessons still to be taught before a class's regular billing hold their credit
   * before any top-up counts it. No top-up asks for them: a shortfall goes on the bill.
   */
  private async reservePastLessons(
    account: Account,
    settings: Settings,
    today: string,
    now: Date,
  ) {
    const [last] = await this.prisma.$queryRaw<Array<{ until: string | null }>>`
      select to_char(max(regular_billing_from), 'YYYY-MM-DD') as until
        from public.tutoring_enrollments
       where org_id = ${account.orgId}::uuid
         and billing_family_id = ${account.familyId}::uuid
         and past_lessons_payment = 'credit' and regular_billing_from > ${today}::date
    `;
    if (!last?.until) return;
    const to = utcStartOf(last.until, settings.billingTimezone);
    const lessons = (await this.upcoming(account, now, to, now, true)).filter(
      (lesson) => lesson.reservedMinor < lesson.priceMinor,
    );
    if (!lessons.length) return;
    await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, account);
      for (const lesson of lessons) {
        const balances = await readBalances(tx, account.id);
        const amountMinor = lesson.priceMinor - lesson.reservedMinor;
        if (balances.paid_available + balances.promo_available < amountMinor) return;
        await postLedgerOperation(tx, {
          orgId: account.orgId,
          billingAccountId: account.id,
          operationKey: `past-lessons:${lesson.enrollmentId}:${lesson.startAt}:${lesson.priceMinor}:reserve`,
          operation: { type: 'reservation', amountMinor },
          lesson: {
            enrollmentId: lesson.enrollmentId,
            occurrenceKey: new Date(lesson.startAt),
            learnerProfileId: lesson.learnerProfileId,
            classroomId: lesson.classroomId,
          },
          actor: SYSTEM,
          requestSource: RUN_SOURCE,
        });
      }
    });
  }

  private async upcoming(
    account: Account,
    from: Date,
    to: Date,
    now: Date,
    beforeRegularBilling = false,
  ) {
    return readUpcomingCreditLessons(
      this.prisma,
      {
        orgId: account.orgId,
        billingAccountId: account.id,
        familyId: account.familyId,
        currency: account.currency,
        from,
        to,
        now,
        beforeRegularBilling,
      },
      this.listOccurrences,
    );
  }

  private async lessonsOnOpenTopUps(account: Account) {
    const rows = await this.prisma.$queryRaw<
      Array<{ enrollmentId: string; startAt: string }>
    >`
      select line.enrollment_id as "enrollmentId", lesson->>'startAt' as "startAt"
        from public.billing_documents document
        join public.billing_document_lines line on line.document_id = document.id
        cross join lateral jsonb_array_elements(line.lessons) lesson
       where document.org_id = ${account.orgId}::uuid
         and document.billing_account_id = ${account.id}::uuid
         and document.kind in ('credit_top_up', 'catch_up_top_up')
         and document.status in ('draft', 'issued')
    `;
    return new Set(
      rows.map((row) => `${row.enrollmentId}|${new Date(row.startAt).toISOString()}`),
    );
  }

  private async creditTopUp(
    account: Account,
    input: {
      kind: 'credit_top_up' | 'catch_up_top_up';
      month: string;
      generationKey: string;
      lessons: UpcomingLesson[];
      dueDate: (firstFunded: UpcomingLesson) => string;
    },
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        if (await this.exists(tx, account.orgId, input.generationKey)) return false;
        await this.lockAccount(tx, account);
        const balances = await readBalances(tx, account.id);
        const plan = planCreditTopUp(
          input.lessons,
          balances.paid_available + balances.promo_available,
        );
        for (const { lesson, amountMinor } of plan.reserveNow)
          await postLedgerOperation(tx, {
            orgId: account.orgId,
            billingAccountId: account.id,
            operationKey: `${input.generationKey}:reserve:${lesson.enrollmentId}:${lesson.startAt}`,
            operation: { type: 'reservation', amountMinor },
            lesson: {
              enrollmentId: lesson.enrollmentId,
              occurrenceKey: new Date(lesson.startAt),
              learnerProfileId: lesson.learnerProfileId,
              classroomId: lesson.classroomId,
            },
            actor: SYSTEM,
            requestSource: RUN_SOURCE,
          });
        if (!plan.lines.length) {
          // Credit covers the month (TASK-025): say so once, so a family that
          // expected a top-up is not left wondering. Only when lessons exist.
          if (input.lessons.length && input.kind === 'catch_up_top_up')
            await enqueueBillingNotice(tx, {
              orgId: account.orgId,
              familyId: account.familyId,
              verb: 'billing.top_up.not_needed',
              dedupeKey: `billing_notice:${input.generationKey}:not_needed`,
              amountMinor: null,
              currency: account.currency,
            });
          return false;
        }
        const firstFunded = input.lessons.find(
          (lesson) => lesson.startAt === plan.lines[0]!.lessons[0]!.startAt,
        )!;
        const document = await tx.billingDocument.create({
          data: {
            orgId: account.orgId,
            billingAccountId: account.id,
            currency: account.currency,
            kind: input.kind,
            periodMonth: new Date(`${input.month}T00:00:00.000Z`),
            subtotalMinor: BigInt(plan.subtotalMinor),
            creditAppliedMinor: BigInt(plan.creditAppliedMinor),
            totalDueMinor: BigInt(plan.totalDueMinor),
            coversFrom: new Date(firstFunded.startAt),
            generationKey: input.generationKey,
          },
        });
        const names = await this.names(tx, plan.lines);
        await tx.billingDocumentLine.createMany({
          data: plan.lines.map((line) => ({
            orgId: account.orgId,
            documentId: document.id,
            lineKind: 'lessons_credit',
            enrollmentId: line.enrollmentId,
            learnerProfileId: line.learnerProfileId,
            classroomId: line.classroomId,
            description: topUpLineDescription({
              learnerName: names.of(line),
              kind: input.kind,
              month: input.month,
              lessonCount: line.lessons.length,
            }),
            lessons: line.lessons as unknown as Prisma.InputJsonValue,
            lessonCount: line.lessons.length,
            amountMinor: BigInt(line.amountMinor),
          })),
        });
        // Top-ups fund upcoming lessons, so they skip month-end review (REQ-025).
        await this.issueInTx(tx, document.id, input.dueDate(firstFunded), SYSTEM);
        return true;
      },
      { timeout: 30_000, maxWait: 5_000 },
    );
  }

  /** Last month's lessons bill, after the completion cutoff (REQ-005, REQ-025). */
  async lessonsBill(account: Account, settings: Settings, month: string, today: string) {
    const generationKey = `bill:${account.id}:${month}`;
    return this.prisma.$transaction(
      async (tx) => {
        if (await this.exists(tx, account.orgId, generationKey)) return false;
        await this.lockAccount(tx, account);
        const monthEnd = monthStart(month, 1);
        const charges = await tx.$queryRaw<Array<BillableCharge & { billingDate: Date }>>`
          with current_charge as (
            select distinct on (enrollment_id, occurrence_key) *
              from public.lesson_charges
             where org_id = ${account.orgId}::uuid and billing_account_id = ${account.id}::uuid
             order by enrollment_id, occurrence_key, version desc
          )
          select charge.id as "chargeId", charge.enrollment_id as "enrollmentId",
                 charge.learner_profile_id as "learnerProfileId", charge.classroom_id as "classroomId",
                 charge.occurrence_key as "startAt", charge.billing_date as "billingDate",
                 (charge.family_price_minor + charge.tax_minor)::int as "amountMinor"
            from current_charge charge
           where charge.outcome = 'billable' and charge.payment_option = 'pay_after'
             -- A free introductory lesson is charged at zero and never billed.
             and charge.family_price_minor + charge.tax_minor > 0
             and charge.billing_date < ${monthEnd}::date
             and not exists (
               select 1 from public.billing_document_lines line
                 join public.billing_documents document on document.id = line.document_id
                where line.lesson_charge_id = charge.id and line.line_kind = 'lesson'
                  and document.status <> 'void'
             )
           order by charge.occurrence_key
        `;
        const adjustments = await tx.$queryRaw<BillAdjustment[]>`
          select line.id as "adjustsLineId", line.enrollment_id as "enrollmentId",
                 line.learner_profile_id as "learnerProfileId", line.classroom_id as "classroomId",
                 charge.occurrence_key as "startAt", line.amount_minor::int as "amountMinor"
            from public.billing_document_lines line
            join public.billing_documents document on document.id = line.document_id
            join public.lesson_charges charge on charge.id = line.lesson_charge_id
           where document.org_id = ${account.orgId}::uuid
             and document.billing_account_id = ${account.id}::uuid
             and document.status in ('issued', 'paid') and line.line_kind = 'lesson'
             and exists (
               select 1 from public.lesson_charges newer
                where newer.org_id = charge.org_id and newer.enrollment_id = charge.enrollment_id
                  and newer.occurrence_key = charge.occurrence_key and newer.version > charge.version
             )
             and not exists (
               select 1 from public.billing_document_lines adjustment
                where adjustment.adjusts_line_id = line.id
             )
        `;
        const plan = planLessonsBill(
          charges.map((charge) => ({
            ...charge,
            startAt: new Date(charge.startAt).toISOString(),
          })),
          adjustments.map((item) => ({
            ...item,
            startAt: new Date(item.startAt).toISOString(),
          })),
          0,
        );
        if (!plan) return false;
        const document = await tx.billingDocument.create({
          data: {
            orgId: account.orgId,
            billingAccountId: account.id,
            currency: account.currency,
            kind: plan.kind,
            periodMonth: new Date(`${month}T00:00:00.000Z`),
            subtotalMinor: BigInt(plan.subtotalMinor),
            // Credit is applied when the bill is issued, from what is available then.
            creditAppliedMinor: 0n,
            totalDueMinor: BigInt(plan.kind === 'credit_note' ? 0 : plan.subtotalMinor),
            generationKey,
          },
        });
        const names = await this.names(tx, [...plan.charges, ...plan.adjustments]);
        const lessonDate = (startAt: string) =>
          getLocalDate(startAt, settings.billingTimezone) ?? startAt.slice(0, 10);
        await tx.billingDocumentLine.createMany({
          data: [
            ...plan.charges.map((charge) => ({
              orgId: account.orgId,
              documentId: document.id,
              lineKind: 'lesson',
              enrollmentId: charge.enrollmentId,
              learnerProfileId: charge.learnerProfileId,
              classroomId: charge.classroomId,
              description: `${names.of(charge)}: lesson on ${lessonDate(charge.startAt)}`,
              lessonChargeId: charge.chargeId,
              lessonCount: 1,
              amountMinor: BigInt(charge.amountMinor),
            })),
            ...plan.adjustments.map((item) => ({
              orgId: account.orgId,
              documentId: document.id,
              lineKind: 'adjustment',
              enrollmentId: item.enrollmentId,
              learnerProfileId: item.learnerProfileId,
              classroomId: item.classroomId,
              description: `${names.of(item)}: change to the lesson on ${lessonDate(item.startAt)}`,
              adjustsLineId: item.adjustsLineId,
              amountMinor: BigInt(-item.amountMinor),
            })),
          ],
        });
        // ADR-045 §6: a person approves a bill with past lessons, whatever the setting.
        const { pastLessonLines } = await readReviewFacts(tx, document.id);
        if (settings.monthEndReview !== 'staff_review' && pastLessonLines === 0)
          await this.issueInTx(
            tx,
            document.id,
            addDays(today, settings.dueWindowDays),
            SYSTEM,
          );
        return true;
      },
      { timeout: 30_000, maxWait: 5_000 },
    );
  }

  /**
   * Issues a draft: assigns the next gapless number (REQ-018), applies
   * available credit to a lessons bill, and turns a credit note into credit.
   */
  private async issueInTx(
    tx: Tx,
    documentId: string,
    dueDate: string,
    actor: { kind: 'staff'; id: string } | typeof SYSTEM,
  ) {
    const [document] = await tx.$queryRaw<
      Array<{
        id: string;
        orgId: string;
        billingAccountId: string;
        kind: string;
        status: string;
        currency: string;
        familyId: string;
        subtotalMinor: bigint;
        creditAppliedMinor: bigint;
        periodMonth: string;
      }>
    >`
      select document.id, document.org_id as "orgId",
             document.billing_account_id as "billingAccountId", document.kind,
             to_char(document.period_month, 'YYYY-MM-DD') as "periodMonth",
             document.status, document.currency, account.family_id as "familyId",
             document.subtotal_minor as "subtotalMinor",
             document.credit_applied_minor as "creditAppliedMinor"
        from public.billing_documents document
        join public.family_billing_accounts account on account.id = document.billing_account_id
       where document.id = ${documentId}::uuid
         for update of document
    `;
    if (!document) throw new NotFoundException('Document not found');
    if (document.status !== 'draft')
      throw new ConflictException('Document is already issued');
    const subtotal = Number(document.subtotalMinor);
    let creditApplied = Number(document.creditAppliedMinor);
    if (document.kind === 'lessons_bill') {
      const balances = await readBalances(tx, document.billingAccountId);
      creditApplied = Math.min(
        balances.paid_available + balances.promo_available,
        subtotal,
      );
      if (creditApplied > 0)
        await postLedgerOperation(tx, {
          orgId: document.orgId,
          billingAccountId: document.billingAccountId,
          operationKey: `${document.id}:credit-applied`,
          operation: { type: 'applied_to_bill', amountMinor: creditApplied },
          actor,
          reason: actor.kind === 'staff' ? 'Bill issued after review' : undefined,
          requestSource: RUN_SOURCE,
        });
    }
    if (document.kind === 'credit_note')
      await postLedgerOperation(tx, {
        orgId: document.orgId,
        billingAccountId: document.billingAccountId,
        operationKey: `${document.id}:credit-note`,
        operation: { type: 'staff_adjustment', credit: 'paid', deltaMinor: -subtotal },
        actor,
        reason: 'Credit note for lessons changed after billing',
        requestSource: RUN_SOURCE,
      });
    await tx.$executeRaw`
      insert into public.billing_document_sequences (org_id) values (${document.orgId}::uuid)
      on conflict do nothing
    `;
    const [sequence] = await tx.$queryRaw<Array<{ number: bigint }>>`
      update public.billing_document_sequences set next_number = next_number + 1
       where org_id = ${document.orgId}::uuid
      returning next_number - 1 as number
    `;
    const totalDue = document.kind === 'credit_note' ? 0 : subtotal - creditApplied;
    const now = new Date();
    await tx.billingDocument.update({
      where: { id: document.id },
      data: {
        status: totalDue === 0 && document.kind !== 'credit_note' ? 'paid' : 'issued',
        number: sequence!.number,
        issuedAt: now,
        paidAt: totalDue === 0 && document.kind !== 'credit_note' ? now : null,
        dueDate:
          document.kind === 'credit_note' ? null : new Date(`${dueDate}T00:00:00.000Z`),
        creditAppliedMinor: BigInt(creditApplied),
        totalDueMinor: BigInt(totalDue),
      },
    });
    await recordBillingAudit(tx, {
      orgId: document.orgId,
      actorKind: actor.kind,
      actorId: actor.id,
      action: 'billing_document_issued',
      targetId: document.id,
      reason: `${document.kind.replace(/_/g, ' ')} ${sequence!.number} issued`,
      requestSource: actor.kind === 'staff' ? 'billing-api' : RUN_SOURCE,
      beforeValues: { status: 'draft' },
      afterValues: {
        number: Number(sequence!.number),
        subtotalMinor: subtotal,
        creditAppliedMinor: creditApplied,
        totalDueMinor: totalDue,
        dueDate: document.kind === 'credit_note' ? null : dueDate,
      },
    });
    // TASK-031: an approved statement fixes its month's tutor pay; later
    // changes reach tutors as adjustments, and each tutor hears once a month.
    if (document.kind === 'lessons_bill' || document.kind === 'credit_note')
      await lockTutorPayAndNotify(tx, document.id);
    // TASK-025: the family hears about every issued bill or top-up, in the same
    // transaction, so a notice never describes a bill that was rolled back.
    // Credit notes reduce what is owed and are shown on the next statement.
    // TASK-023: a lessons bill sends the one family statement for its month;
    // the monthly top-up is told in the combined coming-up notice (runOrg).
    if (document.kind === 'lessons_bill')
      await enqueueFamilyStatement(
        tx,
        {
          id: document.billingAccountId,
          orgId: document.orgId,
          familyId: document.familyId,
          currency: document.currency,
        },
        document.periodMonth,
      );
    else if (document.kind === 'catch_up_top_up')
      await enqueueBillingNotice(tx, {
        orgId: document.orgId,
        familyId: document.familyId,
        verb: totalDue > 0 ? 'billing.top_up.issued' : 'billing.top_up.not_needed',
        dedupeKey: `billing_notice:${document.id}:issued`,
        amountMinor: totalDue,
        currency: document.currency,
        documentId: document.id,
        documentNumber: String(sequence!.number),
        dueDate,
      });
  }

  /** Staff approve reviewed drafts (REQ-025); each is issued on its own. */
  async issueDrafts(authUserId: string, orgId: string, documentIds: string[]) {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    const settings = await this.settings(orgId, new Date());
    const today =
      getLocalDate(new Date().toISOString(), settings?.billingTimezone ?? 'UTC') ??
      new Date().toISOString().slice(0, 10);
    const issued: string[] = [];
    // Already issued or voided (another reviewer, a double click): reported, not
    // an error, so one stale id never stops the rest of a bulk approval.
    const skipped: string[] = [];
    for (const id of documentIds) {
      const done = await this.prisma.$transaction(async (tx) => {
        const document = await tx.billingDocument.findFirst({
          where: { orgId, id },
          select: { status: true },
        });
        if (!document) throw new NotFoundException('Document not found');
        if (document.status !== 'draft') return false;
        await this.issueInTx(tx, id, addDays(today, settings?.dueWindowDays ?? 10), {
          kind: 'staff',
          id: staffId,
        });
        return true;
      });
      (done ? issued : skipped).push(id);
    }
    return { issued, skipped };
  }

  /**
   * Voids a document with a reason. An issued document is kept, numbered and
   * void (CON-008); a draft's lines are removed so its lessons bill again.
   * Its generation key is released, so the next monthly run rebuilds the
   * document from current data (after staff fix an outcome, for example);
   * lessons that should not be charged at all need the enrollment changed.
   * A document with a payment applied must be refunded or adjusted instead.
   */
  async voidDocument(
    authUserId: string,
    orgId: string,
    documentId: string,
    reason: string,
  ) {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    await this.prisma.$transaction(async (tx) => {
      const [document] = await tx.$queryRaw<
        Array<{
          status: string;
          kind: string;
          billingAccountId: string;
          generationKey: string;
        }>
      >`
        select status, kind, billing_account_id as "billingAccountId",
               generation_key as "generationKey"
          from public.billing_documents
         where org_id = ${orgId}::uuid and id = ${documentId}::uuid for update
      `;
      if (!document) throw new NotFoundException('Document not found');
      if (document.status === 'void' || document.status === 'paid')
        throw new ConflictException('A paid or void document cannot be voided.');
      if (document.kind === 'credit_note' && document.status !== 'draft')
        throw new ConflictException(
          'An issued credit note has become credit; adjust the credit instead.',
        );
      const paid = await tx.familyPaymentItem.count({
        where: { documentId, appliedMinor: { gt: 0 } },
      });
      if (paid) throw new ConflictException('A payment was applied to this document.');
      if (document.status === 'draft')
        await tx.billingDocumentLine.deleteMany({ where: { documentId } });
      // Credit a voided bill took is given back to the family.
      const [applied] = await tx.$queryRaw<Array<{ id: string }>>`
        select id from public.billing_ledger_postings
         where billing_account_id = ${document.billingAccountId}::uuid
           and operation_key = ${`${documentId}:credit-applied`}
      `;
      if (applied)
        await postLedgerOperation(tx, {
          orgId,
          billingAccountId: document.billingAccountId,
          operationKey: `${documentId}:credit-applied:reversal`,
          reversesPostingId: applied.id,
          actor: { kind: 'staff', id: staffId },
          reason: reason.trim(),
          requestSource: 'billing-api',
        });
      await tx.billingDocument.update({
        where: { id: documentId },
        data: {
          status: 'void',
          voidedAt: new Date(),
          voidReason: reason.trim(),
          generationKey: `${document.generationKey}#void:${documentId}`,
        },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: staffId,
        action: 'billing_document_voided',
        targetId: documentId,
        reason: reason.trim(),
        requestSource: 'billing-api',
        beforeValues: { status: document.status },
        afterValues: { status: 'void' },
      });
    });
    return { voided: documentId };
  }

  /** Staff list of documents, newest first (§1.3 Top-ups and bills). */
  async list(
    authUserId: string,
    orgId: string,
    filter: { status?: string; familyId?: string },
  ) {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const documents = await this.prisma.$queryRaw<
      Array<{
        id: string;
        kind: string;
        status: string;
        number: bigint | null;
        currency: string;
        familyId: string;
        familyName: string | null;
        periodMonth: Date;
        dueDate: Date | null;
        subtotalMinor: bigint;
        creditAppliedMinor: bigint;
        totalDueMinor: bigint;
        paidMinor: bigint;
        issuedAt: Date | null;
      }>
    >`
      select document.id, document.kind, document.status, document.number, document.currency,
             account.family_id as "familyId", family.display_name as "familyName",
             document.period_month as "periodMonth", document.due_date as "dueDate",
             document.subtotal_minor as "subtotalMinor",
             document.credit_applied_minor as "creditAppliedMinor",
             document.total_due_minor as "totalDueMinor",
             coalesce((select sum(item.applied_minor) from public.family_payment_items item
                        where item.document_id = document.id), 0)::bigint as "paidMinor",
             document.issued_at as "issuedAt"
        from public.billing_documents document
        join public.family_billing_accounts account on account.id = document.billing_account_id
        left join public.families family on family.org_id = account.org_id and family.id = account.family_id
       where document.org_id = ${orgId}::uuid
         and (${filter.status ?? null}::text is null or document.status = ${filter.status ?? null})
         and (${filter.familyId ?? null}::uuid is null or account.family_id = ${filter.familyId ?? null}::uuid)
       order by document.created_at desc
       limit 200
    `;
    return {
      documents: documents.map((row) => ({
        id: row.id,
        kind: row.kind,
        status: row.status,
        number: row.number === null ? null : Number(row.number),
        currency: row.currency,
        familyId: row.familyId,
        familyName: row.familyName,
        periodMonth: row.periodMonth.toISOString().slice(0, 7),
        dueDate: row.dueDate?.toISOString().slice(0, 10) ?? null,
        subtotalMinor: Number(row.subtotalMinor),
        creditAppliedMinor: Number(row.creditAppliedMinor),
        totalDueMinor: Number(row.totalDueMinor),
        outstandingMinor: Math.max(Number(row.totalDueMinor) - Number(row.paidMinor), 0),
        issuedAt: row.issuedAt?.toISOString() ?? null,
      })),
    };
  }

  async detail(authUserId: string, orgId: string, documentId: string) {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    return readDocumentDetail(this.prisma, orgId, documentId);
  }

  /** Staff run the month now, for example after changing settings. */
  async runNow(authUserId: string, orgId: string) {
    await requireBillingStaff(authUserId, orgId, 'billing.close');
    return { documents: await this.runOrg(orgId) };
  }

  private async settings(orgId: string, now: Date): Promise<Settings | null> {
    return this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: now } },
      orderBy: { effectiveFrom: 'desc' },
      select: {
        billingTimezone: true,
        noticeWindowDays: true,
        completionCutoffDays: true,
        dueWindowDays: true,
        monthEndReview: true,
      },
    });
  }

  /** Writes a family notice on its own; a failure is logged, never stops billing. */
  private async notice(account: Account, write: (tx: Tx) => Promise<unknown>) {
    try {
      await this.prisma.$transaction(async (tx) => {
        await write(tx);
      });
    } catch (error) {
      this.logger.error(`Family notice for ${account.id} failed: ${String(error)}`);
    }
  }

  /**
   * TASK-023: a family with no lessons bill for the month (lesson credit only,
   * or nothing billable) still gets its statement once the cutoff passes. A
   * bill waiting in month-end review sends the statement when it is approved.
   */
  private async statementWithoutBill(tx: Tx, account: Account, month: string) {
    const [bill] = await tx.$queryRaw<Array<{ status: string }>>`
      select status from public.billing_documents
       where org_id = ${account.orgId}::uuid and billing_account_id = ${account.id}::uuid
         and kind = 'lessons_bill' and period_month = ${month}::date and status <> 'void'
       limit 1
    `;
    if (bill?.status === 'draft') return false;
    // Only for a month the family had lessons billed in, not before its first.
    if (!bill) {
      const [billed] = await tx.$queryRaw<Array<{ id: string }>>`
        select enrollment.id from public.tutoring_enrollments enrollment
          join public.booking_holds hold on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
         where enrollment.org_id = ${account.orgId}::uuid
           and enrollment.billing_family_id = ${account.familyId}::uuid
           and ${account.currency} in (hold.currency, enrollment.billing_currency)
           and enrollment.billing_start_date < ${monthStart(month, 1)}::date
         limit 1
      `;
      if (!billed) return false;
      // TASK-031: no bill will lock this month's tutor pay, so the statement does.
      await lockTutorPayAndNotify(tx, {
        orgId: account.orgId,
        billingAccountId: account.id,
        periodMonth: month,
      });
    }
    return enqueueFamilyStatement(tx, account, month);
  }

  private async exists(tx: Tx, orgId: string, generationKey: string) {
    return Boolean(
      await tx.billingDocument.findUnique({
        where: { orgId_generationKey: { orgId, generationKey } },
        select: { id: true },
      }),
    );
  }

  private async lockAccount(tx: Tx, account: Account) {
    await tx.$queryRaw`
      select id from public.family_billing_accounts
       where org_id = ${account.orgId}::uuid and id = ${account.id}::uuid for update
    `;
  }

  /** Learner and classroom names for line descriptions families read. */
  private async names(
    tx: Tx,
    items: ReadonlyArray<{ learnerProfileId: string | null; classroomId: string | null }>,
  ) {
    const learnerIds = [...new Set(items.flatMap((item) => item.learnerProfileId ?? []))];
    const classroomIds = [...new Set(items.flatMap((item) => item.classroomId ?? []))];
    const [learners, classrooms] = await Promise.all([
      tx.$queryRaw<Array<{ id: string; name: string | null }>>`
        select id, coalesce(nullif(display_name, ''), first_name) as name from public.profiles
         where id = any(${learnerIds}::uuid[])
      `,
      tx.$queryRaw<Array<{ id: string; title: string }>>`
        select id, title from public.learning_spaces where id = any(${classroomIds}::uuid[])
      `,
    ]);
    return {
      of: (item: { learnerProfileId: string | null; classroomId: string | null }) => {
        const learner = learners.find((row) => row.id === item.learnerProfileId)?.name;
        const classroom = classrooms.find((row) => row.id === item.classroomId)?.title;
        return [learner, classroom].filter(Boolean).join(', ') || 'Lessons';
      },
    };
  }
}
