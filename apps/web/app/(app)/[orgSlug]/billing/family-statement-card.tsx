'use client';

import * as React from 'react';
import type { FamilyStatementVM } from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@iconicedu/ui-web';
import { downloadFile } from '@iconicedu/web/lib/billing/billing-staff-area.api';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';

/** The month before `today`, as YYYY-MM: the most recent closed month. */
export function lastClosedMonth(today = new Date()) {
  const month = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
  return month.toISOString().slice(0, 7);
}

function monthLabel(month: string) {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * REQ-011: the monthly family statement inside Billing, with its downloadable
 * copy. It summarizes every learner and classroom and the open items **Pay all
 * due** settles; it is never itself payable. Loads on its own so the rest of
 * Billing never waits for it.
 */
export function FamilyStatementCard({
  load,
  download,
  familyId,
  currency,
  initialMonth = lastClosedMonth(),
}: {
  /** Must be stable across renders (the memoized API client's method). */
  load?: (
    familyId: string,
    currency: string,
    month: string,
  ) => Promise<FamilyStatementVM>;
  download?: (familyId: string, currency: string, month: string) => Promise<Blob>;
  familyId: string;
  currency: string;
  initialMonth?: string;
}) {
  const [month, setMonth] = React.useState(initialMonth);
  const [statement, setStatement] = React.useState<FamilyStatementVM | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [downloading, setDownloading] = React.useState(false);

  React.useEffect(() => {
    if (!load) return;
    let active = true;
    setFailed(false);
    load(familyId, currency, month)
      .then((result) => active && setStatement(result))
      .catch(() => {
        if (!active) return;
        setStatement(null);
        setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [load, familyId, currency, month]);

  if (!load) return null;
  const money = (minor: number) => formatMinor(minor, currency);

  async function downloadPdf() {
    if (!download) return;
    setDownloading(true);
    try {
      const blob = await download(familyId, currency, month);
      downloadFile(blob, `family-statement-${month}-${currency.toLowerCase()}.pdf`);
    } catch {
      setFailed(true);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Card aria-label={`Family statement in ${currency}`}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle className="text-base">
            Family statement, {monthLabel(month)}
          </CardTitle>
          <CardDescription>
            A summary of every learner and classroom. Pay the open items with Pay all due.
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            <span className="sr-only">Statement month</span>
            <input
              type="month"
              aria-label="Statement month"
              className="rounded-md border px-2 py-1"
              value={month}
              max={lastClosedMonth()}
              onChange={(event) => event.target.value && setMonth(event.target.value)}
            />
          </label>
          {download ? (
            <Button
              size="sm"
              variant="outline"
              disabled={downloading || !statement}
              onClick={() => void downloadPdf()}
            >
              Download PDF
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {failed ? (
          <p role="alert" className="text-muted-foreground">
            Could not load the statement for {monthLabel(month)}.
          </p>
        ) : null}
        {statement ? (
          <>
            <p>
              Due now: <strong>{money(statement.totalDueMinor)}</strong> · Credit
              available: {money(statement.creditAvailableMinor)}
              {statement.nextDueDate
                ? ` · Next payment date ${statement.nextDueDate}`
                : ''}
            </p>
            {statement.learners.map((learner) => (
              <div key={learner.learnerProfileId ?? learner.learnerName ?? 'learner'}>
                <p className="font-medium">{learner.learnerName ?? 'Learner'}</p>
                <ul className="ml-4 list-disc">
                  {learner.classrooms.map((room) => (
                    <li key={room.enrollmentId}>
                      {room.classroomTitle ?? 'Classroom'} ·{' '}
                      {room.paymentOption === 'pay_after'
                        ? `${monthLabel(statement.month)} lessons (${room.billedLessonCount}): ${money(room.billedMinor)}`
                        : `${monthLabel(statement.nextMonth)} top-up (${room.topUpLessonCount} lessons): ${money(room.topUpMinor)}`}
                      {room.status === 'paused' ? (
                        <Badge variant="outline" className="ml-2">
                          Paused
                        </Badge>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {statement.openItems.length ? (
              <div>
                <p className="font-medium">Open items</p>
                <ul className="ml-4 list-disc">
                  {statement.openItems.map((item) => (
                    <li key={item.id}>
                      {item.description}, due {item.dueDate}:{' '}
                      {money(item.outstandingMinor)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-muted-foreground">Nothing is due.</p>
            )}
            {statement.whileUnpaid.map((text) => (
              <p key={text} className="text-muted-foreground">
                {text}
              </p>
            ))}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
