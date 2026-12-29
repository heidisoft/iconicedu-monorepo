'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CLASS_OFFER_COPY as COPY,
  CLASS_OFFER_NAME_HINT_MAX,
  CLASS_OFFER_NOTE_MAX,
  WAITING_CLASS_OFFER_STATUSES,
  type ClassOfferTimesQuery,
  type ClassOfferTimesVM,
  type CreateClassOfferPayload,
  type TutorClassOfferVM,
  type TutorClassOffersVM,
} from '@iconicedu/shared-types';
import {
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  Inbox,
  UsersRound,
} from 'lucide-react';
import { Button, Input, Textarea } from '@iconicedu/ui-web';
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

export interface NewClassPanelApi {
  list: () => Promise<TutorClassOffersVM>;
  times: (query: ClassOfferTimesQuery) => Promise<ClassOfferTimesVM>;
  offer: (input: CreateClassOfferPayload) => Promise<TutorClassOfferVM>;
  withdraw: (offerId: string) => Promise<TutorClassOfferVM>;
}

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
 * ADR-032 §7: the tutor offers a weekly class to a family they teach, for a brother or
 * sister. The family chooses or adds the child and books it; the time is held until
 * then. Tutors never see the family's other children.
 */
export function NewClassPanel({ api }: { api: NewClassPanelApi }) {
  const [view, setView] = useState<TutorClassOffersVM>();
  const [familyId, setFamilyId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [gradeId, setGradeId] = useState('');
  const [week, setWeek] = useState(0);
  const [times, setTimes] = useState<ClassOfferTimesVM>();
  const [firstLessonAt, setFirstLessonAt] = useState('');
  const [nameHint, setNameHint] = useState('');
  const [note, setNote] = useState('');
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => api.list(), {
      fallback: 'Could not load your class offers.',
      keepMessages: true,
    });
    if (result) setView(result);
  }, [api, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const timezone = view?.timezone ?? 'UTC';
  const ready = !!(familyId && subjectId && gradeId);
  const loadTimes = useCallback(
    async (keepMessages = false) => {
      setTimes(undefined);
      setFirstLessonAt('');
      if (!familyId || !subjectId || !gradeId) return;
      const result = await run(
        () =>
          api.times({
            familyId,
            subjectId,
            gradeId,
            weekStart: weekStartIn(timezone, week),
          }),
        { fallback: 'Could not load your weekly times.', keepMessages },
      );
      if (result) setTimes(result);
    },
    [api, familyId, gradeId, run, subjectId, timezone, week],
  );

  useEffect(() => {
    void loadTimes();
  }, [loadTimes]);

  const family = view?.families.find((row) => row.familyId === familyId);
  const allowedSubjects = view?.subjects.filter((subject) => subject.allowed) ?? [];

  const offer = async () => {
    const result = await run(
      () =>
        api.offer({
          familyId,
          subjectId,
          gradeId,
          firstLessonAt,
          childNameHint: nameHint.trim() || undefined,
          note: note.trim() || undefined,
          operationKey,
        }),
      {
        fallback: 'Could not send your offer.',
        done: (made) =>
          made.status === 'awaiting_staff'
            ? 'Sent to the academy to approve first.'
            : 'Sent to the family.',
      },
    );
    if (!result) return;
    setOperationKey(crypto.randomUUID());
    setNameHint('');
    setNote('');
    setFamilyId('');
    await load();
  };

  const withdraw = async (offerId: string) => {
    const result = await run(() => api.withdraw(offerId), {
      fallback: 'Could not withdraw.',
      done: 'Withdrawn. The weekly time is free again.',
    });
    if (result) await load();
  };

  const offers = view?.offers ?? [];
  const canOffer = !!view?.families.length && !!allowedSubjects.length;

  return (
    <section className="space-y-6" aria-label="New class">
      <TeachingStatus error={error} notice={notice} />
      {view && !view.families.length ? (
        <TeachingEmpty icon={UsersRound}>
          You can offer a class to families you teach now. To reach a new family, share
          your invitation link.
        </TeachingEmpty>
      ) : null}
      {view?.families.length && !allowedSubjects.length ? (
        <TeachingEmpty icon={GraduationCap}>{COPY.notAllowed}</TeachingEmpty>
      ) : null}
      {view && (canOffer || offers.length) ? (
        <TeachingColumns
          main={
            canOffer ? (
              <TeachingCard
                icon={GraduationCap}
                title="Offer a class"
                description="Choose who it’s for, then a weekly time."
                className="space-y-5"
              >
                <div className="grid gap-4 sm:grid-cols-3">
                  <label className="flex flex-col gap-2 text-sm font-medium">
                    Family
                    <AdminNativeSelect
                      value={familyId}
                      disabled={busy}
                      onChange={(event) => setFamilyId(event.target.value)}
                    >
                      <option value="">Choose a family</option>
                      {view.families.map((row) => (
                        <option key={row.familyId} value={row.familyId}>
                          {row.label}
                        </option>
                      ))}
                    </AdminNativeSelect>
                  </label>
                  <label className="flex flex-col gap-2 text-sm font-medium">
                    Subject
                    <AdminNativeSelect
                      value={subjectId}
                      disabled={busy}
                      onChange={(event) => setSubjectId(event.target.value)}
                    >
                      <option value="">Choose a subject</option>
                      {allowedSubjects.map((subject) => (
                        <option key={subject.subjectId} value={subject.subjectId}>
                          {subject.name}
                        </option>
                      ))}
                    </AdminNativeSelect>
                  </label>
                  <label className="flex flex-col gap-2 text-sm font-medium">
                    Grade
                    <AdminNativeSelect
                      value={gradeId}
                      disabled={busy}
                      onChange={(event) => setGradeId(event.target.value)}
                    >
                      <option value="">The grade the family told you</option>
                      {view.grades.map((grade) => (
                        <option key={grade.gradeId} value={grade.gradeId}>
                          {grade.label}
                        </option>
                      ))}
                    </AdminNativeSelect>
                  </label>
                </div>
                {family?.hasWaitingOffer ? (
                  <p className="text-sm">
                    You already have an open offer for this family. Withdraw it below, or
                    wait for their answer.
                  </p>
                ) : null}
                {ready && !family?.hasWaitingOffer ? (
                  <>
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="font-medium">
                        Week of {weekStartIn(timezone, week)} ({timezone})
                      </span>
                      <span className="flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy || week === 0}
                          onClick={() => setWeek((current) => current - 1)}
                        >
                          <ChevronLeft aria-hidden />
                          Earlier
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => setWeek((current) => current + 1)}
                        >
                          Later
                          <ChevronRight aria-hidden />
                        </Button>
                      </span>
                    </div>
                    {times?.unavailable ? (
                      <p className="text-sm">{UNAVAILABLE[times.unavailable]}</p>
                    ) : null}
                    {times && !times.unavailable ? (
                      times.times.length ? (
                        <ul
                          className="grid gap-2 sm:grid-cols-2"
                          aria-label="Weekly times"
                        >
                          {times.times.map((time) => (
                            <li key={time.firstLessonAt}>
                              <ChoiceTile
                                type="radio"
                                name="new-class-time"
                                checked={firstLessonAt === time.firstLessonAt}
                                disabled={busy}
                                onChange={() => setFirstLessonAt(time.firstLessonAt)}
                              >
                                {formatLessonMoment(time.firstLessonAt)} · weekly,{' '}
                                {time.lessonCount} lessons
                              </ChoiceTile>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-sm">
                          No free weekly times this week. Try a later week.
                        </p>
                      )
                    ) : null}
                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="flex flex-col gap-2 text-sm font-medium">
                        The child’s first name, if you know it (optional)
                        <Input
                          value={nameHint}
                          maxLength={CLASS_OFFER_NAME_HINT_MAX}
                          disabled={busy}
                          onChange={(event) => setNameHint(event.target.value)}
                        />
                      </label>
                      <label className="flex flex-col gap-2 text-sm font-medium">
                        Note for the family (optional)
                        <Textarea
                          value={note}
                          maxLength={CLASS_OFFER_NOTE_MAX}
                          disabled={busy}
                          onChange={(event) => setNote(event.target.value)}
                        />
                      </label>
                    </div>
                    <p className="text-sm text-muted-foreground">{COPY.heldNote}</p>
                    <Button
                      type="button"
                      disabled={busy || !firstLessonAt}
                      onClick={() => void offer()}
                    >
                      Offer this class
                    </Button>
                  </>
                ) : null}
              </TeachingCard>
            ) : null
          }
          side={
            <TeachingCard icon={Inbox} title="Your offers" className="px-5 py-1">
              {offers.length ? (
                <ul className="divide-y divide-border/60">
                  {offers.map((row) => (
                    <OfferRow
                      key={row.offerId}
                      offer={row}
                      busy={busy}
                      withdraw={() => void withdraw(row.offerId)}
                    />
                  ))}
                </ul>
              ) : (
                <p className="py-4 text-sm text-muted-foreground">
                  Classes you offer appear here with the family’s answer.
                </p>
              )}
            </TeachingCard>
          }
        />
      ) : null}
      {!view && !error ? <FormSkeleton label="Loading class offers…" /> : null}
    </section>
  );
}

function OfferRow({
  offer,
  busy,
  withdraw,
}: {
  offer: TutorClassOfferVM;
  busy: boolean;
  withdraw: () => void;
}) {
  const waiting = WAITING_CLASS_OFFER_STATUSES.includes(offer.status);
  return (
    <li className="space-y-2 py-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {[offer.subjectName ?? 'Class', offer.familyLabel].join(' · ')}
        </span>
        <StatusBadge
          tone={waiting ? 'waiting' : offer.status === 'booked' ? 'done' : 'closed'}
        >
          {COPY.status[offer.status]}
        </StatusBadge>
      </div>
      <p className="text-muted-foreground">
        Weekly from {formatLessonMoment(offer.firstLessonAt)}
        {offer.gradeLabel ? ` · ${offer.gradeLabel}` : ''}
        {offer.learnerName ? ` · for ${offer.learnerName}` : ''}
      </p>
      {offer.declineReason ? <p>“{offer.declineReason}”</p> : null}
      {waiting ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">
            Expires {formatLessonMoment(offer.expiresAt)}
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
