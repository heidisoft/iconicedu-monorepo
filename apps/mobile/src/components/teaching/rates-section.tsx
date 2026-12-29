import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Coins, School } from 'lucide-react-native';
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
import {
  fetchOwnPayOptions,
  fetchOwnPayRequest,
  fetchOwnPriceTable,
  fetchOwnPriceTableClasses,
  submitOwnPayRequest,
} from '@/lib/api/tutor-booking';
import { formatMinor } from '@/lib/billing/billing-format';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';
import { errorMessage } from './teaching-format';
import {
  Labelled,
  TeachingButton,
  TeachingCard,
  TeachingEmpty,
  TeachingStatus,
} from './teaching-ui';

const today = () => new Date().toISOString().slice(0, 10);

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
  s: BookingStyles;
}) {
  const { colors } = useTheme();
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
      setProblem(errorMessage(error, 'Could not send your rate.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <TeachingCard icon={BookOpen} title={subject.subject} s={s}>
      {priceTableRanges(subject.rows).map(({ gradeIds: covered, rows }) => {
        const { tutorHourly, tutorPay } = rows[0]!;
        return (
          <View key={covered?.join('-') ?? 'all'} style={s.historyRow}>
            <View style={s.row}>
              <Text style={[s.body, { flex: 1 }]}>{describeGrades(covered)}</Text>
              <Text style={[s.body, { fontWeight: '600' }]}>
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
      {open ? (
        <View style={s.inset}>
          <Labelled label="Grades" s={s}>
            <ChoiceSelect
              label="Grades"
              title="Choose grades"
              value={grades}
              options={choices.map(({ value, label }) => ({ id: value, label }))}
              onChange={setGrades}
            />
          </Labelled>
          <Labelled label={`Your rate (${currency} an hour)`} s={s}>
            <TextInput
              accessibilityLabel={`Your rate (${currency})`}
              keyboardType="decimal-pad"
              value={rate}
              onChangeText={setRate}
              style={[s.input, { backgroundColor: colors.card }]}
            />
          </Labelled>
          <Labelled label="Anything the academy should know? (optional)" s={s}>
            <TextInput
              accessibilityLabel="Anything the academy should know?"
              value={note}
              maxLength={1000}
              multiline
              onChangeText={setNote}
              style={[s.input, { backgroundColor: colors.card }]}
            />
          </Labelled>
          <TeachingStatus error={problem} />
          <TeachingButton
            label="Send to the academy"
            disabled={busy}
            onPress={() => void send()}
            s={s}
          />
        </View>
      ) : null}
      {canAsk ? (
        <View style={s.inline}>
          <TeachingButton
            kind="small"
            label={
              open
                ? `Cancel new ${subject.subject} rate`
                : `Ask for a new ${subject.subject} rate`
            }
            text={open ? 'Cancel' : 'Ask for a new rate'}
            expanded={open}
            onPress={() => {
              setProblem('');
              setOpen(!open);
            }}
            s={s}
          />
        </View>
      ) : null}
    </TeachingCard>
  );
}

/** ADR-043 §2: the tutor's rates by subject and grade, and what each class pays them. */
export function RatesSection({ orgId, s }: { orgId: string; s: BookingStyles }) {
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
  if (!rates.data)
    return rates.error ? (
      <TeachingStatus error={errorMessage(rates.error, 'Could not load your rates.')} />
    ) : (
      <RatesSkeleton />
    );
  const { table, classes, request, canAsk } = rates.data;
  const requestText = request ? describeOwnPayRequest(request, formatMinor) : null;
  const names = new Map(table.subjects.map((item) => [item.subjectId, item.subject]));
  return (
    <>
      <TeachingStatus notice={notice} />
      {requestText ? (
        <View style={s.offerNote}>
          <Text accessibilityLabel="Your pay request" style={s.body}>
            {requestText}
          </Text>
        </View>
      ) : null}
      {table.subjects.length ? null : (
        <TeachingEmpty icon={Coins} s={s}>
          You have no subjects set up for booking yet.
        </TeachingEmpty>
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
      <TeachingCard
        icon={School}
        title="Your classes"
        description={
          classes.length
            ? 'What each class pays you. The academy sets it for the class, so it can differ from your rate.'
            : 'Classes appear here once you teach them.'
        }
        s={s}
      >
        {classes.map((room) => (
          <View key={room.classroomId} style={s.historyRow}>
            <Text style={[s.body, { fontWeight: '600' }]}>
              {room.classroom ?? 'Class'}
            </Text>
            <View style={s.row}>
              <Text style={[s.muted, s.grow]}>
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
          </View>
        ))}
      </TeachingCard>
    </>
  );
}
