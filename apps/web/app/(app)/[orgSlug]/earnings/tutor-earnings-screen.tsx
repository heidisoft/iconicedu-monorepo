'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type {
  TutorEarningLessonVM,
  TutorEarningsPeriodVM,
  TutorEarningsVM,
} from '@iconicedu/shared-types';
import { Badge } from '@iconicedu/ui-web';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  EARNING_KIND_LABELS,
  EARNING_STATUS_LABELS,
  monthLabel,
  tutorEarningsApi,
  type TutorEarningsApi,
} from '@iconicedu/web/lib/billing/tutor-earnings.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { EarningsSkeleton } from './earnings-skeleton';

/**
 * TASK-031: a tutor's estimated pay for this month and next (or the month a
 * statement notice links to). Payable lessons are listed apart from those
 * waiting for the family to pay; the margin and family payments never show.
 */
export function TutorEarningsScreen({
  orgId,
  api,
}: {
  orgId: string;
  /** Test seam; defaults to the signed-in API client. */
  api?: TutorEarningsApi;
}) {
  const client = useMemo(
    () => api ?? tutorEarningsApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [api, orgId],
  );
  const month = useSearchParams().get('month') ?? undefined;
  const [earnings, setEarnings] = useState<TutorEarningsVM>();
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    client
      .mine(month)
      .then((result) => active && setEarnings(result))
      .catch(() => active && setError('Could not load your earnings.'));
    return () => {
      active = false;
    };
  }, [client, month]);

  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  if (!earnings) return <EarningsSkeleton />;

  return <TutorEarningsDetails earnings={earnings} reader="tutor" />;
}

/**
 * A tutor's periods, cover-ups and payouts: the tutor's own screen, and staff on the tutor's
 * page. Family prices show only when the reader may see them (staff with the role).
 */
export function TutorEarningsDetails({
  earnings,
  reader,
  showsFamilyPrice = false,
}: {
  earnings: TutorEarningsVM;
  /** Who is reading: the tutor ("you") or staff ("they"). */
  reader: 'tutor' | 'staff';
  showsFamilyPrice?: boolean;
}) {
  return (
    <div className="flex flex-col gap-8">
      {earnings.coverUpsOwed.length > 0 && (
        <section aria-labelledby="cover-ups-heading" className="space-y-2">
          <h2 id="cover-ups-heading" className="text-lg font-semibold">
            {reader === 'tutor' ? 'Cover-ups you owe' : 'Cover-ups they owe'}
          </h2>
          <ul className="space-y-2">
            {earnings.coverUpsOwed.map((cover) => (
              <li key={cover.id} className="rounded-md border p-3 text-sm">
                {cover.missingMinutes} minutes for {cover.learnerName ?? 'a learner'}{' '}
                (lesson on {cover.startAt.slice(0, 10)}) — due by {cover.deadline}
                {cover.overdue && (
                  <Badge variant="destructive" className="ml-2">
                    Overdue
                  </Badge>
                )}
                {cover.scheduledFor && (
                  <span className="ml-2 text-muted-foreground">
                    Scheduled {cover.scheduledFor.slice(0, 16).replace('T', ' ')}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {earnings.periods.length === 0 && (
        <p className="text-sm text-muted-foreground">No lessons in this period yet.</p>
      )}
      {earnings.periods.map((period) => (
        <PeriodSection
          key={`${period.month}-${period.currency}`}
          period={period}
          showsFamilyPrice={showsFamilyPrice}
        />
      ))}
      {earnings.payouts.length > 0 && (
        <section aria-labelledby="payouts-heading" className="space-y-2">
          <h2 id="payouts-heading" className="text-lg font-semibold">
            Payouts
          </h2>
          <ul className="space-y-1 text-sm">
            {earnings.payouts.map((payout) => (
              <li key={payout.id}>
                <span
                  className={
                    payout.voided ? 'text-muted-foreground line-through' : undefined
                  }
                >
                  {payout.paidOn}: {formatMinor(payout.amountMinor, payout.currency)}
                  {payout.reference ? ` (${payout.reference})` : ''}
                </span>
                {payout.voided && (
                  // Recorded in error: it was not paid, or a corrected one replaces it.
                  <Badge variant="secondary" className="ml-2">
                    Cancelled
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function PeriodSection({
  period,
  showsFamilyPrice,
}: {
  period: TutorEarningsPeriodVM;
  showsFamilyPrice: boolean;
}) {
  const money = (amount: number) => formatMinor(amount, period.currency);
  const headingId = `period-${period.month}-${period.currency}`;
  const totals: Array<[string, number]> = [
    ['Earned', period.totals.earnedMinor],
    ['Pending', period.totals.pendingMinor],
    ['Scheduled', period.totals.scheduledMinor],
    ['Payable', period.totals.payableMinor],
    ['Waiting for family payment', period.totals.waitingMinor],
  ];
  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2 id={headingId} className="text-xl font-semibold">
        {monthLabel(period.month)}
      </h2>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {totals.map(([label, amount]) => (
          <div key={label} className="rounded-md border p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-lg font-semibold">{money(amount)}</dd>
          </div>
        ))}
      </dl>
      <LessonList
        title="Payable"
        lessons={period.payable}
        money={money}
        showsFamilyPrice={showsFamilyPrice}
      />
      <LessonList
        title="Waiting for family payment"
        lessons={period.waitingForFamilyPayment}
        money={money}
        showsFamilyPrice={showsFamilyPrice}
      />
      <LessonList
        title="Pending, scheduled and not paid"
        lessons={period.other}
        money={money}
        showsFamilyPrice={showsFamilyPrice}
      />
      {period.adjustments.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-medium">Late adjustments</h3>
          <ul className="space-y-1 text-sm">
            {period.adjustments.map((item) => (
              <li key={item.key}>
                {item.learnerName ?? 'Lesson'} on {item.startAt.slice(0, 10)} (for{' '}
                {monthLabel(item.forMonth)}): {money(item.deltaMinor)} — {item.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function LessonList({
  title,
  lessons,
  money,
  showsFamilyPrice,
}: {
  title: string;
  lessons: TutorEarningLessonVM[];
  money: (amount: number) => string;
  showsFamilyPrice: boolean;
}) {
  if (!lessons.length) return null;
  return (
    <div className="space-y-2">
      <h3 className="font-medium">{title}</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 pr-3">Date</th>
              <th className="py-1 pr-3">Learner</th>
              <th className="py-1 pr-3">Subject</th>
              <th className="py-1 pr-3">Minutes</th>
              <th className="py-1 pr-3">Status</th>
              <th className="py-1 pr-3">Pay</th>
              {showsFamilyPrice && <th className="py-1 pr-3">Family price</th>}
            </tr>
          </thead>
          <tbody>
            {lessons.map((lesson) => (
              <tr key={lesson.key} className="border-t">
                <td className="py-1 pr-3">{lesson.date}</td>
                <td className="py-1 pr-3">{lesson.learnerName ?? '—'}</td>
                <td className="py-1 pr-3">
                  {lesson.subjectName ?? '—'}
                  {lesson.kind !== 'lesson' && (
                    <Badge variant="secondary" className="ml-2">
                      {EARNING_KIND_LABELS[lesson.kind]}
                    </Badge>
                  )}
                </td>
                <td className="py-1 pr-3">{lesson.minutes}</td>
                <td className="py-1 pr-3">
                  {EARNING_STATUS_LABELS[lesson.status]}
                  {lesson.familyPayment && (
                    <span className="text-muted-foreground">
                      {' '}
                      · family payment {lesson.familyPayment}
                    </span>
                  )}
                  {lesson.statusReason && (
                    <span className="block text-xs text-muted-foreground">
                      {lesson.statusReason}
                    </span>
                  )}
                </td>
                <td className="py-1 pr-3">{money(lesson.payMinor)}</td>
                {showsFamilyPrice && (
                  <td className="py-1 pr-3">
                    {lesson.familyPriceMinor == null
                      ? '—'
                      : money(lesson.familyPriceMinor)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
