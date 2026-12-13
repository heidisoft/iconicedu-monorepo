'use client';

import { useState } from 'react';
import {
  formatCalendarDate,
  LATE_CANCEL_ALLOWANCE_COPY,
  type FamilyMakeUpVM,
  type FamilyMovePreviewVM,
  type FamilySkipPreviewVM,
  type FamilyUpcomingLessonVM,
} from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web';
import {
  formatMinor,
  type familyBillingApi,
} from '@iconicedu/web/lib/billing/family-billing.api';

export function FamilyLessonSkip({
  api,
  familyId,
  enrollmentId,
  title,
  refreshBilling,
}: {
  api: ReturnType<typeof familyBillingApi>;
  familyId: string;
  enrollmentId: string;
  title: string;
  refreshBilling: () => Promise<void>;
}) {
  const [lessons, setLessons] = useState<FamilyUpcomingLessonVM[]>();
  const [makeUps, setMakeUps] = useState<FamilyMakeUpVM[]>([]);
  const [review, setReview] = useState<{
    lesson: FamilyUpcomingLessonVM;
    preview: FamilySkipPreviewVM;
    operationKey: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [move, setMove] = useState<{
    lesson: FamilyUpcomingLessonVM;
    options: Array<{ startAt: string; endAt: string }>;
    /** Absent for a make-up, which has no terms of its own. */
    preview?: FamilyMovePreviewVM;
    selected?: { startAt: string; key: string };
  }>();
  const [message, setMessage] = useState('');

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update the lesson.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="space-y-2 rounded-md border p-4"
      aria-label={`Upcoming lessons for ${title}`}
    >
      <Button
        variant="outline"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            const [upcoming, open] = await Promise.all([
              api.upcomingLessons(familyId, enrollmentId),
              api.makeUps(familyId, enrollmentId),
            ]);
            setLessons(upcoming);
            setMakeUps(open);
          })
        }
      >
        View upcoming lessons for {title}
      </Button>
      {lessons?.length === 0 && <p>No upcoming lessons in the next 30 days.</p>}
      {lessons?.map((lesson) => (
        <div key={lesson.occurrenceKey} className="flex flex-wrap items-center gap-2">
          <span>{new Date(lesson.startAt).toLocaleString()}</span>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setReview(undefined);
                setMove(undefined);
                const preview = await api.previewSkip(
                  familyId,
                  enrollmentId,
                  lesson.occurrenceKey,
                );
                setReview({ lesson, preview, operationKey: crypto.randomUUID() });
              })
            }
          >
            Review skip
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setReview(undefined);
                setMove(undefined);
                const key = lesson.occurrenceKey;
                const [preview, options] = await Promise.all([
                  api.previewMove(familyId, enrollmentId, key),
                  api.rescheduleOptions(familyId, enrollmentId, key),
                ]);
                setMove({ lesson, preview, options: preview.allowed ? options : [] });
              })
            }
          >
            {'Find replacement times'}
          </Button>
        </div>
      ))}
      {makeUps.map((makeUp) => (
        <div key={makeUp.occurrenceKey} className="flex flex-wrap items-center gap-2">
          <span>
            {LATE_CANCEL_ALLOWANCE_COPY.available(
              new Date(makeUp.startAt).toLocaleDateString(),
              formatCalendarDate(makeUp.makeUpBy),
            )}
          </span>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setReview(undefined);
                setMove(undefined);
                const options = await api.rescheduleOptions(
                  familyId,
                  enrollmentId,
                  makeUp.occurrenceKey,
                );
                setMove({ lesson: makeUp, options });
              })
            }
          >
            Choose a make-up time
          </Button>
        </div>
      ))}
      {move && (
        <div role="group" aria-label="Replacement times" className="space-y-2">
          <p>Moving the lesson on {new Date(move.lesson.startAt).toLocaleString()}</p>
          {move.preview?.allowed === false ? (
            <p>{LATE_CANCEL_ALLOWANCE_COPY.moveRefused}</p>
          ) : move.options.length === 0 ? (
            <p>No replacement times are available.</p>
          ) : move.preview?.usesAllowance ? (
            <p>{LATE_CANCEL_ALLOWANCE_COPY.moveUses}</p>
          ) : null}
          {!move.selected &&
            move.options.map((option) => (
              <Button
                key={option.startAt}
                variant="outline"
                disabled={busy}
                onClick={() =>
                  setMove({
                    ...move,
                    selected: { startAt: option.startAt, key: crypto.randomUUID() },
                  })
                }
              >
                {new Date(option.startAt).toLocaleString()}
              </Button>
            ))}
          {move.selected && (
            <div role="group" aria-label="Replacement times" className="space-y-2">
              <p>New time: {new Date(move.selected.startAt).toLocaleString()}</p>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  const selected = move.selected;
                  if (!selected) return;
                  void run(async () => {
                    await api.confirmReschedule(familyId, enrollmentId, {
                      occurrenceKey: move.lesson.occurrenceKey,
                      startAt: selected.startAt,
                      operationKey: selected.key,
                      expectedUsesAllowance: move.preview?.usesAllowance ?? false,
                    });
                    setMove(undefined);
                    const isMoved = (lesson: FamilyUpcomingLessonVM) =>
                      lesson.occurrenceKey === move.lesson.occurrenceKey;
                    const wasMakeUp = makeUps.some(isMoved);
                    setMakeUps((current) => current.filter((item) => !isMoved(item)));
                    setLessons((current) =>
                      (wasMakeUp ? [...(current ?? []), move.lesson] : current)?.map(
                        (lesson) =>
                          lesson.occurrenceKey === move.lesson.occurrenceKey
                            ? {
                                ...lesson,
                                ...move.options.find(
                                  (option) => option.startAt === selected.startAt,
                                )!,
                              }
                            : lesson,
                      ),
                    );
                    setMessage('Lesson rescheduled.');
                    await refreshBilling();
                  });
                }}
              >
                {'Confirm reschedule'}
              </Button>
            </div>
          )}
          <Button variant="outline" disabled={busy} onClick={() => setMove(undefined)}>
            {makeUps.some((item) => item.occurrenceKey === move.lesson.occurrenceKey)
              ? 'Not now'
              : 'Keep original time'}
          </Button>
        </div>
      )}
      {review && (
        <div className="space-y-2" aria-label="Review lesson skip" role="group">
          <p>{new Date(review.lesson.startAt).toLocaleString()}</p>
          <p>
            {review.preview.billable
              ? 'This lesson will still be charged.'
              : review.preview.coveredByAllowance
                ? LATE_CANCEL_ALLOWANCE_COPY.preview(
                    review.preview.makeUpBy &&
                      formatCalendarDate(review.preview.makeUpBy),
                  )
                : review.preview.estimatedCreditReturnMinor > 0
                  ? `Estimated credit returned: ${formatMinor(review.preview.estimatedCreditReturnMinor, review.preview.currency)}.`
                  : 'You will not be charged for this lesson.'}
          </p>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await api.confirmSkip(familyId, enrollmentId, {
                  occurrenceKey: review.lesson.occurrenceKey,
                  operationKey: review.operationKey,
                  expectedBillable: review.preview.billable,
                  expectedUsesAllowance: review.preview.coveredByAllowance,
                });
                setLessons((current) =>
                  current?.filter(
                    (lesson) => lesson.occurrenceKey !== review.lesson.occurrenceKey,
                  ),
                );
                if (review.preview.makeUpBy) {
                  const { makeUpBy } = review.preview;
                  setMakeUps((current) => [...current, { ...review.lesson, makeUpBy }]);
                }
                setReview(undefined);
                setMessage(
                  result.billingStatus === 'failed'
                    ? 'Lesson skipped. Billing is still updating.'
                    : result.creditReturnedMinor
                      ? `${formatMinor(result.creditReturnedMinor, review.preview.currency)} returned to your credit.`
                      : 'Lesson skipped.',
                );
                await refreshBilling();
              })
            }
          >
            Confirm skip
          </Button>
          <Button disabled={busy} variant="ghost" onClick={() => setReview(undefined)}>
            Keep lesson
          </Button>
        </div>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
