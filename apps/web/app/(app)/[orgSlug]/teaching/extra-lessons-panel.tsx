'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LESSON_PROPOSAL_COPY as COPY,
  LESSON_PROPOSAL_NOTE_MAX,
  WAITING_PROPOSAL_STATUSES,
  type CreateLessonProposalPayload,
  type LessonProposalOptionsVM,
  type LessonProposalVM,
  type TutorLessonProposalsVM,
} from '@iconicedu/shared-types';
import { CalendarPlus, Inbox } from 'lucide-react';
import { Button, Textarea } from '@iconicedu/ui-web';
import { useStaffAction } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';
import { AdminNativeSelect } from '@iconicedu/web/components/admin/admin-form';
import { formatLessonMoment } from '@iconicedu/web/lib/lessons/lesson-format';
import { FormSkeleton } from './teaching-skeletons';
import {
  ChoiceTile,
  StatusBadge,
  TeachingCard,
  TeachingColumns,
  TeachingEmpty,
  TeachingStatus,
} from './teaching-ui';

export interface ExtraLessonsPanelApi {
  list: () => Promise<TutorLessonProposalsVM>;
  options: (enrollmentId: string) => Promise<LessonProposalOptionsVM>;
  propose: (
    enrollmentId: string,
    input: CreateLessonProposalPayload,
  ) => Promise<LessonProposalVM>;
  withdraw: (proposalId: string) => Promise<LessonProposalVM>;
}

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

/**
 * ADR-032 §3: the tutor proposes one-off lessons from their free hours on a weekly
 * class. The family answers; the times stay held until then. The academy turns this on
 * per subject or tutor and sets the weekly limit.
 */
export function ExtraLessonsPanel({ api }: { api: ExtraLessonsPanelApi }) {
  const [view, setView] = useState<TutorLessonProposalsVM>();
  const [enrollmentId, setEnrollmentId] = useState('');
  const [options, setOptions] = useState<LessonProposalOptionsVM>();
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => api.list(), {
      fallback: 'Could not load your extra lessons.',
      keepMessages: true,
    });
    if (result) setView(result);
  }, [api, run]);

  useEffect(() => {
    void load();
  }, [load]);

  /** `keepMessages`: a reload after proposing keeps its confirmation on screen. */
  const choose = async (next: string, keepMessages = false) => {
    setEnrollmentId(next);
    setOptions(undefined);
    setChosen([]);
    if (!next) return;
    const result = await run(() => api.options(next), {
      fallback: 'Could not load your free times.',
      keepMessages,
    });
    if (result) setOptions(result);
  };

  const classroom = view?.classrooms.find((row) => row.enrollmentId === enrollmentId);
  const limit = options?.settings.weeklyLimit ?? 0;
  // The week each option is in: its count of lessons already used, plus those chosen.
  const weekOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const option of options?.options ?? []) {
      const day = new Date(option.startAt);
      const monday = new Date(day);
      monday.setDate(day.getDate() - ((day.getDay() + 6) % 7));
      map.set(option.startAt, monday.toDateString());
    }
    return map;
  }, [options]);
  const full = (startAt: string) => {
    const option = options?.options.find((row) => row.startAt === startAt);
    if (!option) return true;
    const week = weekOf.get(startAt);
    const picked = chosen.filter((other) => weekOf.get(other) === week).length;
    return option.weekUsed + picked >= limit;
  };

  const toggle = (startAt: string) =>
    setChosen((current) =>
      current.includes(startAt)
        ? current.filter((other) => other !== startAt)
        : [...current, startAt],
    );

  const propose = async () => {
    const result = await run(
      () =>
        api.propose(enrollmentId, {
          startAts: chosen,
          note: note.trim() || undefined,
          operationKey,
        }),
      {
        fallback: 'Could not send your proposal.',
        done: (proposal) =>
          proposal.status === 'awaiting_staff'
            ? 'Sent to the academy to approve first.'
            : 'Sent to the family.',
      },
    );
    if (!result) return;
    setOperationKey(crypto.randomUUID());
    setChosen([]);
    setNote('');
    await Promise.all([load(), choose(enrollmentId, true)]);
  };

  const withdraw = async (proposalId: string) => {
    const result = await run(() => api.withdraw(proposalId), {
      fallback: 'Could not withdraw.',
      done: 'Withdrawn. The times are free again.',
    });
    if (result) await load();
  };

  const proposals = view?.proposals ?? [];

  return (
    <section className="space-y-6" aria-label="Extra lessons">
      <TeachingStatus error={error} notice={notice} />
      {view && !view.classrooms.length ? (
        <TeachingEmpty icon={CalendarPlus}>
          You have no weekly classes to add lessons to.
        </TeachingEmpty>
      ) : null}
      {view && (view.classrooms.length || proposals.length) ? (
        <TeachingColumns
          main={
            view.classrooms.length ? (
              <TeachingCard
                icon={CalendarPlus}
                title="Propose lessons"
                description="Pick a class, then the times that suit you."
                className="space-y-5"
              >
                <label className="flex flex-col gap-2 text-sm font-medium">
                  Class
                  <AdminNativeSelect
                    value={enrollmentId}
                    disabled={busy}
                    onChange={(event) => void choose(event.target.value)}
                  >
                    <option value="">Choose a class</option>
                    {view.classrooms.map((row) => (
                      <option key={row.enrollmentId} value={row.enrollmentId}>
                        {[row.classroomTitle ?? 'Class', row.learnerName]
                          .filter(Boolean)
                          .join(' · ')}
                      </option>
                    ))}
                  </AdminNativeSelect>
                </label>
                {classroom && !classroom.allowed && !options?.unavailable ? (
                  <p className="text-sm">{COPY.notAllowed}</p>
                ) : null}
                {options?.unavailable ? (
                  <p className="text-sm">{UNAVAILABLE[options.unavailable]}</p>
                ) : null}
                {options && !options.unavailable ? (
                  <>
                    <p className="text-sm text-muted-foreground">
                      Up to {lessons(limit)} a week for this learner, counting ones
                      already added or waiting for an answer.
                    </p>
                    {options.options.length ? (
                      <ul
                        className="grid gap-2 sm:grid-cols-2"
                        aria-label="Your free times"
                      >
                        {options.options.map((option) => {
                          const on = chosen.includes(option.startAt);
                          const label = formatLessonMoment(option.startAt);
                          return (
                            <li key={option.startAt}>
                              <ChoiceTile
                                type="checkbox"
                                checked={on}
                                disabled={busy || (!on && full(option.startAt))}
                                onChange={() => toggle(option.startAt)}
                              >
                                {label}
                              </ChoiceTile>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="text-sm">
                        No free times in the next {options.settings.lookAheadDays} days.
                      </p>
                    )}
                    <label className="flex flex-col gap-2 text-sm font-medium">
                      Note for the family (optional)
                      <Textarea
                        value={note}
                        maxLength={LESSON_PROPOSAL_NOTE_MAX}
                        disabled={busy}
                        placeholder="What these lessons are for"
                        onChange={(event) => setNote(event.target.value)}
                      />
                    </label>
                    <p className="text-sm text-muted-foreground">{COPY.heldNote}</p>
                    <Button
                      type="button"
                      disabled={busy || !chosen.length}
                      onClick={() => void propose()}
                    >
                      {chosen.length ? `Propose ${lessons(chosen.length)}` : 'Propose'}
                    </Button>
                  </>
                ) : null}
              </TeachingCard>
            ) : null
          }
          side={
            <TeachingCard icon={Inbox} title="Your proposals" className="px-5 py-1">
              {proposals.length ? (
                <ul className="divide-y divide-border/60">
                  {proposals.map((proposal) => (
                    <ProposalRow
                      key={proposal.proposalId}
                      proposal={proposal}
                      busy={busy}
                      withdraw={() => void withdraw(proposal.proposalId)}
                    />
                  ))}
                </ul>
              ) : (
                <p className="py-4 text-sm text-muted-foreground">
                  Lessons you propose appear here with the family’s answer.
                </p>
              )}
            </TeachingCard>
          }
        />
      ) : null}
      {!view && !error ? <FormSkeleton label="Loading extra lessons…" /> : null}
    </section>
  );
}

function ProposalRow({
  proposal,
  busy,
  withdraw,
}: {
  proposal: LessonProposalVM;
  busy: boolean;
  withdraw: () => void;
}) {
  const waiting = WAITING_PROPOSAL_STATUSES.includes(proposal.status);
  const booked = proposal.times.filter((time) => time.status === 'booked').length;
  return (
    <li className="space-y-2 py-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {[proposal.classroomTitle ?? 'Class', proposal.learnerName]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <StatusBadge
          tone={waiting ? 'waiting' : proposal.status === 'accepted' ? 'done' : 'closed'}
        >
          {COPY.status[proposal.status]}
        </StatusBadge>
      </div>
      <ul className="text-muted-foreground">
        {proposal.times.map((time) => (
          <li key={time.timeId}>
            {formatLessonMoment(time.startAt)}
            {time.status === 'booked' ? ' · booked' : ''}
          </li>
        ))}
      </ul>
      {proposal.status === 'accepted' ? (
        <p>
          {booked
            ? `${lessons(booked)} booked.`
            : 'Accepted, but the times were taken before they could be booked.'}
        </p>
      ) : null}
      {proposal.declineReason ? <p>“{proposal.declineReason}”</p> : null}
      {proposal.status === 'awaiting_family' || proposal.status === 'awaiting_staff' ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">
            Expires {formatLessonMoment(proposal.expiresAt)}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={withdraw}
          >
            Withdraw
          </Button>
        </div>
      ) : null}
    </li>
  );
}
