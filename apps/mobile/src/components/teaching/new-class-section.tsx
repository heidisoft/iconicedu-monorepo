import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { GraduationCap, Inbox } from 'lucide-react-native';
import {
  CLASS_OFFER_COPY as COPY,
  CLASS_OFFER_NAME_HINT_MAX,
  CLASS_OFFER_NOTE_MAX,
  WAITING_CLASS_OFFER_STATUSES,
  type ClassOfferTimesVM,
  type TutorClassOfferVM,
} from '@iconicedu/shared-types';
import { FormSkeleton, TimesSkeleton } from '@/components/skeletons';
import {
  fetchClassOfferTimes,
  fetchTutorClassOffers,
  offerClass,
  withdrawClassOffer,
} from '@/lib/api/class-offers';
import { operationKey } from '@/lib/billing/billing-format';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { lessonMoment, lessonTime } from '@/lib/billing/lesson-times';
import { useTheme } from '@/providers/theme-provider';
import { errorMessage, formatDay, groupByDay } from './teaching-format';
import {
  ActionStatus,
  Labelled,
  StatusBadge,
  TeachingButton,
  TeachingCard,
  TeachingEmpty,
  TeachingPill,
  TeachingStatus,
  useTeachingAction,
  WeekSwitcher,
} from './teaching-ui';

const UNAVAILABLE: Record<NonNullable<ClassOfferTimesVM['unavailable']>, string> = {
  not_allowed: COPY.notAllowed,
  not_offered: 'This subject isn’t open for booking yet.',
  no_tutor_hours:
    'No weekly times: check you teach this grade and have set your weekly availability.',
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Monday of this week (YYYY-MM-DD) in a time zone, moved by whole weeks. */
export function weekStartIn(timezone: string, weeks = 0, now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now);
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return new Date(day.getTime() + weeks * 7 * DAY_MS).toISOString().slice(0, 10);
}

/**
 * ADR-032 §7 on mobile: the tutor offers a weekly class to a family they teach, for a
 * brother or sister. The family chooses or adds the child and books it.
 */
export function NewClassSection({ orgId, s }: { orgId: string; s: BookingStyles }) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const listKey = ['tutor-class-offers', orgId];
  const list = useQuery({
    queryKey: listKey,
    queryFn: () => fetchTutorClassOffers(orgId),
  });
  const [familyId, setFamilyId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [gradeId, setGradeId] = useState('');
  const [week, setWeek] = useState(0);
  const [firstLessonAt, setFirstLessonAt] = useState('');
  const [nameHint, setNameHint] = useState('');
  const [note, setNote] = useState('');
  const [key, setKey] = useState(() => operationKey('class-offer'));
  const action = useTeachingAction();
  const { busy } = action;
  const timezone = list.data?.timezone ?? 'UTC';
  const family = list.data?.families.find((row) => row.familyId === familyId);
  const ready = Boolean(familyId && subjectId && gradeId && !family?.hasWaitingOffer);
  const weekStart = weekStartIn(timezone, week);
  const times = useQuery({
    queryKey: ['tutor-class-offer-times', orgId, familyId, subjectId, gradeId, weekStart],
    enabled: ready,
    queryFn: () =>
      fetchClassOfferTimes(orgId, { familyId, subjectId, gradeId, weekStart }),
  });

  const data = list.data;
  if (!data) {
    return list.error ? (
      <TeachingStatus
        error={errorMessage(list.error, 'Could not load your class offers.')}
      />
    ) : (
      <FormSkeleton label="Loading class offers" />
    );
  }
  const subjects = data.subjects.filter((subject) => subject.allowed);

  const choice = <T,>(
    title: string,
    rows: T[],
    id: (row: T) => string,
    label: (row: T) => string,
    value: string,
    set: (next: string) => void,
  ) => (
    <Labelled label={title} s={s}>
      <View style={s.chips}>
        {rows.map((row) => (
          <TeachingPill
            key={id(row)}
            label={label(row)}
            on={id(row) === value}
            disabled={busy}
            onPress={() => {
              action.clear();
              set(id(row));
              setFirstLessonAt('');
            }}
            s={s}
          />
        ))}
      </View>
    </Labelled>
  );
  const goTo = (weeks: number) => {
    setWeek(weeks);
    setFirstLessonAt('');
  };

  const send = () =>
    void action.run(
      'form',
      async () => {
        const sent = await offerClass(orgId, {
          familyId,
          subjectId,
          gradeId,
          firstLessonAt,
          childNameHint: nameHint.trim() || undefined,
          note: note.trim() || undefined,
          operationKey: key,
        });
        setKey(operationKey('class-offer'));
        setFamilyId('');
        setFirstLessonAt('');
        setNameHint('');
        setNote('');
        await queryClient.invalidateQueries({ queryKey: listKey });
        return sent.status === 'awaiting_staff'
          ? 'Sent to the academy to approve first.'
          : 'Sent to the family.';
      },
      'Could not send your offer.',
    );
  const withdraw = (offerId: string) =>
    void action.run(
      'list',
      async () => {
        await withdrawClassOffer(orgId, offerId);
        await queryClient.invalidateQueries({ queryKey: listKey });
        return 'Withdrawn. The weekly time is free again.';
      },
      'Could not withdraw.',
    );
  const canOffer = data.families.length > 0 && subjects.length > 0;

  return (
    <>
      {canOffer ? (
        <TeachingCard
          icon={GraduationCap}
          title="Offer a class"
          description="Choose the family, subject and grade to see your free weekly times."
          s={s}
        >
          {choice(
            'Family',
            data.families,
            (row) => row.familyId,
            (row) => row.label,
            familyId,
            setFamilyId,
          )}
          {choice(
            'Subject',
            subjects,
            (row) => row.subjectId,
            (row) => row.name,
            subjectId,
            setSubjectId,
          )}
          {choice(
            'The grade the family told you',
            data.grades,
            (row) => row.gradeId,
            (row) => row.label,
            gradeId,
            setGradeId,
          )}
          {family?.hasWaitingOffer ? (
            <Text style={s.body}>
              You already have an open offer for this family. Withdraw it below, or wait
              for their answer.
            </Text>
          ) : null}
          {ready ? (
            <>
              <View style={s.divider} />
              <WeekSwitcher
                label={`Week of ${formatDay(weekStart)}`}
                disabled={busy}
                onEarlier={week === 0 ? null : () => goTo(week - 1)}
                onLater={() => goTo(week + 1)}
                s={s}
              />
              {!times.data ? (
                times.error ? (
                  <TeachingStatus
                    error={errorMessage(times.error, 'Could not load your weekly times.')}
                  />
                ) : (
                  <TimesSkeleton />
                )
              ) : times.data.unavailable ? (
                <Text style={s.body}>{UNAVAILABLE[times.data.unavailable]}</Text>
              ) : times.data.times.length ? (
                groupByDay(times.data.times, (time) => time.firstLessonAt).map((day) => (
                  <Labelled key={day.label} label={day.label} s={s}>
                    <View style={s.chips}>
                      {day.times.map((time) => (
                        <TeachingPill
                          key={time.firstLessonAt}
                          label={`${lessonMoment(time.firstLessonAt)} · weekly, ${time.lessonCount} lessons`}
                          text={`${lessonTime(time.firstLessonAt)} · ${time.lessonCount} lessons`}
                          on={time.firstLessonAt === firstLessonAt}
                          disabled={busy}
                          onPress={() => setFirstLessonAt(time.firstLessonAt)}
                          s={s}
                        />
                      ))}
                    </View>
                  </Labelled>
                ))
              ) : (
                <Text style={s.body}>
                  No free weekly times this week. Try a later week.
                </Text>
              )}
              <Labelled label="The child’s first name (optional)" s={s}>
                <TextInput
                  accessibilityLabel="The child’s first name, if you know it"
                  placeholder="If you know it"
                  placeholderTextColor={colors.textMuted}
                  value={nameHint}
                  maxLength={CLASS_OFFER_NAME_HINT_MAX}
                  onChangeText={setNameHint}
                  style={s.input}
                />
              </Labelled>
              <Labelled label="Note for the family (optional)" help={COPY.heldNote} s={s}>
                <TextInput
                  accessibilityLabel="Note for the family"
                  value={note}
                  maxLength={CLASS_OFFER_NOTE_MAX}
                  multiline
                  onChangeText={setNote}
                  style={s.input}
                />
              </Labelled>
            </>
          ) : null}
          <ActionStatus action={action} from="form" />
          {ready ? (
            <TeachingButton
              label="Offer this class"
              disabled={busy || !firstLessonAt}
              onPress={send}
              s={s}
            />
          ) : null}
        </TeachingCard>
      ) : (
        <TeachingEmpty icon={GraduationCap} s={s}>
          {data.families.length
            ? COPY.notAllowed
            : 'You can offer a class to families you teach now. To reach a new family, share your invitation link.'}
        </TeachingEmpty>
      )}
      {canOffer || data.offers.length ? (
        <TeachingCard icon={Inbox} title="Your offers" s={s}>
          <ActionStatus action={action} from="list" />
          {data.offers.length ? null : (
            <Text style={s.muted}>
              Classes you offer appear here with the family’s answer.
            </Text>
          )}
          {data.offers.map((offer) => (
            <OfferRow
              key={offer.offerId}
              offer={offer}
              busy={busy}
              withdraw={() => withdraw(offer.offerId)}
              s={s}
            />
          ))}
        </TeachingCard>
      ) : null}
    </>
  );
}

function OfferRow({
  offer,
  busy,
  withdraw,
  s,
}: {
  offer: TutorClassOfferVM;
  busy: boolean;
  withdraw: () => void;
  s: BookingStyles;
}) {
  const waiting = WAITING_CLASS_OFFER_STATUSES.includes(offer.status);
  return (
    <View style={[s.historyRow, { gap: 6 }]}>
      <Text style={[s.body, { fontWeight: '600' }]}>
        {[offer.subjectName ?? 'Class', offer.familyLabel].join(' · ')}
      </Text>
      <StatusBadge
        tone={waiting ? 'waiting' : offer.status === 'booked' ? 'done' : 'closed'}
      >
        {COPY.status[offer.status]}
      </StatusBadge>
      <Text style={s.muted}>
        Weekly from {lessonMoment(offer.firstLessonAt)}
        {offer.gradeLabel ? ` · ${offer.gradeLabel}` : ''}
        {offer.learnerName ? ` · for ${offer.learnerName}` : ''}
      </Text>
      {offer.declineReason ? <Text style={s.body}>“{offer.declineReason}”</Text> : null}
      {waiting ? (
        <View style={s.row}>
          <Text style={[s.muted, s.grow]}>Expires {lessonMoment(offer.expiresAt)}</Text>
          <TeachingButton
            kind="small"
            label="Withdraw"
            disabled={busy}
            onPress={withdraw}
            s={s}
          />
        </View>
      ) : null}
    </View>
  );
}
