import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { OFFER_COPY, type ExtraLessonOptionsVM } from '@iconicedu/shared-types';
import { bookExtraLesson, fetchExtraLessonOptions } from '@/lib/api/billing';
import { LessonTimePicker } from '@/components/lessons/day-times';
import { lessonMoment } from '@/lib/billing/lesson-times';
import { formatMinor, operationKey } from '@/lib/billing/billing-format';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import type { AppColors } from '@/lib/theme';

/**
 * ADR-025: book one more lesson on a weekly class, at a time the tutor is free.
 * It joins the class calendar and is paid like the weekly lessons.
 */
export function FamilyExtraLesson({
  orgId,
  familyId,
  enrollmentId,
  refreshBilling,
  label = 'Book an extra lesson',
  s,
  colors,
}: {
  orgId: string;
  familyId: string;
  enrollmentId: string;
  refreshBilling: () => Promise<unknown>;
  /** Names the student when several are booked in the classroom. */
  label?: string;
  s: ReturnType<typeof makeBillingStyles>;
  colors: AppColors;
}) {
  const [data, setData] = useState<ExtraLessonOptionsVM>();
  const [selected, setSelected] = useState<{ startAt: string; key: string }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error && error.message ? error.message : failure);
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
        style={[s.secondaryButton, busy && s.disabled]}
      >
        <Text style={s.secondaryButtonText}>{label}</Text>
      </TouchableOpacity>
    );
  }

  const load = () =>
    void run(async () => {
      setSelected(undefined);
      setData(await fetchExtraLessonOptions(orgId, familyId, enrollmentId));
    }, 'Could not load times.');

  const book = (chosen: { startAt: string; key: string }) =>
    void run(async () => {
      const result = await bookExtraLesson(orgId, familyId, enrollmentId, {
        startAt: chosen.startAt,
        operationKey: chosen.key,
      });
      setData(undefined);
      setSelected(undefined);
      setMessage(
        OFFER_COPY.extraLessonBooked(result, (minor) =>
          formatMinor(minor, result.currency),
        ),
      );
      await refreshBilling();
    }, 'Could not book the lesson. Choose another time.');

  return (
    <View style={{ gap: 8 }}>
      {!data && button(label, load)}
      {data?.unavailable ? (
        <Text style={s.body}>{OFFER_COPY.extraLessonUnavailable[data.unavailable]}</Text>
      ) : null}
      {data && !data.unavailable && data.options.length === 0 ? (
        <Text style={s.body}>No open times in the next four weeks.</Text>
      ) : null}
      {data && !data.unavailable && data.options.length > 0 ? (
        <View style={[s.card, { gap: 14 }]}>
          <Text style={s.muted}>
            One more {data.durationMinutes}-minute lesson with the same tutor, paid like
            your weekly lessons.
          </Text>
          {data.monthlyOffer ? (
            <View style={s.offerNote}>
              <Text style={s.body}>
                {OFFER_COPY.extraLessonMonthly(data.monthlyOffer)}
              </Text>
            </View>
          ) : null}
          <LessonTimePicker
            times={data.options}
            selected={selected?.startAt}
            onSelect={(startAt) =>
              setSelected({ startAt, key: operationKey('extra-lesson') })
            }
            disabled={busy}
            colors={colors}
          />
          {selected ? (
            <TouchableOpacity
              accessibilityRole="button"
              disabled={busy}
              accessibilityState={{ disabled: busy }}
              onPress={() => book(selected)}
              style={[s.button, busy && s.disabled]}
            >
              <Text style={s.buttonText}>Book {lessonMoment(selected.startAt)}</Text>
            </TouchableOpacity>
          ) : null}
          {button('Not now', () => {
            setData(undefined);
            setSelected(undefined);
          })}
        </View>
      ) : null}
      {data?.unavailable || (data && data.options.length === 0)
        ? button('Close', () => setData(undefined))
        : null}
      {message ? (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}
