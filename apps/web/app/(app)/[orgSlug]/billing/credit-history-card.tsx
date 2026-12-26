'use client';

import * as React from 'react';
import type { FamilyCreditHistoryVM } from '@iconicedu/shared-types';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@iconicedu/ui-web';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';

export const LEGACY_VERIFICATION_LABELS = {
  stripe_verified: 'Verified with Stripe',
  staff_reviewed: 'Checked by staff',
  unverified: 'For your records',
} as const;

function formatDay(date: string) {
  return new Date(`${date.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * TASK-008 and TASK-042: which payment paid each lesson, and payments made
 * through earlier payment links. Loads on its own so the rest of Billing
 * never waits for it.
 */
export function CreditHistoryCard({
  load,
  familyId,
  currency,
}: {
  /** Must be stable across renders (the memoized API client's method). */
  load?: (familyId: string, currency: string) => Promise<FamilyCreditHistoryVM>;
  familyId: string;
  currency: string;
}) {
  const [history, setHistory] = React.useState<FamilyCreditHistoryVM | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!load) return;
    let active = true;
    load(familyId, currency)
      .then((result) => active && setHistory(result))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [load, familyId, currency]);

  if (!load) return null;
  if (failed)
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        Could not load which payment paid each lesson.
      </p>
    );
  if (!history || (!history.lessons.length && !history.legacyPayments.length))
    return null;
  const money = (minor: number) => formatMinor(minor, history.currency);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Lesson credit history</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {history.lessons.length ? (
          <ul className="flex flex-col divide-y" aria-label="Lessons and what paid them">
            {history.lessons.map((lesson) => (
              <li
                key={`${lesson.enrollmentId}:${lesson.occurrenceKey}`}
                className="flex flex-col gap-1 py-2 text-sm"
              >
                <div className="flex items-center justify-between gap-4">
                  <span className="font-medium">
                    {lesson.learnerName ? `${lesson.learnerName}: ` : ''}
                    {lesson.classroomTitle ?? 'Lesson'} on {formatDay(lesson.lessonDate)}
                  </span>
                  <span className="flex items-center gap-2">
                    {money(lesson.amountMinor)}
                    <Badge variant="secondary">
                      {lesson.status === 'paid' ? 'Paid' : 'Not paid yet'}
                    </Badge>
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {lesson.sources
                    .map(
                      (source) =>
                        `${source.label}${source.paidAt ? ` of ${formatDay(source.paidAt)}` : ''}${
                          source.reference ? ` (${source.reference})` : ''
                        }: ${money(source.amountMinor)}`,
                    )
                    .join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
        {history.legacyPayments.length ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Earlier payment link payments</h3>
            <ul
              className="flex flex-col divide-y"
              aria-label="Earlier payment link payments"
            >
              {history.legacyPayments.map((payment) => (
                <li key={payment.id} className="flex flex-col gap-1 py-2 text-sm">
                  <div className="flex items-center justify-between gap-4">
                    <span className="font-medium">
                      Paid {formatDay(payment.paidOn)}
                      {payment.classroomTitle ? ` · ${payment.classroomTitle}` : ''}
                    </span>
                    <span className="flex items-center gap-2">
                      {money(payment.amountMinor)}
                      <Badge variant="secondary">
                        {LEGACY_VERIFICATION_LABELS[payment.verification]}
                      </Badge>
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {[
                      payment.creditMinor
                        ? `${money(payment.creditMinor)} kept as credit`
                        : '',
                      payment.billAppliedMinor
                        ? `${money(payment.billAppliedMinor)} paid a bill`
                        : '',
                      payment.historicalMinor
                        ? `${money(payment.historicalMinor)} paid earlier lessons`
                        : '',
                      payment.refundedMinor
                        ? `${money(payment.refundedMinor)} refunded`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
