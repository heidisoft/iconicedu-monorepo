'use client';

import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import type {
  MarginReportGroup,
  MarginReportVM,
  StaffCoverUpVM,
  TutorEarningsReportVM,
  TutorEarningsTotalsVM,
  TutorPayoutMethod,
  TutorPayoutVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  AdminField,
  AdminNativeSelect,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import {
  ADMIN_LIST_CLASS,
  ADMIN_SURFACE_CLASS,
  ADMIN_TABLE_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  downloadCsv,
  PAYOUT_METHOD_LABELS,
  staffTutorEarningsApi,
  type StaffTutorEarningsApi,
} from '@iconicedu/web/lib/billing/tutor-earnings.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { ActionStatus, useStaffAction } from './use-staff-action';
import { useBillingActions } from './billing-actions';

const currentMonth = () => new Date().toISOString().slice(0, 7);

/**
 * ADR-040 §7: Billing → Tutor earnings is four sections, each its own page in the
 * billing menu: this month's pay by tutor, cover-ups owed, payouts to tutors, and
 * the margin. No fee is added to or taken from tutor pay anywhere (ADR-040 §6).
 */
interface TutorPanelProps {
  orgId?: string;
  /** Test seam; defaults to the signed-in API client. */
  earningsApi?: StaffTutorEarningsApi;
}

function useEarningsApi({ orgId, earningsApi }: TutorPanelProps) {
  return useMemo(
    () =>
      earningsApi ??
      staffTutorEarningsApi(createApiClient(createSupabaseBrowserClient()), orgId ?? ''),
    [earningsApi, orgId],
  );
}

function PanelHeading({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-1">
        <h2 id={id} className="text-base font-semibold tracking-tight">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  );
}

function MonthField({
  value,
  onChange,
}: {
  value: string;
  onChange: (month: string) => void;
}) {
  const fid = useId();
  return (
    <AdminField id={`${fid}-month`} label="Month">
      <Input
        id={`${fid}-month`}
        type="month"
        value={value}
        onChange={(event) => event.target.value && onChange(event.target.value)}
      />
    </AdminField>
  );
}

/** This month: estimated pay by tutor, and the payroll CSV (TASK-031). */
export function TutorEarningsPanel(props: TutorPanelProps) {
  const api = useEarningsApi(props);
  const [month, setMonth] = useState(currentMonth);
  const [report, setReport] = useState<TutorEarningsReportVM>();
  const { busy, error, notice, run } = useStaffAction();

  useEffect(() => {
    void run(() => api.report(month), {
      fallback: 'Could not load tutor earnings.',
      keepMessages: true,
    }).then((result) => result && setReport(result));
  }, [api, month, run]);

  async function exportCsv() {
    const file = await run(() => api.exportPayroll(month), {
      fallback: 'Could not export the payroll CSV.',
    });
    if (file) downloadCsv(file);
  }

  return (
    <section aria-labelledby="tutor-earnings-heading" className="space-y-6">
      <PanelHeading
        id="tutor-earnings-heading"
        title="Tutor earnings"
        description="What each tutor earned this month: payable now, waiting for a family to pay, and already paid out."
      >
        <div className={adminFieldRowClass}>
          <MonthField value={month} onChange={setMonth} />
          <Button type="button" disabled={busy} onClick={() => void exportCsv()}>
            Export payroll CSV
          </Button>
        </div>
      </PanelHeading>
      <ActionStatus error={error} notice={notice} />

      <div>
        <table className={cn(ADMIN_TABLE_CLASS, 'w-full text-left text-sm')}>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 pr-3">Tutor</th>
              <th className="py-1 pr-3">Earned</th>
              <th className="py-1 pr-3">Payable</th>
              <th className="py-1 pr-3">Waiting for family payment</th>
              <th className="py-1 pr-3">Pending</th>
              <th className="py-1 pr-3">Adjustments</th>
              <th className="py-1 pr-3">Paid out</th>
            </tr>
          </thead>
          <tbody>
            {report?.rows.map((row) => {
              // ADR-026: a tutor paid in another currency also shows the billing-currency equivalent.
              const money = (
                amount: number,
                total?: Exclude<keyof TutorEarningsTotalsVM, 'notPaidCount'>,
              ) => (
                <>
                  {formatMinor(amount, row.currency)}
                  {total && row.billingCurrency && row.billingTotals && (
                    <span className="block text-xs text-muted-foreground">
                      {formatMinor(row.billingTotals[total], row.billingCurrency)}
                    </span>
                  )}
                </>
              );
              return (
                <tr key={`${row.tutorProfileId}-${row.currency}`} className="border-t">
                  <td className="py-1 pr-3">
                    {row.tutorName ?? 'Tutor'}
                    {row.billingCurrency && (
                      <span className="block text-xs text-muted-foreground">
                        Paid in {row.currency}
                      </span>
                    )}
                  </td>
                  <td className="py-1 pr-3">
                    {money(row.totals.earnedMinor, 'earnedMinor')}
                  </td>
                  <td className="py-1 pr-3">
                    {money(row.totals.payableMinor, 'payableMinor')}
                  </td>
                  <td className="py-1 pr-3">
                    {money(row.totals.waitingMinor, 'waitingMinor')}
                  </td>
                  <td className="py-1 pr-3">
                    {money(row.totals.pendingMinor, 'pendingMinor')}
                  </td>
                  <td className="py-1 pr-3">
                    {money(row.totals.adjustmentsMinor, 'adjustmentsMinor')}
                  </td>
                  <td className="py-1 pr-3">{money(row.paidOutMinor)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {report && report.rows.length === 0 && (
          <p className="text-sm text-muted-foreground">No tutor earnings this month.</p>
        )}
      </div>
    </section>
  );
}

/** Lessons a covering tutor still owes minutes on (TASK-030). */
export function TutorCoverUpsPanel(props: TutorPanelProps) {
  const api = useEarningsApi(props);
  const [coverUps, setCoverUps] = useState<StaffCoverUpVM[]>();
  const { busy, error, notice, run } = useStaffAction();
  const { close: canClose } = useBillingActions();

  const load = useCallback(async () => {
    const result = await run(() => api.coverUps(), {
      fallback: 'Could not load cover-ups.',
      keepMessages: true,
    });
    if (result) setCoverUps(result.coverUps);
  }, [api, run]);

  useEffect(() => {
    void load();
  }, [load]);

  async function resolve(cover: StaffCoverUpVM, action: 'confirm' | 'credit') {
    const reason =
      action === 'confirm'
        ? 'Cover-up delivered'
        : 'Cover-up not delivered; minutes returned to the family';
    const done = await run(() => api.resolveCoverUp(cover.id, { action, reason }), {
      fallback: 'Could not update the cover-up.',
      done:
        action === 'confirm' ? 'Cover-up confirmed.' : 'Credit returned to the family.',
    });
    if (done) await load();
  }

  return (
    <section aria-labelledby="tutor-cover-ups-heading" className="space-y-6">
      <PanelHeading
        id="tutor-cover-ups-heading"
        title="Cover-ups owed"
        description="Minutes a tutor still owes a learner after a short lesson. Confirm them once delivered, or return the family's share as credit."
      />
      <ActionStatus error={error} notice={notice} />
      <div className={cn(ADMIN_SURFACE_CLASS, 'space-y-3')}>
        {coverUps?.length === 0 && (
          <p className="text-sm text-muted-foreground">No cover-ups are owed.</p>
        )}
        <ul className={ADMIN_LIST_CLASS}>
          {(coverUps ?? []).map((cover) => (
            <li key={cover.id} className="space-y-1 px-5 py-4 text-sm">
              <div>
                {cover.coveringTutorName ?? 'Tutor'} owes {cover.missingMinutes} minutes
                to {cover.learnerName ?? 'a learner'} (lesson on{' '}
                {cover.startAt.slice(0, 10)}) by {cover.deadline}
                {cover.overdue && (
                  <Badge variant="destructive" className="ml-2">
                    Overdue
                  </Badge>
                )}
              </div>
              {canClose && (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void resolve(cover, 'confirm')}
                  >
                    Confirm delivered
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void resolve(cover, 'credit')}
                  >
                    Return {formatMinor(cover.familyShareMinor, cover.currency)} as credit
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** Payouts to tutors, recorded outside the app, voided or corrected (TASK-031). */
export function TutorPayoutsPanel(props: TutorPanelProps) {
  const fid = useId();
  const api = useEarningsApi(props);
  const [month, setMonth] = useState(currentMonth);
  const [report, setReport] = useState<TutorEarningsReportVM>();
  const [payouts, setPayouts] = useState<TutorPayoutVM[]>([]);
  const [voiding, setVoiding] = useState<string | null>(null);
  const { busy, error, notice, run } = useStaffAction();
  const { close: canClose } = useBillingActions();

  const load = useCallback(async () => {
    const result = await run(() => Promise.all([api.report(month), api.payouts(month)]), {
      fallback: 'Could not load payouts.',
      keepMessages: true,
    });
    if (!result) return;
    setReport(result[0]);
    setPayouts(result[1].payouts);
  }, [api, month, run]);

  useEffect(() => {
    void load();
  }, [load]);

  async function recordPayout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const [tutorProfileId, currency] = String(form.get('tutor') ?? '').split('|');
    const amount = Math.round(Number(form.get('amount')) * 100);
    if (!tutorProfileId || !currency || !(amount > 0)) return;
    const target = event.currentTarget;
    const done = await run(
      () =>
        api.recordPayout({
          tutorProfileId,
          currency,
          amountMinor: amount,
          paidOn: String(form.get('paidOn')),
          method: String(form.get('method')) as TutorPayoutMethod,
          reference: String(form.get('reference') ?? '').trim() || undefined,
          periodMonth: month,
        }),
      { fallback: 'Could not record the payout.', done: 'Payout recorded.' },
    );
    if (done) {
      target.reset();
      await load();
    }
  }

  async function voidPayout(event: FormEvent<HTMLFormElement>, payout: TutorPayoutVM) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reason = String(form.get('reason') ?? '').trim();
    const corrected = String(form.get('corrected') ?? '').trim();
    const amount = corrected ? Math.round(Number(corrected) * 100) : null;
    if (!reason || (amount !== null && !(amount > 0))) return;
    const done = await run(
      () =>
        api.voidPayout(payout.id, {
          reason,
          ...(amount !== null
            ? {
                replacement: {
                  currency: payout.currency,
                  amountMinor: amount,
                  paidOn: payout.paidOn,
                  method: payout.method,
                  reference: payout.reference ?? undefined,
                  periodMonth: payout.periodMonth ?? undefined,
                },
              }
            : {}),
        }),
      {
        fallback: 'Could not void the payout.',
        done: amount !== null ? 'Payout corrected.' : 'Payout voided.',
      },
    );
    if (done) {
      setVoiding(null);
      await load();
    }
  }

  return (
    <section aria-labelledby="tutor-payouts-heading" className="space-y-6">
      <PanelHeading
        id="tutor-payouts-heading"
        title="Tutor payouts"
        description="Pay tutors outside the app, then record each payout here. A wrong one is voided or corrected, never deleted."
      >
        <MonthField value={month} onChange={setMonth} />
      </PanelHeading>
      <ActionStatus error={error} notice={notice} />
      <div className={cn(ADMIN_SURFACE_CLASS, 'space-y-3')}>
        {payouts.length === 0 && (
          <p className="text-sm text-muted-foreground">No payouts this month.</p>
        )}
        {canClose && (
          <form
            aria-label="Record a payout"
            className={adminFieldRowClass}
            onSubmit={(event) => void recordPayout(event)}
          >
            <AdminField id={`${fid}-recordPayout-tutor`} label="Tutor" required>
              <AdminNativeSelect id={`${fid}-recordPayout-tutor`} name="tutor" required>
                {report?.rows.map((row) => (
                  <option
                    key={`${row.tutorProfileId}-${row.currency}`}
                    value={`${row.tutorProfileId}|${row.currency}`}
                  >
                    {row.tutorName ?? 'Tutor'} ({row.currency})
                  </option>
                ))}
              </AdminNativeSelect>
            </AdminField>
            <AdminField id={`${fid}-recordPayout-amount`} label="Amount" required>
              <Input
                id={`${fid}-recordPayout-amount`}
                name="amount"
                type="number"
                min="0.01"
                step="0.01"
                required
              />
            </AdminField>
            <AdminField id={`${fid}-recordPayout-paidOn`} label="Paid on" required>
              <Input
                id={`${fid}-recordPayout-paidOn`}
                name="paidOn"
                type="date"
                defaultValue={new Date().toISOString().slice(0, 10)}
                required
              />
            </AdminField>
            <AdminField id={`${fid}-recordPayout-method`} label="Method">
              <AdminNativeSelect id={`${fid}-recordPayout-method`} name="method">
                {Object.entries(PAYOUT_METHOD_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </AdminNativeSelect>
            </AdminField>
            <AdminField id={`${fid}-recordPayout-reference`} label="Reference">
              <Input
                id={`${fid}-recordPayout-reference`}
                name="reference"
                maxLength={200}
              />
            </AdminField>
            <AdminSubmitButton pending={busy} disabled={!report?.rows.length}>
              Record payout
            </AdminSubmitButton>
          </form>
        )}
        <ul className="space-y-1 text-sm">
          {payouts.map((payout) => (
            <li key={payout.id} className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={payout.voided ? 'text-muted-foreground line-through' : ''}
                >
                  {payout.paidOn}: {payout.tutorName ?? 'Tutor'}{' '}
                  {formatMinor(payout.amountMinor, payout.currency)} by{' '}
                  {PAYOUT_METHOD_LABELS[payout.method]}
                  {payout.reference ? ` (${payout.reference})` : ''}
                </span>
                {payout.voided ? (
                  <Badge variant="outline">Voided: {payout.voided.reason}</Badge>
                ) : null}
                {payout.replacesPayoutId ? (
                  <Badge variant="secondary">Correction</Badge>
                ) : null}
                {canClose && !payout.voided && voiding !== payout.id ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setVoiding(payout.id)}
                  >
                    Void or correct
                  </Button>
                ) : null}
              </div>
              {canClose && voiding === payout.id ? (
                <form
                  aria-label="Void a payout"
                  className={adminFieldRowClass}
                  onSubmit={(event) => void voidPayout(event, payout)}
                >
                  <AdminField id={`${fid}-voidPayout-reason`} label="Reason" required>
                    <Input
                      id={`${fid}-voidPayout-reason`}
                      name="reason"
                      maxLength={1000}
                      required
                    />
                  </AdminField>
                  <AdminField id={`${fid}-voidPayout-corrected`} label="Corrected amount">
                    <Input
                      id={`${fid}-voidPayout-corrected`}
                      name="corrected"
                      aria-label="Corrected amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                    />
                  </AdminField>
                  <AdminSubmitButton pending={busy} size="sm">
                    Void payout
                  </AdminSubmitButton>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setVoiding(null)}
                  >
                    Cancel
                  </Button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** What families paid less tutor pay, by tutor, subject or classroom (TASK-031). */
export function TutorMarginPanel(props: TutorPanelProps) {
  const api = useEarningsApi(props);
  const orgSlug = useParams<{ orgSlug?: string }>()?.orgSlug;
  const [month, setMonth] = useState(currentMonth);
  const [groupBy, setGroupBy] = useState<MarginReportGroup>('tutor');
  const [margins, setMargins] = useState<MarginReportVM>();
  const { error, notice, run } = useStaffAction();

  useEffect(() => {
    void run(() => api.margins(month, groupBy), {
      fallback: 'Could not load the margin.',
      keepMessages: true,
    }).then((result) => result && setMargins(result));
  }, [api, month, groupBy, run]);

  return (
    <section aria-labelledby="tutor-margin-heading" className="space-y-6">
      <PanelHeading
        id="tutor-margin-heading"
        title="Margin"
        description="What families paid less tutor pay, before Stripe's fees."
      >
        <MonthField value={month} onChange={setMonth} />
      </PanelHeading>
      <ActionStatus error={error} notice={notice} />
      <div className="space-y-3">
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Group by"
        >
          {(['tutor', 'subject', 'classroom'] as const).map((group) => (
            <Button
              key={group}
              type="button"
              size="sm"
              variant={group === groupBy ? 'default' : 'outline'}
              aria-pressed={group === groupBy}
              onClick={() => setGroupBy(group)}
            >
              By {group}
            </Button>
          ))}
        </div>
        <ul className="space-y-1 text-sm">
          {margins?.rows.map((row) => (
            <li key={`${row.groupId}-${row.currency}`}>
              {row.groupName ?? 'Unassigned'}: {row.lessonCount} lessons, margin{' '}
              {formatMinor(row.marginMinor, row.currency)}, discounts{' '}
              {formatMinor(row.discountMinor, row.currency)},{' '}
              {row.lateCancelCostMinor > 0
                ? `late-cancellation pay ${formatMinor(row.lateCancelCostMinor, row.currency)}, `
                : ''}
              net {formatMinor(row.netMarginMinor, row.currency)}
              {row.lossLessonCount > 0 && (
                <Badge variant="destructive" className="ml-2">
                  {row.lossLessonCount} at a loss
                </Badge>
              )}
            </li>
          ))}
        </ul>
        {margins && margins.rows.length === 0 && (
          <p className="text-sm text-muted-foreground">No lessons this month.</p>
        )}
        <p className="text-sm text-muted-foreground">
          Stripe&apos;s fees come out of the academy&apos;s payouts, never out of tutor
          pay. They are reported under{' '}
          {orgSlug ? (
            <Link
              className="underline underline-offset-4"
              href={`/${orgSlug}/admin/billing/payouts`}
            >
              Payouts to bank
            </Link>
          ) : (
            'Payouts to bank'
          )}
          .
        </p>
      </div>
    </section>
  );
}
