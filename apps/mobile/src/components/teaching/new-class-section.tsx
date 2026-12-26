import React, { useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CLASS_OFFER_COPY as COPY,
  CLASS_OFFER_NAME_HINT_MAX,
  CLASS_OFFER_NOTE_MAX,
  WAITING_CLASS_OFFER_STATUSES,
  type ClassOfferTimesVM,
} from '@iconicedu/shared-types';
import { ApiError } from '@/lib/api/http-client';
import {
  fetchClassOfferTimes,
  fetchTutorClassOffers,
  offerClass,
  withdrawClassOffer,
} from '@/lib/api/class-offers';
import { operationKey } from '@/lib/billing/billing-format';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

type Styles = ReturnType<typeof makeBillingStyles>;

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

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function message(error: unknown, fallback: string) {
  return error instanceof ApiError && error.status < 500 && error.message
    ? error.message
    : fallback;
}

/**
 * ADR-032 §7 on mobile: the tutor offers a weekly class to a family they teach, for a
 * brother or sister. The family chooses or adds the child and books it.
 */
export function NewClassSection({ orgId, s }: { orgId: string; s: Styles }) {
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
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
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

  const act = async (work: () => Promise<string>, fallback: string) => {
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      setNotice(await work());
    } catch (error) {
      setProblem(message(error, fallback));
    } finally {
      setBusy(false);
    }
  };

  if (list.error)
    return (
      <Text style={s.error}>
        {message(list.error, 'Could not load your class offers.')}
      </Text>
    );
  const data = list.data;
  if (!data) return null;
  const subjects = data.subjects.filter((subject) => subject.allowed);

  const chips = <T,>(
    rows: T[],
    id: (row: T) => string,
    label: (row: T) => string,
    value: string,
    set: (next: string) => void,
  ) => (
    <View style={s.chips}>
      {rows.map((row) => {
        const on = id(row) === value;
        return (
          <TouchableOpacity
            key={id(row)}
            accessibilityRole="radio"
            accessibilityLabel={label(row)}
            accessibilityState={{ checked: on, disabled: busy }}
            disabled={busy}
            onPress={() => {
              set(id(row));
              setFirstLessonAt('');
            }}
            style={[s.chip, on && s.chipSelected]}
          >
            <Text style={s.chipText}>{label(row)}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );

  const send = () =>
    act(async () => {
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
    }, 'Could not send your offer.');

  return (
    <View style={{ gap: 12 }}>
      <Text style={s.muted}>
        Offer a weekly class to a family you teach, for a brother or sister. The family
        chooses which child it’s for, adds them if needed, and books it at the usual
        price.
      </Text>
      {problem ? <Text style={s.error}>{problem}</Text> : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {notice}
        </Text>
      ) : null}
      {!data.families.length ? (
        <Text style={s.body}>
          You can offer a class to families you teach now. To reach a new family, share
          your invitation link.
        </Text>
      ) : !subjects.length ? (
        <Text style={s.body}>{COPY.notAllowed}</Text>
      ) : (
        <View style={s.card}>
          <Text style={s.sectionLabel}>Family</Text>
          {chips(
            data.families,
            (row) => row.familyId,
            (row) => row.label,
            familyId,
            setFamilyId,
          )}
          <Text style={s.sectionLabel}>Subject</Text>
          {chips(
            subjects,
            (row) => row.subjectId,
            (row) => row.name,
            subjectId,
            setSubjectId,
          )}
          <Text style={s.sectionLabel}>The grade the family told you</Text>
          {chips(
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
              <Text style={s.sectionLabel}>
                Week of {weekStart} ({timezone})
              </Text>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy || week === 0 }}
                  disabled={busy || week === 0}
                  onPress={() => setWeek((current) => current - 1)}
                >
                  <Text style={s.secondaryButtonText}>Earlier</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  onPress={() => setWeek((current) => current + 1)}
                >
                  <Text style={s.secondaryButtonText}>Later</Text>
                </TouchableOpacity>
              </View>
              {times.data?.unavailable ? (
                <Text style={s.body}>{UNAVAILABLE[times.data.unavailable]}</Text>
              ) : times.data && !times.data.times.length ? (
                <Text style={s.body}>
                  No free weekly times this week. Try a later week.
                </Text>
              ) : (
                (times.data?.times ?? []).map((time) => {
                  const on = time.firstLessonAt === firstLessonAt;
                  const label = `${when(time.firstLessonAt)} · weekly, ${time.lessonCount} lessons`;
                  return (
                    <TouchableOpacity
                      key={time.firstLessonAt}
                      accessibilityRole="radio"
                      accessibilityLabel={label}
                      accessibilityState={{ checked: on, disabled: busy }}
                      disabled={busy}
                      onPress={() => setFirstLessonAt(time.firstLessonAt)}
                      style={[s.chip, on && s.chipSelected]}
                    >
                      <Text style={s.chipText}>{label}</Text>
                    </TouchableOpacity>
                  );
                })
              )}
              <TextInput
                accessibilityLabel="The child’s first name, if you know it"
                placeholder="The child’s first name (optional)"
                value={nameHint}
                maxLength={CLASS_OFFER_NAME_HINT_MAX}
                onChangeText={setNameHint}
                style={s.input}
              />
              <TextInput
                accessibilityLabel="Note for the family"
                placeholder="Note for the family (optional)"
                value={note}
                maxLength={CLASS_OFFER_NOTE_MAX}
                multiline
                onChangeText={setNote}
                style={s.input}
              />
              <Text style={s.muted}>{COPY.heldNote}</Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{ disabled: busy || !firstLessonAt }}
                disabled={busy || !firstLessonAt}
                onPress={() => void send()}
                style={[s.button, (busy || !firstLessonAt) && s.disabled]}
              >
                <Text style={s.buttonText}>Offer this class</Text>
              </TouchableOpacity>
            </>
          ) : null}
        </View>
      )}
      {data.offers.length ? <Text style={s.sectionLabel}>Your offers</Text> : null}
      {data.offers.map((offer) => {
        const waiting = WAITING_CLASS_OFFER_STATUSES.includes(offer.status);
        return (
          <View key={offer.offerId} style={s.card}>
            <Text style={s.title}>
              {[offer.subjectName ?? 'Class', offer.familyLabel].join(' · ')}
            </Text>
            <Text style={s.muted}>
              {COPY.status[offer.status]} · weekly from {when(offer.firstLessonAt)}
              {offer.learnerName ? ` · for ${offer.learnerName}` : ''}
            </Text>
            {offer.declineReason ? (
              <Text style={s.body}>“{offer.declineReason}”</Text>
            ) : null}
            {waiting ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() =>
                  void act(async () => {
                    await withdrawClassOffer(orgId, offer.offerId);
                    await queryClient.invalidateQueries({ queryKey: listKey });
                    return 'Withdrawn. The weekly time is free again.';
                  }, 'Could not withdraw.')
                }
              >
                <Text style={s.secondaryButtonText}>Withdraw</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
