import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Inbox } from 'lucide-react-native';
import {
  LESSON_PROPOSAL_COPY as COPY,
  LESSON_PROPOSAL_NOTE_MAX,
  WAITING_PROPOSAL_STATUSES,
  type LessonProposalOptionsVM,
  type LessonProposalVM,
} from '@iconicedu/shared-types';
import { FormSkeleton, TimesSkeleton } from '@/components/skeletons';
import {
  fetchLessonProposalOptions,
  fetchTutorLessonProposals,
  proposeLessons,
  withdrawLessonProposal,
} from '@/lib/api/lesson-proposals';
import { operationKey } from '@/lib/billing/billing-format';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { lessonMoment, lessonTime } from '@/lib/billing/lesson-times';
import { useTheme } from '@/providers/theme-provider';
import { errorMessage, groupByDay } from './teaching-format';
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
} from './teaching-ui';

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

/** Monday of a lesson's week, on this device, to keep to the weekly limit as you pick. */
function weekOf(iso: string) {
  const day = new Date(iso);
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return day.toDateString();
}

/** ADR-032 §3 on mobile: the tutor proposes one-off lessons from their free hours. */
export function ExtraLessonsSection({ orgId, s }: { orgId: string; s: BookingStyles }) {
  const { colors } = useTheme();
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
  const action = useTeachingAction();
  const { busy } = action;

  const data = list.data;
  if (!data) {
    return list.error ? (
      <TeachingStatus
        error={errorMessage(list.error, 'Could not load your extra lessons.')}
      />
    ) : (
      <FormSkeleton label="Loading extra lessons" />
    );
  }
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
    void action.run(
      'form',
      async () => {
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
      },
      'Could not send your proposal.',
    );
  const withdraw = (proposalId: string) =>
    void action.run(
      'list',
      async () => {
        await withdrawLessonProposal(orgId, proposalId);
        await queryClient.invalidateQueries({ queryKey: listKey });
        return 'Withdrawn. The times are free again.';
      },
      'Could not withdraw.',
    );

  return (
    <>
      {data.classrooms.length ? (
        <TeachingCard
          icon={CalendarPlus}
          title="Propose lessons"
          description="Pick a class, then the times that suit you."
          s={s}
        >
          <Labelled label="Class" s={s}>
            <View style={s.chips}>
              {data.classrooms.map((row) => (
                <TeachingPill
                  key={row.enrollmentId}
                  label={[row.classroomTitle ?? 'Class', row.learnerName]
                    .filter(Boolean)
                    .join(' · ')}
                  on={row.enrollmentId === enrollmentId}
                  disabled={busy}
                  onPress={() => {
                    action.clear();
                    setEnrollmentId(row.enrollmentId);
                    setChosen([]);
                  }}
                  s={s}
                />
              ))}
            </View>
          </Labelled>
          {enrollmentId && !plan ? (
            options.error ? (
              <TeachingStatus
                error={errorMessage(options.error, 'Could not load your free times.')}
              />
            ) : (
              <TimesSkeleton />
            )
          ) : null}
          {plan?.unavailable ? (
            <Text style={s.body}>{UNAVAILABLE[plan.unavailable]}</Text>
          ) : null}
          {plan && !plan.unavailable ? (
            <>
              <Text style={s.muted}>
                Up to {lessons(limit)} a week for this learner, counting ones already
                added or waiting for an answer.
              </Text>
              {plan.options.length ? null : (
                <Text style={s.body}>
                  No free times in the next {plan.settings.lookAheadDays} days.
                </Text>
              )}
              {groupByDay(plan.options, ({ startAt }) => startAt).map((day) => (
                <Labelled key={day.label} label={day.label} s={s}>
                  <View style={s.chips}>
                    {day.times.map(({ startAt }) => {
                      const on = chosen.includes(startAt);
                      return (
                        <TeachingPill
                          key={startAt}
                          many
                          label={lessonMoment(startAt)}
                          text={lessonTime(startAt)}
                          on={on}
                          disabled={busy || (!on && full(startAt))}
                          onPress={() =>
                            setChosen((current) =>
                              on
                                ? current.filter((other) => other !== startAt)
                                : [...current, startAt],
                            )
                          }
                          s={s}
                        />
                      );
                    })}
                  </View>
                </Labelled>
              ))}
              <Labelled label="Note for the family (optional)" help={COPY.heldNote} s={s}>
                <TextInput
                  accessibilityLabel="Note for the family"
                  placeholder="What these lessons are for"
                  placeholderTextColor={colors.textMuted}
                  value={note}
                  maxLength={LESSON_PROPOSAL_NOTE_MAX}
                  multiline
                  onChangeText={setNote}
                  style={s.input}
                />
              </Labelled>
            </>
          ) : null}
          <ActionStatus action={action} from="form" />
          {plan && !plan.unavailable ? (
            <TeachingButton
              label={chosen.length ? `Propose ${lessons(chosen.length)}` : 'Propose'}
              disabled={busy || !chosen.length}
              onPress={propose}
              s={s}
            />
          ) : null}
        </TeachingCard>
      ) : (
        <TeachingEmpty icon={CalendarPlus} s={s}>
          You have no weekly classes to add lessons to.
        </TeachingEmpty>
      )}
      {data.classrooms.length || data.proposals.length ? (
        <TeachingCard icon={Inbox} title="Your proposals" s={s}>
          <ActionStatus action={action} from="list" />
          {data.proposals.length ? null : (
            <Text style={s.muted}>
              Lessons you propose appear here with the family’s answer.
            </Text>
          )}
          {data.proposals.map((proposal) => (
            <ProposalRow
              key={proposal.proposalId}
              proposal={proposal}
              busy={busy}
              withdraw={() => withdraw(proposal.proposalId)}
              s={s}
            />
          ))}
        </TeachingCard>
      ) : null}
    </>
  );
}

function ProposalRow({
  proposal,
  busy,
  withdraw,
  s,
}: {
  proposal: LessonProposalVM;
  busy: boolean;
  withdraw: () => void;
  s: BookingStyles;
}) {
  const waiting = WAITING_PROPOSAL_STATUSES.includes(proposal.status);
  const booked = proposal.times.filter((time) => time.status === 'booked').length;
  return (
    <View style={[s.historyRow, { gap: 6 }]}>
      <Text style={[s.body, { fontWeight: '600' }]}>
        {[proposal.classroomTitle ?? 'Class', proposal.learnerName]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      <StatusBadge
        tone={waiting ? 'waiting' : proposal.status === 'accepted' ? 'done' : 'closed'}
      >
        {COPY.status[proposal.status]}
      </StatusBadge>
      {proposal.times.map((time) => (
        <Text key={time.timeId} style={s.muted}>
          {lessonMoment(time.startAt)}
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
      {proposal.status === 'awaiting_family' || proposal.status === 'awaiting_staff' ? (
        <View style={s.row}>
          <Text style={[s.muted, s.grow]}>
            Expires {lessonMoment(proposal.expiresAt)}
          </Text>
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
