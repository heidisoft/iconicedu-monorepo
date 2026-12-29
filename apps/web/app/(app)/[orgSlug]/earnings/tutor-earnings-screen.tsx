'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Banknote, CalendarClock, Wallet } from 'lucide-react';
import type { TutorEarningsVM } from '@iconicedu/shared-types';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  tutorEarningsApi,
  type TutorEarningsApi,
} from '@iconicedu/web/lib/billing/tutor-earnings.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { formatDate } from '../billing/billing-ui';
import {
  StatusBadge,
  TeachingCard,
  TeachingColumns,
  TeachingEmpty,
  TeachingStatus,
} from '../teaching/teaching-ui';
import { EarningsPeriod } from './earnings-period';
import { EarningsSkeleton } from './earnings-skeleton';

/** For example "Wed, Dec 2, 5:00 PM", where the reader is. */
const lessonMoment = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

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

  if (error) return <TeachingStatus error={error} notice="" />;
  if (!earnings) return <EarningsSkeleton />;

  const { coverUpsOwed, periods, payouts } = earnings;
  const main = (
    <>
      {coverUpsOwed.length > 0 && (
        <TeachingCard
          icon={CalendarClock}
          title="Cover-ups you owe"
          className="px-5 py-1"
        >
          <ul className="divide-y divide-border/60">
            {coverUpsOwed.map((cover) => (
              <li key={cover.id} className="space-y-1 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium">
                    {cover.missingMinutes} minutes for {cover.learnerName ?? 'a learner'}
                  </p>
                  {cover.overdue && <StatusBadge tone="waiting">Overdue</StatusBadge>}
                  {cover.scheduledFor && (
                    <StatusBadge tone="upcoming">
                      Scheduled {lessonMoment(cover.scheduledFor)}
                    </StatusBadge>
                  )}
                </div>
                <p className="text-muted-foreground">
                  From the lesson on {lessonMoment(cover.startAt)}. Due by{' '}
                  {formatDate(cover.deadline)}.
                </p>
              </li>
            ))}
          </ul>
        </TeachingCard>
      )}
      {periods.length === 0 && (
        <TeachingEmpty icon={Wallet}>No lessons in this period yet.</TeachingEmpty>
      )}
      {periods.map((period) => (
        <EarningsPeriod key={`${period.month}-${period.currency}`} period={period} />
      ))}
    </>
  );
  if (!payouts.length) return <div className="flex min-w-0 flex-col gap-6">{main}</div>;
  return (
    <TeachingColumns
      main={main}
      side={
        <TeachingCard icon={Banknote} title="Payouts" className="px-5 py-1">
          <ul className="divide-y divide-border/60">
            {payouts.map((payout) => (
              <li
                key={payout.id}
                className="flex items-start justify-between gap-4 py-3 text-sm"
              >
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">{formatDate(payout.paidOn)}</p>
                  {payout.reference && (
                    <p className="break-words text-muted-foreground">
                      {payout.reference}
                    </p>
                  )}
                  {payout.voided && (
                    // Recorded in error: it was not paid, or a corrected one replaces it.
                    <StatusBadge tone="closed">Cancelled</StatusBadge>
                  )}
                </div>
                <p
                  className={cn(
                    'shrink-0 font-medium tabular-nums',
                    payout.voided && 'text-muted-foreground line-through',
                  )}
                >
                  {formatMinor(payout.amountMinor, payout.currency)}
                </p>
              </li>
            ))}
          </ul>
        </TeachingCard>
      }
    />
  );
}
