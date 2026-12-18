import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import {
  formatCalendarDate,
  LATE_CANCEL_ALLOWANCE_COPY,
  OFFER_COPY,
  type FamilyMakeUpVM,
  type FamilyMovePreviewVM,
  type FamilySkipPreviewVM,
  type FamilyUpcomingLessonVM,
} from '@iconicedu/shared-types';
import {
  confirmFamilyLessonSkip,
  confirmFamilyReschedule,
  fetchFamilyMakeUps,
  fetchFamilyRescheduleOptions,
  fetchFamilyUpcomingLessons,
  previewFamilyLessonSkip,
  previewFamilyMove,
} from '@/lib/api/billing';
import { formatMinor, operationKey } from '@/lib/billing/billing-format';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

export function FamilyLessonSkip({
  orgId,
  familyId,
  enrollmentId,
  refreshBilling,
  s,
}: {
  orgId: string;
  familyId: string;
  enrollmentId: string;
  refreshBilling: () => Promise<unknown>;
  s: ReturnType<typeof makeBillingStyles>;
}) {
  const [lessons, setLessons] = useState<FamilyUpcomingLessonVM[]>();
  const [makeUps, setMakeUps] = useState<FamilyMakeUpVM[]>([]);
  const [review, setReview] = useState<{
    lesson: FamilyUpcomingLessonVM;
    preview: FamilySkipPreviewVM;
    key: string;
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

  function button(label: string, action: () => void) {
    return (
      <TouchableOpacity
        accessibilityRole="button"
        disabled={busy}
        accessibilityState={{ disabled: busy }}
        onPress={action}
        style={s.secondaryButton}
      >
        <Text style={s.secondaryButtonText}>{label}</Text>
      </TouchableOpacity>
    );
  }

  return (
    <View style={{ gap: 8 }}>
      {button(
        'View upcoming lessons',
        () =>
          void run(async () => {
            const [upcoming, open] = await Promise.all([
              fetchFamilyUpcomingLessons(orgId, familyId, enrollmentId),
              fetchFamilyMakeUps(orgId, familyId, enrollmentId),
            ]);
            setLessons(upcoming);
            setMakeUps(open);
          }),
      )}
      {lessons?.length === 0 && (
        <Text style={s.muted}>No upcoming lessons in the next 30 days.</Text>
      )}
      {lessons?.map((lesson) => (
        <View key={lesson.occurrenceKey}>
          <Text style={s.body}>{new Date(lesson.startAt).toLocaleString()}</Text>
          {button(
            'Review skip',
            () =>
              void run(async () => {
                setReview(undefined);
                setMove(undefined);
                const preview = await previewFamilyLessonSkip(
                  orgId,
                  familyId,
                  enrollmentId,
                  lesson.occurrenceKey,
                );
                setReview({ lesson, preview, key: operationKey('skip') });
              }),
          )}
          {button(
            'Find replacement times',
            () =>
              void run(async () => {
                setReview(undefined);
                setMove(undefined);
                const key = lesson.occurrenceKey;
                const [preview, options] = await Promise.all([
                  previewFamilyMove(orgId, familyId, enrollmentId, key),
                  fetchFamilyRescheduleOptions(orgId, familyId, enrollmentId, key),
                ]);
                setMove({ lesson, preview, options: preview.allowed ? options : [] });
              }),
          )}
        </View>
      ))}
      {makeUps.map((makeUp) => (
        <View key={makeUp.occurrenceKey}>
          <Text style={s.body}>
            {LATE_CANCEL_ALLOWANCE_COPY.available(
              new Date(makeUp.startAt).toLocaleDateString(),
              formatCalendarDate(makeUp.makeUpBy),
            )}
          </Text>
          {button(
            'Choose a make-up time',
            () =>
              void run(async () => {
                setReview(undefined);
                setMove(undefined);
                const options = await fetchFamilyRescheduleOptions(
                  orgId,
                  familyId,
                  enrollmentId,
                  makeUp.occurrenceKey,
                );
                setMove({ lesson: makeUp, options });
              }),
          )}
        </View>
      ))}
      {move && (
        <View style={{ gap: 4 }}>
          <Text style={s.body}>
            Moving the lesson on {new Date(move.lesson.startAt).toLocaleString()}
          </Text>
          {move.preview?.allowed === false ? (
            <Text style={s.body}>{LATE_CANCEL_ALLOWANCE_COPY.moveRefused}</Text>
          ) : move.options.length === 0 ? (
            <Text style={s.body}>No replacement times are available.</Text>
          ) : move.preview?.usesAllowance ? (
            <Text style={s.body}>{LATE_CANCEL_ALLOWANCE_COPY.moveUses}</Text>
          ) : null}
          {!move.selected &&
            move.options.map((option) => (
              <View key={option.startAt}>
                {button(new Date(option.startAt).toLocaleString(), () =>
                  setMove({
                    ...move,
                    selected: {
                      startAt: option.startAt,
                      key: operationKey('reschedule'),
                    },
                  }),
                )}
              </View>
            ))}
          {move.selected && (
            <View style={{ gap: 4 }}>
              <Text style={s.body}>
                New time: {new Date(move.selected.startAt).toLocaleString()}
              </Text>
              {button('Confirm reschedule', () => {
                const selected = move.selected;
                if (!selected) return;
                void run(async () => {
                  await confirmFamilyReschedule(orgId, familyId, enrollmentId, {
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
              })}
            </View>
          )}
          {button(
            makeUps.some((item) => item.occurrenceKey === move.lesson.occurrenceKey)
              ? 'Not now'
              : 'Keep original time',
            () => setMove(undefined),
          )}
        </View>
      )}
      {review && (
        <View style={{ gap: 4 }}>
          <Text style={s.body}>{new Date(review.lesson.startAt).toLocaleString()}</Text>
          <Text style={s.body}>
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
          </Text>
          {review.preview.monthlyOffer ? (
            <View style={s.warningNote}>
              <Text style={s.body}>
                {OFFER_COPY.monthlyWarning(review.preview.monthlyOffer)}
              </Text>
            </View>
          ) : null}
          {button(
            'Confirm skip',
            () =>
              void run(async () => {
                const result = await confirmFamilyLessonSkip(
                  orgId,
                  familyId,
                  enrollmentId,
                  {
                    occurrenceKey: review.lesson.occurrenceKey,
                    expectedBillable: review.preview.billable,
                    expectedUsesAllowance: review.preview.coveredByAllowance,
                    operationKey: review.key,
                  },
                );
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
              }),
          )}
          {button('Keep lesson', () => setReview(undefined))}
        </View>
      )}
      {message ? (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}
