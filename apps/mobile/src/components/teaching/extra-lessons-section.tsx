import React, { useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LESSON_PROPOSAL_COPY as COPY,
  LESSON_PROPOSAL_NOTE_MAX,
  type LessonProposalOptionsVM,
  type LessonProposalVM,
} from '@iconicedu/shared-types';
import { ApiError } from '@/lib/api/http-client';
import {
  fetchLessonProposalOptions,
  fetchTutorLessonProposals,
  proposeLessons,
  withdrawLessonProposal,
} from '@/lib/api/lesson-proposals';
import { operationKey } from '@/lib/billing/billing-format';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

type Styles = ReturnType<typeof makeBillingStyles>;

const UNAVAILABLE: Record<NonNullable<LessonProposalOptionsVM['unavailable']>, string> = {
  not_allowed: COPY.notAllowed,
  not_active: 'This class has no weekly lesson to add to.',
  no_tutor_hours:
    'Set your weekly availability first: extra lessons come from those hours.',
  paused: 'Lessons are paused for this class.',
};

function lessons(count: number) {
  return `${count} extra ${count === 1 ? 'lesson' : 'lessons'}`;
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

/** Monday of a lesson's week, on this device, to keep to the weekly limit as you pick. */
function weekOf(iso: string) {
  const day = new Date(iso);
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return day.toDateString();
}

function message(error: unknown, fallback: string) {
  return error instanceof ApiError && error.status < 500 && error.message
    ? error.message
    : fallback;
}

/** ADR-032 §3 on mobile: the tutor proposes one-off lessons from their free hours. */
export function ExtraLessonsSection({ orgId, s }: { orgId: string; s: Styles }) {
  const queryClient = useQueryClient();
  const listKey = ['tutor-lesson-proposals', orgId];
  const list = useQuery({
    queryKey: listKey,
    queryFn: () => fetchTutorLessonProposals(orgId),
  });
  const [enrollmentId, setEnrollmentId] = useState('');
  const options = useQuery({
    queryKey: ['tutor-lesson-proposal-options', orgId, enrollmentId],
    enabled: Boolean(enrollmentId),
    queryFn: () => fetchLessonProposalOptions(orgId, enrollmentId),
  });
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [key, setKey] = useState(() => operationKey('lesson-proposal'));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');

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
      <Text style={s.error}>{message(list.error, 'Could not load extra lessons.')}</Text>
    );
  const data = list.data;
  if (!data) return null;
  const plan = options.data;
  const limit = plan?.settings.weeklyLimit ?? 0;
  const full = (startAt: string) => {
    const option = plan?.options.find((row) => row.startAt === startAt);
    if (!option) return true;
    const week = weekOf(startAt);
    const picked = chosen.filter((other) => weekOf(other) === week).length;
    return option.weekUsed + picked >= limit;
  };

  const propose = () =>
    act(async () => {
      const sent = await proposeLessons(orgId, enrollmentId, {
        startAts: chosen,
        note: note.trim() || undefined,
        operationKey: key,
      });
      setKey(operationKey('lesson-proposal'));
      setChosen([]);
      setNote('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: listKey }),
        options.refetch(),
      ]);
      return sent.status === 'awaiting_staff'
        ? 'Sent to the academy to approve first.'
        : 'Sent to the family.';
    }, 'Could not send your proposal.');

  return (
    <>
      <View style={s.card}>
        <Text style={s.title}>Extra lessons</Text>
        <Text style={s.muted}>
          Offer a family one-off lessons from your free hours. They choose which to
          accept, and pay the way they pay for their weekly class.
        </Text>
        {!data.classrooms.length ? (
          <Text style={s.body}>You have no weekly classes to add lessons to.</Text>
        ) : null}
        <View style={s.chips}>
          {data.classrooms.map((row) => {
            const label = [row.classroomTitle ?? 'Class', row.learnerName]
              .filter(Boolean)
              .join(' · ');
            const on = row.enrollmentId === enrollmentId;
            return (
              <TouchableOpacity
                key={row.enrollmentId}
                accessibilityRole="radio"
                accessibilityLabel={label}
                accessibilityState={{ selected: on }}
                onPress={() => {
                  setEnrollmentId(row.enrollmentId);
                  setChosen([]);
                }}
                style={[s.chip, on && s.chipSelected]}
              >
                <Text style={s.chipText}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        {plan?.unavailable ? (
          <Text style={s.body}>{UNAVAILABLE[plan.unavailable]}</Text>
        ) : null}
        {plan && !plan.unavailable ? (
          <>
            <Text style={s.muted}>
              Up to {lessons(limit)} a week for this learner, counting ones already added
              or waiting for an answer.
            </Text>
            {plan.options.length ? (
              <View style={s.chips}>
                {plan.options.map((option) => {
                  const on = chosen.includes(option.startAt);
                  const disabled = busy || (!on && full(option.startAt));
                  const label = when(option.startAt);
                  return (
                    <TouchableOpacity
                      key={option.startAt}
                      accessibilityRole="checkbox"
                      accessibilityLabel={label}
                      accessibilityState={{ checked: on, disabled }}
                      disabled={disabled}
                      onPress={() =>
                        setChosen((current) =>
                          on
                            ? current.filter((other) => other !== option.startAt)
                            : [...current, option.startAt],
                        )
                      }
                      style={[s.chip, on && s.chipSelected, disabled && s.disabled]}
                    >
                      <Text style={s.chipText}>{label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : (
              <Text style={s.body}>
                No free times in the next {plan.settings.lookAheadDays} days.
              </Text>
            )}
            <TextInput
              accessibilityLabel="Note for the family"
              placeholder="Note for the family (optional)"
              value={note}
              maxLength={LESSON_PROPOSAL_NOTE_MAX}
              onChangeText={setNote}
              style={s.input}
            />
            <Text style={s.muted}>{COPY.heldNote}</Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || !chosen.length }}
              disabled={busy || !chosen.length}
              onPress={() => void propose()}
              style={[s.button, (busy || !chosen.length) && s.disabled]}
            >
              <Text style={s.buttonText}>
                {chosen.length ? `Propose ${lessons(chosen.length)}` : 'Propose'}
              </Text>
            </TouchableOpacity>
          </>
        ) : null}
        {problem ? <Text style={s.error}>{problem}</Text> : null}
        {notice ? (
          <Text accessibilityLiveRegion="polite" style={s.body}>
            {notice}
          </Text>
        ) : null}
      </View>
      {data.proposals.map((proposal) => (
        <ProposalCard
          key={proposal.proposalId}
          proposal={proposal}
          busy={busy}
          withdraw={() =>
            void act(async () => {
              await withdrawLessonProposal(orgId, proposal.proposalId);
              await queryClient.invalidateQueries({ queryKey: listKey });
              return 'Withdrawn. The times are free again.';
            }, 'Could not withdraw.')
          }
          s={s}
        />
      ))}
    </>
  );
}

function ProposalCard({
  proposal,
  busy,
  withdraw,
  s,
}: {
  proposal: LessonProposalVM;
  busy: boolean;
  withdraw: () => void;
  s: Styles;
}) {
  const booked = proposal.times.filter((time) => time.status === 'booked').length;
  const open =
    proposal.status === 'awaiting_family' || proposal.status === 'awaiting_staff';
  return (
    <View style={s.card}>
      <Text style={s.title}>
        {[proposal.classroomTitle ?? 'Class', proposal.learnerName]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      <Text style={s.muted}>{COPY.status[proposal.status]}</Text>
      {proposal.times.map((time) => (
        <Text key={time.timeId} style={s.body}>
          {when(time.startAt)}
          {time.status === 'booked' ? ' · booked' : ''}
        </Text>
      ))}
      {proposal.status === 'accepted' ? (
        <Text style={s.body}>
          {booked
            ? `${lessons(booked)} booked.`
            : 'Accepted, but the times were taken before they could be booked.'}
        </Text>
      ) : null}
      {proposal.declineReason ? (
        <Text style={s.body}>“{proposal.declineReason}”</Text>
      ) : null}
      {open ? (
        <>
          <Text style={s.muted}>Expires {when(proposal.expiresAt)}</Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Withdraw"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={withdraw}
            style={[s.secondaryButton, busy && s.disabled]}
          >
            <Text style={s.secondaryButtonText}>Withdraw</Text>
          </TouchableOpacity>
        </>
      ) : null}
    </View>
  );
}
