import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { LegacyStripePayment as LegacyPaymentRow, Prisma } from '@prisma/client';
import type {
  FamilyCreditHistoryVM,
  LegacyImportRowStatus,
  LegacyImportRowVM,
  LegacyImportVM,
  LegacyPaymentLookupVM,
  LegacyPaymentRecordResultVM,
  LegacyPaymentVerification,
  LegacyPaymentVM,
  LessonCreditHistoryVM,
  LessonCreditSourceKind,
  RecordLegacyPaymentPayload,
} from '@iconicedu/shared-types';
import {
  assertTutoringBookingEnabled,
  requireGuardianForFamily,
} from '@iconicedu/api/modules/booking/booking-access';
import type { LegacyStripePayment } from '@iconicedu/api/modules/payments/stripe/stripe-connect.gateway';
import { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { documentOutstanding, reserveTopUpLessons } from './billing-documents.service';
import { ensureBillingAccount, postLedgerOperation } from './credit-ledger.repository';
import {
  DATE_PATTERN,
  LegacyPaymentProblem,
  csvRecords,
  importStatusOf,
  majorToMinor,
  planLegacySplit,
  type LegacySplit,
} from './legacy-payments';
import { requireBillingStaff } from './require-billing-staff';

type Tx = Prisma.TransactionClient;

const IMPORT_ROW_LIMIT = 500;
const HISTORY_LESSON_LIMIT = 100;

/** What Stripe (or staff, when Stripe cannot be read) says about the payment. */
interface Verified {
  sourceAccountId: string;
  transactionId: string;
  paymentIntentId: string | null;
  amountMinor: number;
  refundedMinor: number;
  currency: string;
  paidOn: string;
  verification: LegacyPaymentVerification;
  details: Record<string, unknown> | null;
}

interface Source {
  kind: 'manual' | 'csv';
  batchId?: string;
  fileName?: string;
}

function problemToHttp(problem: LegacyPaymentProblem): never {
  const body = { code: problem.code, message: problem.message };
  if (problem.code === 'unresolved') throw new NotFoundException(body);
  if (problem.code === 'duplicate' || problem.code === 'conflict')
    throw new ConflictException(body);
  if (problem.code === 'currency_mismatch') throw new ConflictException(body);
  throw new BadRequestException(body);
}

const day = (value: Date) => value.toISOString().slice(0, 10);

export function legacyPaymentVM(
  row: LegacyPaymentRow,
  classroomTitle: string | null = null,
): LegacyPaymentVM {
  return {
    id: row.id,
    familyId: row.familyId,
    classroomId: row.classroomId,
    classroomTitle,
    currency: row.currency,
    sourceAccountId: row.sourceAccountId,
    transactionId: row.transactionId,
    paymentLinkReference: row.paymentLinkReference,
    amountMinor: Number(row.amountMinor),
    refundedMinor: Number(row.refundedMinor),
    paidOn: day(row.paidOn),
    billDocumentId: row.billDocumentId,
    billAppliedMinor: Number(row.billAppliedMinor),
    creditMinor: Number(row.creditMinor),
    historicalMinor: Number(row.historicalMinor),
    coveredUntil: row.coveredUntil ? day(row.coveredUntil) : null,
    verification: row.verification as LegacyPaymentVerification,
    importSource: row.importSource as 'manual' | 'csv',
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * TASK-042: staff record payments families made through legacy Stripe Payment
 * Links, one at a time or from a CSV, with the same validation. A payment is
 * identified by the Stripe account it was paid to and its transaction id, so a
 * repeat (manual, import or retry) records it once. Only the verified part
 * that was not refunded or used for lessons before billing started becomes
 * spendable credit or pays a bill; the rest is history. Recording never
 * charges anyone. TASK-008: the family's per-lesson credit history.
 */
@Injectable()
export class LegacyPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripePaymentProvider,
  ) {}

  // ------------------------------------------------------------------ staff

  /** Prefills a payment from the organization's Stripe account when it can be read. */
  async lookup(
    authUserId: string,
    orgId: string,
    input: { sourceAccountId?: string; transactionId: string },
  ): Promise<LegacyPaymentLookupVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const transactionId = input.transactionId.trim();
    const connected = await this.connectedAccount(orgId);
    const sourceAccountId = input.sourceAccountId?.trim() || connected || '';
    const verifiable = this.canRead(connected, sourceAccountId);
    const found = verifiable
      ? await this.stripe.gateway!.retrieveLegacyPayment!({
          accountId: sourceAccountId,
          transactionId,
        })
      : null;
    return {
      sourceAccountId,
      transactionId,
      verifiable,
      found: Boolean(found),
      amountMinor: found?.amountMinor ?? null,
      refundedMinor: found?.refundedMinor ?? null,
      currency: found?.currency ?? null,
      paidOn: found ? day(found.paidAt) : null,
      paymentLinkId: found?.paymentLinkId ?? null,
    };
  }

  async record(
    authUserId: string,
    orgId: string,
    input: RecordLegacyPaymentPayload,
  ): Promise<LegacyPaymentRecordResultVM> {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    try {
      const verified = await this.verify(orgId, input);
      return await this.prisma.$transaction(
        (tx) => this.recordInTx(tx, staffId, orgId, input, verified, { kind: 'manual' }),
        { timeout: 30_000, maxWait: 5_000 },
      );
    } catch (error) {
      if (error instanceof LegacyPaymentProblem) problemToHttp(error);
      throw error;
    }
  }

  async list(authUserId: string, orgId: string, familyId?: string) {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    return { payments: await this.listFor(orgId, familyId) };
  }

  /**
   * CSV dry run and import. Every row goes through the single-entry rules; the
   * dry run reports what each row would do, and applying records only rows
   * that can be recorded. Rows already recorded are duplicates, so running
   * the same file again records nothing.
   */
  async importCsv(
    authUserId: string,
    orgId: string,
    input: { csv: string; fileName?: string; apply: boolean },
  ): Promise<LegacyImportVM> {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    let records: ReturnType<typeof csvRecords>;
    try {
      records = csvRecords(input.csv);
    } catch (error) {
      if (error instanceof LegacyPaymentProblem) problemToHttp(error);
      throw error;
    }
    if (records.length > IMPORT_ROW_LIMIT)
      throw new BadRequestException(
        `Import at most ${IMPORT_ROW_LIMIT} payments in one file.`,
      );
    const batchId = input.apply ? randomUUID() : null;
    const seen = new Set<string>();
    const rows: LegacyImportRowVM[] = [];
    for (const { line, record } of records) {
      const row: LegacyImportRowVM = {
        line,
        transactionId: record.transaction_id ?? null,
        familyId: record.family_id ?? null,
        status: 'invalid',
        message: null,
        amountMinor: null,
        creditMinor: 0,
        billAppliedMinor: 0,
        historicalMinor: 0,
        verification: null,
        recordedId: null,
      };
      rows.push(row);
      try {
        const payload = await this.payloadFromCsv(orgId, record);
        row.familyId = payload.familyId;
        const verified = await this.verify(orgId, payload);
        row.amountMinor = verified.amountMinor;
        row.verification = verified.verification;
        const key = `${verified.sourceAccountId}\u0000${verified.transactionId}`;
        if (seen.has(key))
          throw new LegacyPaymentProblem(
            'duplicate',
            'The same payment appears earlier in this file.',
          );
        seen.add(key);
        const outcome = await this.prisma.$transaction(
          (tx) =>
            this.recordInTx(
              tx,
              staffId,
              orgId,
              payload,
              verified,
              {
                kind: 'csv',
                batchId: batchId ?? undefined,
                fileName: input.fileName?.slice(0, 255),
              },
              !input.apply,
            ),
          { timeout: 30_000, maxWait: 5_000 },
        );
        if (outcome.duplicate)
          throw new LegacyPaymentProblem(
            'duplicate',
            'This payment is already recorded.',
          );
        const split: LegacySplit = {
          billAppliedMinor: outcome.payment.billAppliedMinor,
          creditMinor: outcome.payment.creditMinor,
          historicalMinor: outcome.payment.historicalMinor,
        };
        Object.assign(row, split);
        row.status = importStatusOf(verified.amountMinor, verified.refundedMinor, split);
        row.message =
          row.status === 'refunded'
            ? 'Fully refunded: recorded as history only.'
            : row.status === 'partial'
              ? 'Only part becomes credit or pays a bill; the rest is history.'
              : null;
        if (input.apply) row.recordedId = outcome.payment.id;
      } catch (error) {
        if (!(error instanceof LegacyPaymentProblem)) throw error;
        row.status =
          error.code === 'conflict' ? 'duplicate' : (error.code as LegacyImportRowStatus);
        row.message = error.message;
      }
    }
    const summary = Object.fromEntries(
      (
        [
          'ready',
          'partial',
          'refunded',
          'duplicate',
          'currency_mismatch',
          'unresolved',
          'invalid',
        ] as const
      ).map((status) => [status, rows.filter((row) => row.status === status).length]),
    ) as LegacyImportVM['summary'];
    return {
      applied: input.apply,
      fileName: input.fileName ?? null,
      batchId,
      summary,
      rows,
    };
  }

  async creditHistoryForStaff(
    authUserId: string,
    orgId: string,
    familyId: string,
    currency?: string,
  ) {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    return this.creditHistory(orgId, familyId, currency);
  }

  // ----------------------------------------------------------------- family

  async creditHistoryForFamily(
    authUserId: string,
    orgId: string,
    familyId: string,
    currency?: string,
  ) {
    await assertTutoringBookingEnabled(orgId);
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    return this.creditHistory(orgId, familyId, currency);
  }

  // ------------------------------------------------------------- internals

  private async connectedAccount(orgId: string) {
    const provider = await this.prisma.orgPaymentProvider.findUnique({
      where: { orgId_provider: { orgId, provider: 'stripe' } },
      select: { externalAccountId: true },
    });
    return provider?.externalAccountId ?? null;
  }

  private canRead(connected: string | null, sourceAccountId: string) {
    return Boolean(
      connected &&
      connected === sourceAccountId &&
      this.stripe.gateway?.retrieveLegacyPayment,
    );
  }

  /**
   * Reads the payment from Stripe when the organization's connected account
   * is the one it was paid to; otherwise uses what staff entered, reviewed
   * against evidence when there is any.
   */
  private async verify(
    orgId: string,
    input: RecordLegacyPaymentPayload,
  ): Promise<Verified> {
    const transactionId = input.transactionId?.trim();
    if (!transactionId)
      throw new LegacyPaymentProblem(
        'invalid',
        'A Stripe transaction id is required; a Payment Link URL is only a reference.',
      );
    if (/^(https?:|plink_)/i.test(transactionId))
      throw new LegacyPaymentProblem(
        'invalid',
        'Enter the payment’s transaction id (pi_, ch_ or cs_), not the Payment Link.',
      );
    const connected = await this.connectedAccount(orgId);
    const sourceAccountId = input.sourceAccountId?.trim() || connected;
    if (!sourceAccountId)
      throw new LegacyPaymentProblem(
        'invalid',
        'Enter the Stripe account the payment was made to.',
      );
    const staffCurrency = input.currency?.trim().toUpperCase();
    if (this.canRead(connected, sourceAccountId)) {
      const found: LegacyStripePayment | null = await this.stripe.gateway!
        .retrieveLegacyPayment!({
        accountId: sourceAccountId,
        transactionId,
      });
      if (!found)
        throw new LegacyPaymentProblem(
          'unresolved',
          'Stripe has no payment with this id on the organization’s account.',
        );
      if (found.status !== 'succeeded')
        throw new LegacyPaymentProblem('invalid', 'This Stripe payment did not succeed.');
      if (staffCurrency && staffCurrency !== found.currency)
        throw new LegacyPaymentProblem(
          'currency_mismatch',
          `Stripe recorded this payment in ${found.currency}, not ${staffCurrency}.`,
        );
      if (input.amountMinor !== undefined && input.amountMinor !== found.amountMinor)
        throw new LegacyPaymentProblem(
          'invalid',
          'The amount does not match what Stripe recorded.',
        );
      return {
        sourceAccountId,
        transactionId,
        paymentIntentId: found.paymentIntentId,
        amountMinor: found.amountMinor,
        refundedMinor: found.refundedMinor,
        currency: found.currency,
        paidOn: day(found.paidAt),
        verification: 'stripe_verified',
        details: {
          paymentIntentId: found.paymentIntentId,
          amountMinor: found.amountMinor,
          refundedMinor: found.refundedMinor,
          currency: found.currency,
          paidAt: found.paidAt.toISOString(),
          paymentLinkId: found.paymentLinkId,
        },
      };
    }
    if (input.amountMinor === undefined || !staffCurrency || !input.paidOn)
      throw new LegacyPaymentProblem(
        'invalid',
        'Stripe cannot be read for this account: enter the amount, currency and payment date.',
      );
    if (!/^[A-Z]{3}$/.test(staffCurrency))
      throw new LegacyPaymentProblem('invalid', 'The currency must be a 3-letter code.');
    if (!DATE_PATTERN.test(input.paidOn))
      throw new LegacyPaymentProblem('invalid', 'The payment date must be YYYY-MM-DD.');
    return {
      sourceAccountId,
      transactionId,
      paymentIntentId: transactionId.startsWith('pi_') ? transactionId : null,
      amountMinor: input.amountMinor,
      refundedMinor: input.refundedMinor ?? 0,
      currency: staffCurrency,
      paidOn: input.paidOn,
      verification: input.evidence?.trim() ? 'staff_reviewed' : 'unverified',
      details: null,
    };
  }

  private async recordInTx(
    tx: Tx,
    staffId: string,
    orgId: string,
    input: RecordLegacyPaymentPayload,
    verified: Verified,
    source: Source,
    dryRun = false,
  ): Promise<LegacyPaymentRecordResultVM> {
    const reason = input.reason?.trim();
    if (!reason) throw new LegacyPaymentProblem('invalid', 'A reason is required.');
    if (input.coveredUntil && !DATE_PATTERN.test(input.coveredUntil))
      throw new LegacyPaymentProblem('invalid', 'Covered until must be YYYY-MM-DD.');
    const [family] = await tx.$queryRaw<Array<{ id: string }>>`
      select id from public.families
       where org_id = ${orgId}::uuid and id = ${input.familyId}::uuid and deleted_at is null
    `;
    if (!family)
      throw new LegacyPaymentProblem(
        'unresolved',
        'No such family in this organization.',
      );

    let classroomTitle: string | null = null;
    let billingStart: string | null = null;
    if (input.classroomId) {
      const [classroom] = await tx.$queryRaw<
        Array<{
          title: string;
          familyId: string | null;
          currency: string | null;
          billingStart: Date | null;
        }>
      >`
        select space.title, enrollment.billing_family_id as "familyId", hold.currency,
               enrollment.billing_start_date as "billingStart"
          from public.learning_spaces space
          left join public.tutoring_enrollments enrollment
            on enrollment.org_id = space.org_id and enrollment.classroom_id = space.id
          left join public.booking_holds hold
            on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
         where space.org_id = ${orgId}::uuid and space.id = ${input.classroomId}::uuid
           and space.deleted_at is null
         order by enrollment.created_at desc nulls last
         limit 1
      `;
      if (!classroom)
        throw new LegacyPaymentProblem(
          'unresolved',
          'No such classroom in this organization.',
        );
      if (classroom.familyId && classroom.familyId !== input.familyId)
        throw new LegacyPaymentProblem(
          'unresolved',
          'This classroom is billed to another family.',
        );
      if (classroom.currency && classroom.currency !== verified.currency)
        throw new LegacyPaymentProblem(
          'currency_mismatch',
          `The classroom is billed in ${classroom.currency}; the payment was in ${verified.currency}.`,
        );
      classroomTitle = classroom.title;
      billingStart = classroom.billingStart ? day(classroom.billingStart) : null;
    }

    // Dedupe on the account the payment was made to and its transaction id.
    const existing = await tx.legacyStripePayment.findUnique({
      where: {
        orgId_sourceAccountId_transactionId: {
          orgId,
          sourceAccountId: verified.sourceAccountId,
          transactionId: verified.transactionId,
        },
      },
    });
    if (existing) {
      const same =
        existing.familyId === input.familyId &&
        Number(existing.amountMinor) === verified.amountMinor &&
        existing.currency === verified.currency;
      if (!same)
        throw new LegacyPaymentProblem(
          'conflict',
          'This Stripe payment is already recorded with different details.',
        );
      return { payment: legacyPaymentVM(existing, classroomTitle), duplicate: true };
    }
    if (verified.paymentIntentId) {
      const inApp = await tx.familyPayment.findFirst({
        where: {
          stripeAccountId: verified.sourceAccountId,
          stripePaymentIntentId: verified.paymentIntentId,
        },
        select: { id: true },
      });
      if (inApp)
        throw new LegacyPaymentProblem(
          'duplicate',
          'This Stripe payment was already received through the app.',
        );
    }

    const account = dryRun
      ? await tx.familyBillingAccount.findUnique({
          where: {
            orgId_familyId_currency: {
              orgId,
              familyId: input.familyId,
              currency: verified.currency,
            },
          },
          select: { id: true },
        })
      : await ensureBillingAccount(tx, {
          orgId,
          familyId: input.familyId,
          currency: verified.currency,
        });
    let billOutstanding: number | undefined;
    let billKind: string | null = null;
    if (input.allocation === 'bill') {
      if (!input.billDocumentId)
        throw new LegacyPaymentProblem('invalid', 'Choose the bill this payment paid.');
      const document = await tx.billingDocument.findFirst({
        where: { orgId, id: input.billDocumentId },
        select: { billingAccountId: true, status: true, kind: true, currency: true },
      });
      if (!document)
        throw new LegacyPaymentProblem(
          'unresolved',
          'No such bill in this organization.',
        );
      if (document.currency !== verified.currency)
        throw new LegacyPaymentProblem(
          'currency_mismatch',
          `The bill is in ${document.currency}; the payment was in ${verified.currency}.`,
        );
      if (document.billingAccountId !== account?.id)
        throw new LegacyPaymentProblem(
          'unresolved',
          'That bill belongs to another family.',
        );
      if (document.status !== 'issued' || document.kind === 'credit_note')
        throw new LegacyPaymentProblem(
          'invalid',
          'Only an issued, unpaid bill can be paid.',
        );
      billKind = document.kind;
      billOutstanding = await documentOutstanding(tx, input.billDocumentId);
    }
    const split = planLegacySplit({
      amountMinor: verified.amountMinor,
      refundedMinor: verified.refundedMinor,
      allocation: input.allocation,
      verification: verified.verification,
      creditMinor: input.creditMinor,
      billOutstandingMinor: billOutstanding,
    });
    // A payment that only covered lessons before billing started is history (plan §1.2).
    if (
      billingStart &&
      input.coveredUntil &&
      input.coveredUntil < billingStart &&
      split.creditMinor + split.billAppliedMinor > 0
    )
      throw new LegacyPaymentProblem(
        'invalid',
        'This payment covered lessons before billing started: record it as history.',
      );

    if (dryRun || !account)
      return {
        duplicate: false,
        payment: {
          id: '',
          familyId: input.familyId,
          classroomId: input.classroomId ?? null,
          classroomTitle,
          currency: verified.currency,
          sourceAccountId: verified.sourceAccountId,
          transactionId: verified.transactionId,
          paymentLinkReference: input.paymentLinkReference?.trim() || null,
          amountMinor: verified.amountMinor,
          refundedMinor: verified.refundedMinor,
          paidOn: verified.paidOn,
          billDocumentId: split.billAppliedMinor > 0 ? input.billDocumentId! : null,
          ...split,
          coveredUntil: input.coveredUntil ?? null,
          verification: verified.verification,
          importSource: source.kind,
          createdAt: new Date().toISOString(),
        },
      };
    const posted = split.creditMinor + split.billAppliedMinor;
    let familyPaymentId: string | null = null;
    if (posted > 0) {
      const actor = { kind: 'staff' as const, id: staffId };
      const payment = await tx.familyPayment.create({
        data: {
          orgId,
          billingAccountId: account.id,
          currency: verified.currency,
          provider: 'stripe',
          origin: 'legacy_link',
          quoteVersion: createHash('sha256')
            .update(`${verified.sourceAccountId}:${verified.transactionId}`)
            .digest('hex'),
          amountMinor: BigInt(posted),
          status: 'paid',
          paidAt: new Date(`${verified.paidOn}T00:00:00.000Z`),
          stripeAccountId: verified.sourceAccountId,
          stripePaymentIntentId: verified.paymentIntentId,
          externalReference: verified.transactionId.slice(0, 200),
        },
      });
      familyPaymentId = payment.id;
      const purchase = await postLedgerOperation(tx, {
        orgId,
        billingAccountId: account.id,
        operationKey: `legacy-payment:${verified.sourceAccountId}:${verified.transactionId}:purchase`,
        operation: { type: 'purchase', amountMinor: posted },
        actor,
        reason: `Legacy Stripe payment ${verified.transactionId}: ${reason}`,
        externalReference: verified.transactionId,
        requestSource: source.kind === 'csv' ? 'legacy-payment-import' : 'legacy-payment',
      });
      if (split.billAppliedMinor > 0) {
        // A top-up's share stays credit and reserves its lessons, as in settlement.
        const isTopUp = billKind === 'credit_top_up' || billKind === 'catch_up_top_up';
        const applied = isTopUp
          ? null
          : await postLedgerOperation(tx, {
              orgId,
              billingAccountId: account.id,
              operationKey: `legacy-payment:${verified.sourceAccountId}:${verified.transactionId}:bill`,
              operation: { type: 'applied_to_bill', amountMinor: split.billAppliedMinor },
              allocateFrom: purchase.postingId,
              actor,
              reason: `Legacy Stripe payment ${verified.transactionId} paid a bill: ${reason}`,
              requestSource:
                source.kind === 'csv' ? 'legacy-payment-import' : 'legacy-payment',
            });
        await tx.familyPaymentItem.create({
          data: {
            orgId,
            paymentId: payment.id,
            itemKind: 'document',
            documentId: input.billDocumentId!,
            quotedMinor: BigInt(split.billAppliedMinor),
            appliedMinor: BigInt(split.billAppliedMinor),
            ledgerPostingId: applied?.postingId ?? null,
            position: 0,
          },
        });
        if ((await documentOutstanding(tx, input.billDocumentId!)) <= 0) {
          await tx.billingDocument.update({
            where: { id: input.billDocumentId! },
            data: { status: 'paid', paidAt: new Date() },
          });
          if (isTopUp)
            await reserveTopUpLessons(tx, {
              orgId,
              billingAccountId: account.id,
              documentId: input.billDocumentId!,
            });
        }
      }
      await tx.familyPayment.update({
        where: { id: payment.id },
        data: {
          settledAt: new Date(),
          purchasePostingId: purchase.postingId,
          unappliedMinor: 0n,
        },
      });
    }

    const row = await tx.legacyStripePayment.create({
      data: {
        orgId,
        familyId: input.familyId,
        billingAccountId: account.id,
        currency: verified.currency,
        classroomId: input.classroomId ?? null,
        sourceAccountId: verified.sourceAccountId,
        transactionId: verified.transactionId,
        paymentLinkReference: input.paymentLinkReference?.trim().slice(0, 500) || null,
        amountMinor: BigInt(verified.amountMinor),
        refundedMinor: BigInt(verified.refundedMinor),
        paidOn: new Date(`${verified.paidOn}T00:00:00.000Z`),
        billDocumentId: split.billAppliedMinor > 0 ? input.billDocumentId! : null,
        billAppliedMinor: BigInt(split.billAppliedMinor),
        creditMinor: BigInt(split.creditMinor),
        historicalMinor: BigInt(split.historicalMinor),
        coveredUntil: input.coveredUntil
          ? new Date(`${input.coveredUntil}T00:00:00.000Z`)
          : null,
        verification: verified.verification,
        evidence: input.evidence?.trim().slice(0, 2000) || null,
        verifiedDetails: (verified.details ?? undefined) as
          | Prisma.InputJsonValue
          | undefined,
        familyPaymentId,
        importSource: source.kind,
        importBatchId: source.kind === 'csv' ? source.batchId! : null,
        importFileName: source.fileName ?? null,
        recordedByAccountId: staffId,
        reason,
      },
    });
    await tx.billingAuditEvent.create({
      data: {
        orgId,
        actorKind: 'staff',
        actorId: staffId,
        action: 'legacy_payment_recorded',
        targetId: row.id,
        reason,
        requestSource: source.kind === 'csv' ? 'legacy-payment-import' : 'billing-api',
        beforeValues: {},
        afterValues: {
          familyId: input.familyId,
          sourceAccountId: verified.sourceAccountId,
          transactionId: verified.transactionId,
          amountMinor: verified.amountMinor,
          refundedMinor: verified.refundedMinor,
          currency: verified.currency,
          paidOn: verified.paidOn,
          ...split,
          verification: verified.verification,
          importSource: source.kind,
          importBatchId: source.batchId ?? null,
          importFileName: source.fileName ?? null,
          familyPaymentId,
        },
      },
    });
    return { payment: legacyPaymentVM(row, classroomTitle), duplicate: false };
  }

  /** A CSV row as a single-entry payload; amounts are in major units. */
  private async payloadFromCsv(
    orgId: string,
    record: Partial<Record<string, string>>,
  ): Promise<RecordLegacyPaymentPayload> {
    const allocation = record.allocation?.toLowerCase();
    if (allocation !== 'bill' && allocation !== 'credit' && allocation !== 'history')
      throw new LegacyPaymentProblem(
        'invalid',
        'Allocation must be bill, credit or history.',
      );
    let familyId = record.family_id;
    if (!familyId && record.guardian_email) {
      const families = await this.prisma.$queryRaw<Array<{ familyId: string }>>`
        select distinct link.family_id as "familyId"
          from public.accounts guardian
          join public.family_links link on link.org_id = guardian.org_id
           and link.guardian_account_id = guardian.id and link.deleted_at is null
           and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
          join public.families family on family.org_id = link.org_id
           and family.id = link.family_id and family.deleted_at is null
         where guardian.org_id = ${orgId}::uuid and guardian.deleted_at is null
           and lower(guardian.email) = lower(${record.guardian_email})
      `;
      if (families.length > 1)
        throw new LegacyPaymentProblem(
          'unresolved',
          'This guardian pays for more than one family: give the family id.',
        );
      familyId = families[0]?.familyId;
    }
    if (!familyId || !/^[0-9a-f-]{36}$/i.test(familyId))
      throw new LegacyPaymentProblem('unresolved', 'No matching family.');
    for (const key of ['classroom_id', 'bill_document_id'] as const)
      if (record[key] && !/^[0-9a-f-]{36}$/i.test(record[key]!))
        throw new LegacyPaymentProblem('unresolved', `${key} is not a valid id.`);
    const currency = record.currency?.toUpperCase();
    const minor = (key: 'amount' | 'refunded' | 'credit_amount') => {
      const value = record[key];
      if (value === undefined) return undefined;
      if (!currency)
        throw new LegacyPaymentProblem('invalid', `Give a currency for the ${key}.`);
      const amount = majorToMinor(value, currency);
      if (amount === null)
        throw new LegacyPaymentProblem('invalid', `${key} is not an amount.`);
      return amount;
    };
    return {
      familyId,
      classroomId: record.classroom_id,
      sourceAccountId: record.stripe_account,
      transactionId: record.transaction_id ?? '',
      paymentLinkReference: record.payment_link,
      amountMinor: minor('amount'),
      currency,
      refundedMinor: minor('refunded'),
      paidOn: record.paid_on,
      allocation,
      billDocumentId: record.bill_document_id,
      creditMinor: minor('credit_amount'),
      coveredUntil: record.covered_until,
      evidence: record.evidence,
      reason: 'Legacy Payment Link import',
    };
  }

  private async listFor(orgId: string, familyId?: string, currency?: string) {
    const rows = await this.prisma.legacyStripePayment.findMany({
      where: {
        orgId,
        ...(familyId ? { familyId } : {}),
        ...(currency ? { currency } : {}),
      },
      orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
    const classroomIds = [...new Set(rows.flatMap((row) => row.classroomId ?? []))];
    const titles = classroomIds.length
      ? await this.prisma.$queryRaw<Array<{ id: string; title: string }>>`
          select id, title from public.learning_spaces
           where org_id = ${orgId}::uuid and id = any(${classroomIds}::uuid[])
        `
      : [];
    const titleOf = new Map(titles.map((row) => [row.id, row.title]));
    return rows.map((row) =>
      legacyPaymentVM(
        row,
        row.classroomId ? (titleOf.get(row.classroomId) ?? null) : null,
      ),
    );
  }

  /**
   * TASK-008: which payment paid which lesson. A lesson-credit lesson is
   * traced through the ledger allocations of its use (net of any reversal) to
   * the postings that funded it; a pay-after lesson to the bill that charged it.
   */
  async creditHistory(
    orgId: string,
    familyId: string,
    currency?: string,
  ): Promise<FamilyCreditHistoryVM> {
    const accounts = await this.prisma.familyBillingAccount.findMany({
      where: {
        orgId,
        familyId,
        ...(currency ? { currency: currency.toUpperCase() } : {}),
      },
      orderBy: { createdAt: 'asc' },
    });
    const account = accounts[0];
    const chosenCurrency = account?.currency ?? currency?.toUpperCase() ?? '';
    if (!account)
      return { familyId, currency: chosenCurrency, legacyPayments: [], lessons: [] };
    const credit = await this.prisma.$queryRaw<
      Array<{
        enrollmentId: string;
        occurrenceKey: Date;
        classroomTitle: string | null;
        learnerName: string | null;
        timezone: string | null;
        sourceEntry: string;
        sourceKey: string;
        sourceReference: string | null;
        sourceCreatedAt: Date;
        paymentOrigin: string | null;
        paymentPaidAt: Date | null;
        legacyTransaction: string | null;
        amount: bigint;
      }>
    >`
      select posting.enrollment_id as "enrollmentId", posting.occurrence_key as "occurrenceKey",
             space.title as "classroomTitle",
             coalesce(nullif(learner.display_name, ''), learner.first_name) as "learnerName",
             enrollment.policy_snapshot ->> 'billingTimezone' as timezone,
             source.entry_type as "sourceEntry", source.operation_key as "sourceKey",
             source.external_reference as "sourceReference", source.created_at as "sourceCreatedAt",
             payment.origin as "paymentOrigin", payment.paid_at as "paymentPaidAt",
             legacy.transaction_id as "legacyTransaction",
             sum(allocation.amount)::bigint as amount
        from public.billing_ledger_postings posting
        join public.billing_credit_allocations allocation on allocation.target_posting_id = posting.id
        join public.billing_ledger_postings source on source.id = allocation.source_posting_id
        join public.tutoring_enrollments enrollment on enrollment.id = posting.enrollment_id
        left join public.learning_spaces space on space.id = enrollment.classroom_id
        left join public.profiles learner on learner.id = enrollment.learner_profile_id
        left join public.family_payments payment
          on payment.org_id = source.org_id and payment.purchase_posting_id = source.id
        left join public.legacy_stripe_payments legacy
          on legacy.org_id = payment.org_id and legacy.family_payment_id = payment.id
       where posting.org_id = ${orgId}::uuid and posting.billing_account_id = ${account.id}::uuid
         and posting.enrollment_id is not null
         and (posting.entry_type = 'use' or (posting.entry_type = 'reversal' and exists (
               select 1 from public.billing_ledger_postings original
                where original.id = posting.reverses_posting_id and original.entry_type = 'use')))
       group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12
      having sum(allocation.amount) <> 0
       order by 2 desc
    `;
    const bills = await this.prisma.$queryRaw<
      Array<{
        enrollmentId: string;
        occurrenceKey: Date;
        classroomTitle: string | null;
        learnerName: string | null;
        timezone: string | null;
        amount: bigint;
        documentNumber: bigint | null;
        documentStatus: string;
        documentPaidAt: Date | null;
      }>
    >`
      select charge.enrollment_id as "enrollmentId", charge.occurrence_key as "occurrenceKey",
             space.title as "classroomTitle",
             coalesce(nullif(learner.display_name, ''), learner.first_name) as "learnerName",
             enrollment.policy_snapshot ->> 'billingTimezone' as timezone,
             line.amount_minor as amount, document.number as "documentNumber",
             document.status as "documentStatus", document.paid_at as "documentPaidAt"
        from public.billing_document_lines line
        join public.billing_documents document on document.id = line.document_id
        join public.lesson_charges charge on charge.id = line.lesson_charge_id
        join public.tutoring_enrollments enrollment on enrollment.id = charge.enrollment_id
        left join public.learning_spaces space on space.id = enrollment.classroom_id
        left join public.profiles learner on learner.id = enrollment.learner_profile_id
       where document.org_id = ${orgId}::uuid and document.billing_account_id = ${account.id}::uuid
         and document.status in ('issued', 'paid') and line.line_kind = 'lesson'
         and not exists (
           select 1 from public.billing_document_lines adjustment
            where adjustment.adjusts_line_id = line.id
         )
       order by charge.occurrence_key desc
       limit ${HISTORY_LESSON_LIMIT}
    `;
    const lessons = new Map<string, LessonCreditHistoryVM>();
    const localDate = (at: Date, timezone: string | null) => {
      try {
        return new Intl.DateTimeFormat('en-CA', {
          timeZone: timezone ?? 'UTC',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(at);
      } catch {
        return day(at);
      }
    };
    for (const row of credit) {
      const key = `${row.enrollmentId}:${row.occurrenceKey.toISOString()}`;
      const lesson = lessons.get(key) ?? {
        enrollmentId: row.enrollmentId,
        occurrenceKey: row.occurrenceKey.toISOString(),
        lessonDate: localDate(row.occurrenceKey, row.timezone),
        classroomTitle: row.classroomTitle,
        learnerName: row.learnerName,
        paymentOption: 'lesson_credit' as const,
        amountMinor: 0,
        status: 'paid' as const,
        sources: [],
      };
      const amount = Number(row.amount);
      const kind: LessonCreditSourceKind = row.legacyTransaction
        ? 'legacy_payment'
        : row.sourceKey.endsWith(':opening-credit')
          ? 'opening_credit'
          : row.sourceEntry === 'promotional_grant'
            ? 'promotion'
            : row.sourceEntry === 'staff_adjustment'
              ? 'adjustment'
              : 'payment';
      const LABELS: Record<LessonCreditSourceKind, string> = {
        payment: 'Payment',
        legacy_payment: 'Earlier payment link',
        opening_credit: 'Credit carried over',
        promotion: 'Promotional credit',
        adjustment: 'Credit from staff',
        bill: 'Bill',
      };
      lesson.amountMinor += amount;
      lesson.sources.push({
        kind,
        label: LABELS[kind],
        reference: row.legacyTransaction ?? row.sourceReference,
        paidAt: (row.paymentPaidAt ?? row.sourceCreatedAt).toISOString(),
        amountMinor: amount,
      });
      lessons.set(key, lesson);
    }
    for (const row of bills) {
      const key = `${row.enrollmentId}:${row.occurrenceKey.toISOString()}`;
      if (lessons.has(key)) continue;
      const amount = Number(row.amount);
      lessons.set(key, {
        enrollmentId: row.enrollmentId,
        occurrenceKey: row.occurrenceKey.toISOString(),
        lessonDate: localDate(row.occurrenceKey, row.timezone),
        classroomTitle: row.classroomTitle,
        learnerName: row.learnerName,
        paymentOption: 'pay_after',
        amountMinor: amount,
        status: row.documentStatus === 'paid' ? 'paid' : 'unpaid',
        sources: [
          {
            kind: 'bill',
            label: row.documentNumber ? `Bill #${row.documentNumber}` : 'Bill',
            reference: null,
            paidAt: row.documentPaidAt?.toISOString() ?? null,
            amountMinor: amount,
          },
        ],
      });
    }
    return {
      familyId,
      currency: account.currency,
      legacyPayments: await this.listFor(orgId, familyId, account.currency),
      lessons: [...lessons.values()]
        .sort((a, b) => b.occurrenceKey.localeCompare(a.occurrenceKey))
        .slice(0, HISTORY_LESSON_LIMIT),
    };
  }
}
