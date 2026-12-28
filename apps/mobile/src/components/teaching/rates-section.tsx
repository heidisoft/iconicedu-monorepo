import React, { useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  describeGrades,
  describeOwnPayRequest,
  gradeChoices,
  priceTableRanges,
  type PriceTableSubjectVM,
} from '@iconicedu/shared-types';
import { majorToMinor } from '@iconicedu/utils';
import { ChoiceSelect } from '@/components/forms/choice-select';
import { RatesSkeleton } from '@/components/skeletons';
import { ApiError } from '@/lib/api/http-client';
import {
  fetchOwnPayOptions,
  fetchOwnPayRequest,
  fetchOwnPriceTable,
  fetchOwnPriceTableClasses,
  submitOwnPayRequest,
} from '@/lib/api/tutor-booking';
import { formatMinor } from '@/lib/billing/billing-format';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

type Styles = ReturnType<typeof makeBillingStyles>;

const today = () => new Date().toISOString().slice(0, 10);

const message = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.status < 500 && error.message
    ? error.message
    : fallback;

/** One subject's rates by grade, and asking the academy for a new one. */
function SubjectRates({
  orgId,
  subject,
  currency,
  gradeIds,
  canAsk,
  onSent,
  s,
}: {
  orgId: string;
  subject: PriceTableSubjectVM;
  currency: string;
  gradeIds: string[];
  canAsk: boolean;
  onSent: (notice: string) => Promise<void>;
  s: Styles;
}) {
  const [open, setOpen] = useState(false);
  const [grades, setGrades] = useState('all');
  const [rate, setRate] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const money = (amount: number) => formatMinor(amount, currency);
  const { range } = subject;
  const choices = gradeChoices(gradeIds);

  const send = async () => {
    const hourlyRateMinor = majorToMinor(rate, currency);
    if (!hourlyRateMinor) return setProblem('Enter the rate you’d like for an hour.');
    if (
      range &&
      (hourlyRateMinor < range.minimumMinor || hourlyRateMinor > range.maximumMinor)
    )
      return setProblem(
        `${subject.subject} pays ${money(range.minimumMinor)} to ${money(range.maximumMinor)} an hour. Enter a rate in that range.`,
      );
    setBusy(true);
    setProblem('');
    try {
      const request = await submitOwnPayRequest(orgId, {
        currency,
        lines: [
          {
            subjectId: subject.subjectId,
            gradeIds: choices.find(({ value }) => value === grades)?.gradeIds ?? null,
            hourlyRateMinor,
          },
        ],
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setOpen(false);
      setRate('');
      setNote('');
      await onSent(
        request.status === 'approved'
          ? 'Your new rate is set. Classes you already teach keep theirs.'
          : 'Sent to the academy. Your current rates apply until they approve it.',
      );
    } catch (error) {
      setProblem(message(error, 'Could not send your rate.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.card}>
      <Text style={s.title}>{subject.subject}</Text>
      {priceTableRanges(subject.rows).map(({ gradeIds: covered, rows }) => {
        const { tutorHourly, tutorPay } = rows[0]!;
        return (
          <View key={covered?.join('-') ?? 'all'} style={s.historyRow}>
            <View style={s.row}>
              <Text style={[s.body, { flex: 1 }]}>{describeGrades(covered)}</Text>
              <Text style={s.body}>
                {tutorHourly ? `${money(tutorHourly.amountMinor)} an hour` : 'Not set'}
              </Text>
            </View>
            {tutorPay.upcoming ? (
              <Text style={s.muted}>
                {money(tutorPay.upcoming.amountMinor)} from{' '}
                {tutorPay.upcoming.effectiveFrom}
              </Text>
            ) : null}
          </View>
        );
      })}
      {range ? (
        <Text style={s.muted}>
          The academy pays {money(range.minimumMinor)} to {money(range.maximumMinor)} an
          hour.
        </Text>
      ) : null}
      {canAsk ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={
            open
              ? `Cancel new ${subject.subject} rate`
              : `Ask for a new ${subject.subject} rate`
          }
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={s.secondaryButton}
        >
          <Text style={s.secondaryButtonText}>
            {open ? 'Cancel' : 'Ask for a new rate'}
          </Text>
        </TouchableOpacity>
      ) : null}
      {open ? (
        <View style={{ gap: 8 }}>
          <ChoiceSelect
            label="Grades"
            title="Choose grades"
            value={grades}
            options={choices.map(({ value, label }) => ({ id: value, label }))}
            onChange={setGrades}
          />
          <TextInput
            accessibilityLabel={`Your rate (${currency})`}
            keyboardType="decimal-pad"
            value={rate}
            placeholder={`${currency} an hour`}
            onChangeText={setRate}
            style={s.input}
          />
          <TextInput
            accessibilityLabel="Anything the academy should know?"
            value={note}
            placeholder="Anything the academy should know?"
            maxLength={1000}
            onChangeText={setNote}
            style={s.input}
          />
          {problem ? <Text style={s.error}>{problem}</Text> : null}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Send to the academy"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={() => void send()}
            style={[s.button, busy && s.disabled]}
          >
            <Text style={s.buttonText}>Send to the academy</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
}

/** ADR-043 §2: the tutor's rates by subject and grade, and what each class pays them. */
export function RatesSection({ orgId, s }: { orgId: string; s: Styles }) {
  const client = useQueryClient();
  const [notice, setNotice] = useState('');
  const queryKey = ['tutor-rates', orgId];
  const rates = useQuery({
    queryKey,
    queryFn: async () => {
      const [table, classes, request, options] = await Promise.all([
        fetchOwnPriceTable(orgId, today()),
        fetchOwnPriceTableClasses(orgId, today()),
        fetchOwnPayRequest(orgId),
        fetchOwnPayOptions(orgId),
      ]);
      return { table, classes, request, canAsk: options.canAsk };
    },
  });
  if (rates.error)
    return (
      <Text style={s.error}>{message(rates.error, 'Could not load your rates.')}</Text>
    );
  if (!rates.data) return <RatesSkeleton />;
  const { table, classes, request, canAsk } = rates.data;
  const requestText = request ? describeOwnPayRequest(request, formatMinor) : null;
  const names = new Map(table.subjects.map((item) => [item.subjectId, item.subject]));
  return (
    <View style={{ gap: 12 }}>
      <Text style={s.muted}>
        What you are paid per hour for each subject and grade you teach.
      </Text>
      {notice ? <Text style={s.body}>{notice}</Text> : null}
      {requestText ? (
        <Text accessibilityLabel="Your pay request" style={s.muted}>
          {requestText}
        </Text>
      ) : null}
      {table.subjects.length ? null : (
        <Text style={s.muted}>You have no subjects set up for booking yet.</Text>
      )}
      {table.subjects.map((subject) => (
        <SubjectRates
          key={subject.subjectId}
          orgId={orgId}
          subject={subject}
          currency={table.payCurrency}
          gradeIds={table.gradeIds}
          canAsk={canAsk}
          onSent={async (text) => {
            setNotice(text);
            await client.invalidateQueries({ queryKey });
          }}
          s={s}
        />
      ))}
      {canAsk ? null : (
        <Text style={s.muted}>
          The academy sets tutors’ rates. Contact them if you’d like yours changed.
        </Text>
      )}
      <Text style={s.sectionLabel}>Your classes</Text>
      <Text style={s.muted}>
        {classes.length
          ? 'What each class pays you. The academy sets it for the class, so it can differ from your rate.'
          : 'Classes appear here once you teach them.'}
      </Text>
      {classes.map((room) => (
        <View key={room.classroomId} style={s.card}>
          <Text style={s.title}>{room.classroom ?? 'Class'}</Text>
          <Text style={s.muted}>
            {[
              names.get(room.subjectId),
              ...new Set(
                room.gradeIds.flatMap((grade) =>
                  grade ? [describeGrades([grade])] : [],
                ),
              ),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          <Text style={s.body}>
            {room.tutorHourlyMinor === null
              ? 'No rate set yet'
              : `${formatMinor(room.tutorHourlyMinor, table.payCurrency)} an hour`}
          </Text>
        </View>
      ))}
    </View>
  );
}
