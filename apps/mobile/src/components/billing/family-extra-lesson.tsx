import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { OFFER_COPY, type ExtraLessonOptionsVM } from '@iconicedu/shared-types';
import { bookExtraLesson, fetchExtraLessonOptions } from '@/lib/api/billing';
import { formatMinor, operationKey } from '@/lib/billing/billing-format';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

type Option = ExtraLessonOptionsVM['options'][number];

/** Times grouped by the family's local day, in order. */
function byDay(options: Option[]) {
  const days = new Map<string, Option[]>();
  for (const option of options) {
    const day = new Date(option.startAt).toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
    days.set(day, [...(days.get(day) ?? []), option]);
  }
  return [...days.entries()];
}

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/**
 * ADR-025: book one more lesson on a weekly class, at a time the tutor is free.
 * It joins the class calendar and is paid like the weekly lessons.
 */
export function FamilyExtraLesson({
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
      {!data && button('Book an extra lesson', load)}
      {data?.unavailable ? (
        <Text style={s.body}>{OFFER_COPY.extraLessonUnavailable[data.unavailable]}</Text>
      ) : null}
      {data && !data.unavailable && data.options.length === 0 ? (
        <Text style={s.body}>No open times in the next four weeks.</Text>
      ) : null}
      {data && !data.unavailable && data.options.length > 0 ? (
        <View style={{ gap: 8 }}>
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
          {byDay(data.options).map(([day, options]) => (
            <View key={day} style={{ gap: 4 }}>
              <Text style={s.body}>{day}</Text>
              <View style={s.chips}>
                {options.map((option) => {
                  const isSelected = selected?.startAt === option.startAt;
                  return (
                    <TouchableOpacity
                      key={option.startAt}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSelected, disabled: busy }}
                      disabled={busy}
                      onPress={() =>
                        setSelected({
                          startAt: option.startAt,
                          key: operationKey('extra-lesson'),
                        })
                      }
                      style={[s.chip, isSelected && s.chipSelected]}
                    >
                      <Text style={s.chipText}>{time(option.startAt)}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          ))}
          {selected &&
            button(
              `Book ${new Date(selected.startAt).toLocaleString(undefined, {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })}`,
              () => book(selected),
            )}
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
