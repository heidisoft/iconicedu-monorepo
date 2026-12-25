import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  ReconciliationDifferenceVM,
  ReconciliationOverviewVM,
  ReconciliationRunVM,
} from '@iconicedu/shared-types';
import type { ProviderActivity } from '@iconicedu/api/modules/payments/stripe/stripe-connect.gateway';
import { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  compareProviderActivity,
  reconciliationDay,
  RECONCILIATION_PADDING_MS,
  type LedgerActivity,
} from './provider-reconciliation';
import { requireBillingStaff } from './require-billing-staff';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

/** Organizations reconciled per worker call; the worker runs every minute. */
const RUNS_PER_SWEEP = 3;
/** A failed day is tried again after this long. */
const RETRY_FAILED_AFTER_MINUTES = 60;
const RECENT_RUNS = 14;

type LedgerRow = {
  object_kind: 'payment' | 'refund';
  id: string;
  amount_minor: bigint;
  currency: string;
  occurred_at: Date;
};

function errorMessage(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

/**
 * TASK-028: once a day per organization, compare the previous UTC day's Stripe
 * payments and refunds with billing's records and keep each difference in the
 * staff exception list until staff resolve it.
 */
@Injectable()
export class ProviderReconciliationService {
  private readonly logger = new Logger(ProviderReconciliationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripePaymentProvider,
  ) {}

  /** Reconciles yesterday for organizations that have no completed run for it yet. */
  async runDue(now = new Date(), limit = RUNS_PER_SWEEP) {
    const gateway = this.stripe.gateway;
    if (!gateway) return { reconciled: 0, failed: 0 };
    const { runDate } = reconciliationDay(now);
    // Disconnected and never-finished accounts can't be read; restricted ones still take payments.
    const due = await this.prisma.$queryRaw<{ org_id: string; account_id: string }[]>`
      select p.org_id, p.external_account_id as account_id
      from public.org_payment_providers p
      where p.provider = 'stripe'
        and p.external_account_id is not null
        and p.status in ('active', 'restricted')
        and not exists (
          select 1 from public.billing_reconciliation_runs r
          where r.org_id = p.org_id and r.provider = 'stripe'
            and r.run_date = ${runDate}::date
            and (r.status <> 'failed'
              or r.created_at > ${now}::timestamptz - make_interval(mins => ${RETRY_FAILED_AFTER_MINUTES}::int))
        )
      order by p.org_id
      limit ${limit}::int`;

    let reconciled = 0;
    let failed = 0;
    for (const { org_id: orgId, account_id: accountId } of due) {
      const outcome = await this.reconcileOrg(orgId, accountId, now);
      if (outcome === 'failed') failed += 1;
      if (outcome === 'recorded') reconciled += 1;
    }
    return { reconciled, failed };
  }

  /**
   * Reconciles one organization's previous day. 'skipped' means a completed
   * run for the day already exists.
   */
  async reconcileOrg(
    orgId: string,
    accountId: string,
    now = new Date(),
  ): Promise<'recorded' | 'skipped' | 'failed'> {
    const gateway = this.stripe.gateway;
    if (!gateway) return 'skipped';
    const { runDate, from, to } = reconciliationDay(now);
    let provider: ProviderActivity[];
    try {
      provider = await gateway.listSucceededActivity({
        accountId,
        from: new Date(from.getTime() - RECONCILIATION_PADDING_MS),
        to: new Date(to.getTime() + RECONCILIATION_PADDING_MS),
      });
    } catch (error) {
      const message = errorMessage(error);
      this.logger.warn(
        `Reconciliation of org ${orgId} for ${runDate} failed: ${message}`,
      );
      await this.prisma.$executeRaw`
        insert into public.billing_reconciliation_runs
          (org_id, provider, provider_account_id, run_date, status, error)
        values (${orgId}::uuid, 'stripe', ${accountId}, ${runDate}::date, 'failed', ${message})`;
      return 'failed';
    }
    const recorded = await this.record(orgId, accountId, runDate, from, to, provider);
    return recorded ? 'recorded' : 'skipped';
  }

  private async record(
    orgId: string,
    accountId: string,
    runDate: string,
    from: Date,
    to: Date,
    provider: ProviderActivity[],
  ) {
    return this.prisma.$transaction(async (tx) => {
      const ledger = await this.readLedger(tx, orgId, accountId, from, to, provider);
      const differences = compareProviderActivity({ provider, ledger, from, to });
      const inDay = (at: Date) => at >= from && at < to;
      const [run] = await tx.$queryRaw<{ id: string }[]>`
        insert into public.billing_reconciliation_runs
          (org_id, provider, provider_account_id, run_date, status,
           provider_count, ledger_count, difference_count)
        values (${orgId}::uuid, 'stripe', ${accountId}, ${runDate}::date,
          ${differences.length ? 'differences' : 'clean'},
          ${provider.filter((item) => inDay(item.occurredAt)).length}::int,
          ${ledger.filter((item) => inDay(item.occurredAt)).length}::int,
          ${differences.length}::int)
        on conflict (org_id, provider, run_date) where status <> 'failed' do nothing
        returning id`;
      // Another worker completed the day first.
      if (!run) return false;
      for (const difference of differences) {
        await tx.billingReconciliationDifference.create({
          data: {
            orgId,
            runId: run.id,
            kind: difference.kind,
            objectKind: difference.objectKind,
            providerObjectId: difference.providerObjectId,
            providerAmountMinor:
              difference.providerAmountMinor === null
                ? null
                : BigInt(difference.providerAmountMinor),
            ledgerAmountMinor:
              difference.ledgerAmountMinor === null
                ? null
                : BigInt(difference.ledgerAmountMinor),
            currency: difference.currency,
            occurredAt: difference.occurredAt,
          },
        });
      }
      if (differences.length) {
        this.logger.warn(
          `Reconciliation of org ${orgId} for ${runDate} found ${differences.length} difference(s)`,
        );
      }
      return true;
    });
  }

  /**
   * Billing's Stripe payments and succeeded refunds in the padded window, plus
   * any the provider returned, so a payment recorded late still matches.
   */
  private async readLedger(
    tx: Prisma.TransactionClient,
    orgId: string,
    accountId: string,
    from: Date,
    to: Date,
    provider: ProviderActivity[],
  ): Promise<LedgerActivity[]> {
    const windowFrom = new Date(from.getTime() - RECONCILIATION_PADDING_MS);
    const windowTo = new Date(to.getTime() + RECONCILIATION_PADDING_MS);
    const paymentIds = provider
      .filter((p) => p.objectKind === 'payment')
      .map((p) => p.id);
    const refundIds = provider.filter((p) => p.objectKind === 'refund').map((p) => p.id);
    // ADR-035: Stripe moved the amount plus any card fee and its tax.
    const rows = await tx.$queryRaw<LedgerRow[]>`
      select 'payment' as object_kind, fp.stripe_payment_intent_id as id,
        fp.amount_minor + fp.card_fee_minor + fp.card_fee_tax_minor as amount_minor,
        fp.currency, fp.paid_at as occurred_at
      from public.family_payments fp
      where fp.org_id = ${orgId}::uuid and fp.stripe_account_id = ${accountId}
        and fp.status = 'paid' and fp.stripe_payment_intent_id is not null
        and ((fp.paid_at >= ${windowFrom} and fp.paid_at < ${windowTo})
          or fp.stripe_payment_intent_id = any(${paymentIds}::text[]))
      union all
      select 'payment', a.stripe_payment_intent_id,
        a.amount_minor + a.card_fee_minor + a.card_fee_tax_minor, a.currency,
        a.payment_verified_at
      from public.booking_checkout_attempts a
      where a.org_id = ${orgId}::uuid and a.stripe_account_id = ${accountId}
        and a.stripe_payment_intent_id is not null and a.payment_verified_at is not null
        and ((a.payment_verified_at >= ${windowFrom} and a.payment_verified_at < ${windowTo})
          or a.stripe_payment_intent_id = any(${paymentIds}::text[]))
      union all
      select 'refund', p.provider_refund_id, p.amount_minor + p.card_fee_refund_minor,
        b.currency, p.updated_at
      from public.credit_refund_portions p
      join public.family_billing_accounts b on b.id = p.billing_account_id
      where p.org_id = ${orgId}::uuid and p.stripe_account_id = ${accountId}
        and p.status = 'succeeded' and p.provider_refund_id is not null
        and ((p.updated_at >= ${windowFrom} and p.updated_at < ${windowTo})
          or p.provider_refund_id = any(${refundIds}::text[]))`;
    return rows.map((row) => ({
      objectKind: row.object_kind,
      id: row.id,
      amountMinor: Number(row.amount_minor),
      currency: row.currency,
      occurredAt: row.occurred_at,
    }));
  }

  /** The exception list: open differences (or all) and the recent runs. */
  async overview(
    authUserId: string,
    orgId: string,
    include: 'open' | 'all' = 'open',
  ): Promise<ReconciliationOverviewVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const [runs, differences] = await Promise.all([
      this.prisma.billingReconciliationRun.findMany({
        where: { orgId },
        orderBy: [{ runDate: 'desc' }, { createdAt: 'desc' }],
        take: RECENT_RUNS,
      }),
      this.prisma.$queryRaw<
        {
          id: string;
          run_date: Date;
          kind: ReconciliationDifferenceVM['kind'];
          object_kind: ReconciliationDifferenceVM['objectKind'];
          provider_object_id: string;
          provider_amount_minor: bigint | null;
          ledger_amount_minor: bigint | null;
          currency: string;
          occurred_at: Date;
          resolved_at: Date | null;
          resolution_note: string | null;
        }[]
      >`
        select d.id, r.run_date, d.kind, d.object_kind, d.provider_object_id,
          d.provider_amount_minor, d.ledger_amount_minor, d.currency, d.occurred_at,
          d.resolved_at, d.resolution_note
        from public.billing_reconciliation_differences d
        join public.billing_reconciliation_runs r on r.org_id = d.org_id and r.id = d.run_id
        where d.org_id = ${orgId}::uuid
          and (${include} = 'all' or d.resolved_at is null)
        order by d.resolved_at is null desc, d.occurred_at desc
        limit 200`,
    ]);
    return {
      runs: runs.map(
        (run): ReconciliationRunVM => ({
          id: run.id,
          runDate: run.runDate.toISOString().slice(0, 10),
          status: run.status as ReconciliationRunVM['status'],
          providerCount: run.providerCount,
          ledgerCount: run.ledgerCount,
          differenceCount: run.differenceCount,
          error: run.error,
          createdAt: run.createdAt.toISOString(),
        }),
      ),
      differences: differences.map((row) => ({
        id: row.id,
        runDate: row.run_date.toISOString().slice(0, 10),
        kind: row.kind,
        objectKind: row.object_kind,
        providerObjectId: row.provider_object_id,
        providerAmountMinor:
          row.provider_amount_minor === null ? null : Number(row.provider_amount_minor),
        ledgerAmountMinor:
          row.ledger_amount_minor === null ? null : Number(row.ledger_amount_minor),
        currency: row.currency,
        occurredAt: row.occurred_at.toISOString(),
        resolvedAt: row.resolved_at?.toISOString() ?? null,
        resolutionNote: row.resolution_note,
      })),
    };
  }

  /** Staff record what they did about a difference; it leaves the open list. */
  async resolve(authUserId: string, orgId: string, differenceId: string, note: string) {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    const trimmed = note.trim();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.billingReconciliationDifference.updateMany({
        where: { id: differenceId, orgId, resolvedAt: null },
        data: {
          resolvedAt: new Date(),
          resolvedByAccountId: staffId,
          resolutionNote: trimmed,
        },
      });
      if (!count) {
        const exists = await tx.billingReconciliationDifference.findFirst({
          where: { id: differenceId, orgId },
          select: { id: true },
        });
        if (!exists) throw new NotFoundException('Difference not found');
        throw new ConflictException('This difference is already resolved.');
      }
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: staffId,
        action: 'reconciliation_difference_resolved',
        targetId: differenceId,
        reason: trimmed,
        requestSource: 'billing-api',
        beforeValues: { resolved: false },
        afterValues: { resolved: true },
      });
    });
    return this.overview(authUserId, orgId, 'all');
  }
}
