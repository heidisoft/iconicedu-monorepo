'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  describeOwnPayRequest,
  describeTutorRatePreview,
  rateStartMessage,
} from '@iconicedu/shared-types';
import type {
  LessonTallyVM,
  DayAvailability,
  TutorAwayPeriodInput,
  TutorAwayPeriodVM,
  TutorAwayPreviewVM,
  TutorCalendarVM,
  TutorOwnRatePreviewVM,
  TutorPricingWithBoundsVM,
  TutorRateBoundsVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Input,
  Label,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@iconicedu/ui-web';
import { BookOpen, School } from 'lucide-react';
import { RateRow, RateSection } from '@iconicedu/web/components/rates/rate-list';
import { CurrencyEstimateNote } from '@iconicedu/web/components/billing/currency-estimate';
import { AvailabilityScheduler } from '@iconicedu/ui-web/components/shared/availability-scheduler';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { tutorInvitesApi } from '@iconicedu/web/lib/api/tutor-invites';
import { InvitePanel, type TutorInvitePanelApi } from './invite-panel';
import { ExtraLessonsPanel, type ExtraLessonsPanelApi } from './extra-lessons-panel';
import { lessonProposalsApi } from '@iconicedu/web/lib/api/lesson-proposals';
import { classOffersApi } from '@iconicedu/web/lib/api/class-offers';
import { NewClassPanel, type NewClassPanelApi } from './new-class-panel';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import {
  tutorBookingApi,
  type TutorBookingApi,
} from '@iconicedu/web/lib/booking/tutor-booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { CancellationTermsPanel } from './cancellation-terms-panel';
import { LessonTallyCard } from '@iconicedu/web/components/lessons/lesson-tally-card';
import { lessonTallyApi } from '@iconicedu/web/lib/api/lesson-tally';
import {
  AvailabilitySkeleton,
  AwayTimesSkeleton,
  RatesSkeleton,
} from './teaching-skeletons';
import {
  ActionStatus,
  useStaffAction,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';

const DAY_MS = 24 * 60 * 60 * 1000;

function shiftDate(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function formatInZone(iso: string, timezone: string) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: timezone,
  }).format(new Date(iso));
}

const BUSY_KIND_LABELS = {
  lesson: 'Class',
  hold: 'Held for a family',
  away: 'Away',
  closure: 'Academy closed',
} as const;

/** TASK-037: weekly availability with this week's classes, holds and away time shown as busy. */
export function AvailabilityPanel({ api }: { api: TutorBookingApi }) {
  const [calendar, setCalendar] = useState<TutorCalendarVM>();
  const [draft, setDraft] = useState<DayAvailability>();
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(
    async (weekStart?: string) => {
      const result = await run(() => api.calendar(weekStart), {
        fallback: 'Could not load your calendar.',
        keepMessages: true,
      });
      if (result) {
        setCalendar(result);
        setDraft(result.availability);
      }
    },
    [api, run],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!draft) return;
    const result = await run(() => api.saveAvailability(draft), {
      fallback: 'Could not save your availability.',
      done: 'Availability saved.',
    });
    if (result) setDraft(result.availability);
  };

  return (
    <section className="space-y-4" aria-label="Weekly availability">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">Weekly availability</h2>
          <p className="text-sm text-muted-foreground">
            Choose the hours families can book every week. Hours marked busy already have
            a class, a family&apos;s hold, your away time or an academy closure in the
            week shown{calendar ? ` (times in ${calendar.timezone})` : ''}.
          </p>
        </div>
        {calendar ? (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void load(shiftDate(calendar.weekStart, -7))}
            >
              Previous week
            </Button>
            <span className="text-sm font-medium" data-testid="week-start">
              Week of {calendar.weekStart}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void load(shiftDate(calendar.weekStart, 7))}
            >
              Next week
            </Button>
          </div>
        ) : null}
      </div>
      <ActionStatus error={error} notice={notice} />
      {calendar && draft ? (
        <>
          <AvailabilityScheduler
            value={draft}
            onChange={setDraft}
            busyHours={calendar.busyHours}
          />
          <div className="flex justify-end">
            <Button disabled={busy} onClick={() => void save()}>
              Save availability
            </Button>
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Busy this week</h3>
            {calendar.busy.length ? (
              <ul className="space-y-1 text-sm">
                {calendar.busy.map((period) => (
                  <li
                    key={`${period.kind}-${period.startAt}-${period.endAt}`}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <Badge variant="secondary">{BUSY_KIND_LABELS[period.kind]}</Badge>
                    <span>
                      {formatInZone(period.startAt, calendar.timezone)} to{' '}
                      {formatInZone(period.endAt, calendar.timezone)}
                    </span>
                    {period.title ? (
                      <span className="text-muted-foreground">{period.title}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Nothing booked this week.</p>
            )}
          </div>
        </>
      ) : error ? null : (
        <AvailabilitySkeleton />
      )}
    </section>
  );
}

function awayInput(form: HTMLFormElement, allDay: boolean): TutorAwayPeriodInput {
  const data = new FormData(form);
  const value = (name: string) => String(data.get(name) ?? '').trim();
  return {
    allDay,
    startDate: value('startDate'),
    endDate: value('endDate') || value('startDate'),
    ...(allDay ? {} : { startTime: value('startTime'), endTime: value('endTime') }),
    reason: value('reason') || null,
  };
}

/** TASK-038: the tutor's own away periods, previewed before they are saved. */
export function AwayTimesPanel({ api }: { api: TutorBookingApi }) {
  const [periods, setPeriods] = useState<TutorAwayPeriodVM[]>();
  const [timezone, setTimezone] = useState('');
  const [editing, setEditing] = useState<TutorAwayPeriodVM | null>(null);
  const [allDay, setAllDay] = useState(true);
  const [preview, setPreview] = useState<TutorAwayPreviewVM>();
  const [pending, setPending] = useState<TutorAwayPeriodInput>();
  const [formKey, setFormKey] = useState(0);
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => api.listAway(), {
      fallback: 'Could not load your away times.',
      keepMessages: true,
    });
    if (result) {
      setPeriods(result.periods);
      setTimezone(result.timezone);
    }
  }, [api, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const reset = () => {
    setEditing(null);
    setAllDay(true);
    setPreview(undefined);
    setPending(undefined);
    setFormKey((key) => key + 1);
  };

  const onPreview = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = awayInput(event.currentTarget, allDay);
    const result = await run(() => api.previewAway(input), {
      fallback: 'Could not check that time.',
    });
    if (result) {
      setPreview(result);
      setPending(input);
    }
  };

  const onSave = async () => {
    if (!pending) return;
    const saved = await run(
      () => (editing ? api.updateAway(editing.id, pending) : api.createAway(pending)),
      {
        fallback: 'Could not save your away time.',
        done: editing ? 'Away time updated.' : 'Away time added.',
      },
    );
    if (saved) {
      reset();
      await load();
    }
  };

  const onRemove = async (period: TutorAwayPeriodVM) => {
    const removed = await run(() => api.removeAway(period.id), {
      fallback: 'Could not remove that away time.',
      done: 'Away time removed.',
    });
    if (removed) {
      if (editing?.id === period.id) reset();
      await load();
    }
  };

  const startEdit = (period: TutorAwayPeriodVM) => {
    setEditing(period);
    setAllDay(period.allDay);
    setPreview(undefined);
    setPending(undefined);
    setFormKey((key) => key + 1);
  };

  return (
    <section className="space-y-4" aria-label="Away times">
      <div>
        <h2 className="text-lg font-semibold">Away times</h2>
        <p className="text-sm text-muted-foreground">
          Families cannot book you while you are away. Classes already booked stay booked;
          the academy will move or cancel them with the families. Your reason is only seen
          by you and staff{timezone ? `. Times are in ${timezone}` : ''}.
        </p>
      </div>
      <ActionStatus error={error} notice={notice} />
      <form
        key={formKey}
        className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2"
        onSubmit={(event) => void onPreview(event)}
        onChange={() => {
          setPreview(undefined);
          setPending(undefined);
        }}
      >
        <div className="flex items-center gap-2 sm:col-span-2">
          <Switch
            id="away-all-day"
            checked={allDay}
            onCheckedChange={(checked) => {
              setAllDay(checked);
              setPreview(undefined);
            }}
          />
          <Label htmlFor="away-all-day">All day</Label>
        </div>
        <div className="space-y-1">
          <Label htmlFor="away-start-date">{allDay ? 'First day' : 'Start date'}</Label>
          <Input
            id="away-start-date"
            name="startDate"
            type="date"
            required
            min={today()}
            defaultValue={editing?.startDate}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="away-end-date">{allDay ? 'Last day' : 'End date'}</Label>
          <Input
            id="away-end-date"
            name="endDate"
            type="date"
            min={today()}
            defaultValue={editing?.endDate}
          />
        </div>
        {allDay ? null : (
          <>
            <div className="space-y-1">
              <Label htmlFor="away-start-time">Start time</Label>
              <Input
                id="away-start-time"
                name="startTime"
                type="time"
                required
                defaultValue={editing?.startTime ?? undefined}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="away-end-time">End time</Label>
              <Input
                id="away-end-time"
                name="endTime"
                type="time"
                required
                defaultValue={editing?.endTime ?? undefined}
              />
            </div>
          </>
        )}
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="away-reason">Reason (optional, private)</Label>
          <Textarea
            id="away-reason"
            name="reason"
            maxLength={500}
            defaultValue={editing?.reason ?? undefined}
          />
        </div>
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" variant="outline" disabled={busy}>
            Check this time
          </Button>
          {editing ? (
            <Button type="button" variant="ghost" onClick={reset}>
              Cancel edit
            </Button>
          ) : null}
        </div>
      </form>

      {preview ? (
        <div className="space-y-2 rounded-lg border p-4" aria-label="Away time preview">
          <p className="text-sm">
            {formatInZone(preview.startAt, preview.timezone)} to{' '}
            {formatInZone(preview.endAt, preview.timezone)}
          </p>
          {preview.activeHolds.length ? (
            <p className="text-sm text-destructive" role="alert">
              A family is holding{' '}
              {preview.activeHolds.length === 1
                ? 'a time'
                : `${preview.activeHolds.length} times`}{' '}
              with you in this period. Try again after the hold ends, or ask staff to
              release it.
            </p>
          ) : null}
          {preview.affectedLessons.length ? (
            <div className="text-sm">
              <p>
                These booked classes stay booked. Staff will move or cancel them with the
                families:
              </p>
              <ul className="list-disc pl-5">
                {preview.affectedLessons.map((lesson) => (
                  <li key={`${lesson.startAt}-${lesson.title}`}>
                    {lesson.title}, {formatInZone(lesson.startAt, preview.timezone)}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No booked classes in this time.
            </p>
          )}
          <Button disabled={busy || !preview.canSave} onClick={() => void onSave()}>
            {editing ? 'Save changes' : 'Add away time'}
          </Button>
        </div>
      ) : null}

      {periods?.length ? (
        <ul className="divide-y rounded-lg border">
          {periods.map((period) => (
            <li
              key={period.id}
              className="flex flex-wrap items-center justify-between gap-2 p-3"
            >
              <div className="text-sm">
                <p className="font-medium">
                  {period.allDay
                    ? period.startDate === period.endDate
                      ? period.startDate
                      : `${period.startDate} to ${period.endDate}`
                    : `${period.startDate} ${period.startTime} to ${period.endDate} ${period.endTime}`}
                  {period.allDay ? ' (all day)' : ''}
                </p>
                {period.reason ? (
                  <p className="text-muted-foreground">{period.reason}</p>
                ) : null}
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => startEdit(period)}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void onRemove(period)}
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : periods ? (
        <p className="text-sm text-muted-foreground">No upcoming away times.</p>
      ) : error ? null : (
        <AwayTimesSkeleton />
      )}
    </section>
  );
}

interface RateDraft {
  amount: number;
  effectiveFrom: string;
}

/** #369: the tutor's pay and the real start date, before they send a classroom rate. */
function ClassroomRatePreview({
  api,
  classroomId,
  currency,
  draft,
}: {
  api: TutorBookingApi;
  classroomId: string;
  currency: string;
  draft: RateDraft | null;
}) {
  const amount = draft?.amount;
  const effectiveFrom = draft?.effectiveFrom;
  const [result, setResult] = useState<TutorOwnRatePreviewVM | 'failed'>();

  useEffect(() => {
    setResult(undefined);
    if (amount === undefined || !effectiveFrom) return;
    let current = true;
    const timer = setTimeout(() => {
      api.previewClassroomRate(classroomId, { currency, amount, effectiveFrom }).then(
        (preview) => current && setResult(preview),
        () => current && setResult('failed'),
      );
    }, 400);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, classroomId, currency, amount, effectiveFrom]);

  let content: ReactNode = null;
  if (result === 'failed') {
    content = 'Could not preview this rate. You can still send it.';
  } else if (result) {
    const { blocked, text } = describeTutorRatePreview(result, (value) =>
      formatMinor(value, currency),
    );
    content = blocked ? <span className="text-destructive">{text}</span> : text;
  }
  return (
    <p role="status" className="text-sm text-muted-foreground empty:hidden">
      {content}
    </p>
  );
}

/**
 * TASK-029: the tutor's rate for each subject they teach, within the academy's
 * bounds, and their own rate for each classroom, which overrides the subject
 * rate there.
 */
export function RatesPanel({ api }: { api: TutorBookingApi }) {
  const [pricing, setPricing] = useState<TutorPricingWithBoundsVM>();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<RateDraft | null>(null);
  const [formError, setFormError] = useState('');
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => api.rates(today()), {
      fallback: 'Could not load your rates.',
      keepMessages: true,
    });
    if (result) setPricing(result);
  }, [api, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const money = (amount: number) =>
    pricing ? formatMinor(amount, pricing.currency) : '';
  // ADR-026 step 2c: where the pay the tutor asked for at sign-up stands.
  const payRequestText = pricing?.payRequest
    ? describeOwnPayRequest(pricing.payRequest, formatMinor)
    : null;
  const subjectRates = new Map(
    pricing?.subjects.map((subject) => [subject.subjectId, subject]) ?? [],
  );
  const classrooms = pricing?.classrooms ?? null;
  // Each subject has its own policy, and a classroom follows the subject taught there.
  const policy = (bounds: TutorRateBoundsVM | null | undefined) =>
    bounds?.allowTutorSubmission
      ? `The academy allows ${money(bounds.minimumMinor)} to ${money(bounds.maximumMinor)}.${
          bounds.requireStaffApproval
            ? ' Staff approve each change before it applies.'
            : ''
        }`
      : 'Set by the academy; contact staff to change it.';

  /** A rate worth previewing: a real amount inside the range, starting today or later. */
  const validDraft = (
    next: { amount: string; effectiveFrom: string },
    bounds: TutorRateBoundsVM | null | undefined,
  ): RateDraft | null => {
    const amount = pricing ? parseMajorToMinor(next.amount, pricing.currency) : null;
    if (amount === null || !next.effectiveFrom || next.effectiveFrom < today())
      return null;
    if (bounds && (amount < bounds.minimumMinor || amount > bounds.maximumMinor))
      return null;
    return { amount, effectiveFrom: next.effectiveFrom };
  };

  const submit = async (
    event: FormEvent<HTMLFormElement>,
    send: (input: {
      currency: string;
      amount: number;
      effectiveFrom: string;
      reason: string;
    }) => Promise<unknown>,
    reason: string,
    bounds: TutorRateBoundsVM | null | undefined,
  ) => {
    event.preventDefault();
    if (!pricing) return;
    const data = new FormData(event.currentTarget);
    const amount = parseMajorToMinor(String(data.get('amount') ?? ''), pricing.currency);
    const effectiveFrom = String(data.get('effectiveFrom') ?? '');
    if (amount === null) return setFormError('Enter the rate as an amount, like 45.00.');
    if (bounds && (amount < bounds.minimumMinor || amount > bounds.maximumMinor)) {
      return setFormError(
        `Choose a rate from ${money(bounds.minimumMinor)} to ${money(bounds.maximumMinor)}.`,
      );
    }
    setFormError('');
    const saved = await run(
      () => send({ currency: pricing.currency, amount, effectiveFrom, reason }),
      {
        fallback: 'Could not submit your rate.',
        done: bounds?.requireStaffApproval
          ? `Sent for approval. It applies from ${effectiveFrom} once staff approve it.`
          : (result) => `Saved. ${rateStartMessage(effectiveFrom, result)}`,
      },
    );
    if (saved) {
      setEditing(null);
      await load();
    }
  };

  const rowProps = (key: string, bounds: TutorRateBoundsVM | null | undefined) => ({
    money,
    currency: pricing?.currency ?? '',
    policy: policy(bounds),
    canSubmit: !!bounds?.allowTutorSubmission,
    requireStaffApproval: !!bounds?.requireStaffApproval,
    busy,
    editing: editing === key,
    onToggle: () => {
      setDraft(null);
      setEditing(editing === key ? null : key);
    },
  });

  return (
    <section className="space-y-6" aria-label="Your rates">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Your rates</h2>
        <p className="text-sm text-muted-foreground">
          What you are paid per lesson for each subject and classroom you teach.
        </p>
      </div>
      <ActionStatus error={error || formError} notice={notice} />
      {payRequestText ? (
        <p
          className="rounded-lg border bg-muted/40 px-3 py-2 text-sm"
          aria-label="Your pay request"
        >
          {payRequestText}
        </p>
      ) : null}
      <CurrencyEstimateNote currency={pricing?.currency} />
      {pricing || error ? (
        <RateSection
          icon={BookOpen}
          title="Subjects"
          count={pricing?.subjects.length}
          empty={
            pricing && !pricing.subjects.length
              ? {
                  title: 'No subjects yet',
                  description: 'You have no subjects set up for booking yet.',
                }
              : null
          }
        >
          {pricing?.subjects.map((subject) => (
            <RateRow
              key={subject.subjectId}
              id={subject.subjectId}
              title={subject.subject}
              rates={subject}
              fallback={subject.defaultRate}
              fallbackLabel="Academy default"
              currentLabel="Your rate"
              {...rowProps(`subject:${subject.subjectId}`, subject.rateBounds)}
              onSubmit={(event) =>
                void submit(
                  event,
                  (input) => api.submitRate({ ...input, subjectId: subject.subjectId }),
                  'Tutor rate update',
                  subject.rateBounds,
                )
              }
            />
          ))}
        </RateSection>
      ) : (
        <RatesSkeleton />
      )}

      {classrooms ? (
        <RateSection
          icon={School}
          title="Classroom rates"
          aria-label="Classroom rates"
          role="group"
          description="A different rate for one classroom. It replaces your subject rate for that classroom's lessons from the date you choose."
          count={classrooms.length}
          empty={
            classrooms.length
              ? null
              : {
                  title: 'No one-to-one classrooms yet',
                  description:
                    'You are not teaching any one-to-one classrooms yet. They appear here once you do.',
                }
          }
        >
          {classrooms.map((classroom) => {
            const subjectRate = classroom.subjectId
              ? subjectRates.get(classroom.subjectId)
              : undefined;
            const fallback =
              classroom.academyRate ??
              subjectRate?.currentRate ??
              subjectRate?.defaultRate ??
              null;
            return (
              <RateRow
                key={classroom.classroomId}
                id={`classroom-${classroom.classroomId}`}
                title={classroom.classroom}
                detail={[
                  classroom.learnerDisplayName,
                  classroom.subject,
                  classroom.inBilling ? null : 'Not in billing yet',
                ]
                  .filter(Boolean)
                  .join(' · ')}
                rates={classroom}
                fallback={fallback}
                fallbackLabel={
                  classroom.academyRate ? 'Agreed with the academy' : 'Your subject rate'
                }
                currentLabel="Your classroom rate"
                {...rowProps(`classroom:${classroom.classroomId}`, classroom.rateBounds)}
                onDraftChange={(next) => setDraft(validDraft(next, classroom.rateBounds))}
                preview={
                  <ClassroomRatePreview
                    api={api}
                    classroomId={classroom.classroomId}
                    currency={pricing?.currency ?? ''}
                    draft={draft}
                  />
                }
                onSubmit={(event) =>
                  void submit(
                    event,
                    (input) => api.submitClassroomRate(classroom.classroomId, input),
                    'Tutor classroom rate update',
                    classroom.rateBounds,
                  )
                }
              />
            );
          })}
        </RateSection>
      ) : null}
    </section>
  );
}

const TEACHING_TABS = [
  'availability',
  'away',
  'rates',
  'cancellations',
  'lessons',
  'extra',
  'new-class',
  'invite',
];

/** The tutor's booking readiness: availability with busy time, away times and rates. */
export function TeachingScreen({
  orgId,
  api,
  loadTally,
  inviteApi,
  extraApi,
  newClassApi,
  initialTab,
}: {
  orgId: string;
  api?: TutorBookingApi;
  /** Test seam: the lesson counts. */
  loadTally?: (period: { from: string; to: string }) => Promise<LessonTallyVM>;
  /** Test seam: the tutor's invitation link. */
  inviteApi?: TutorInvitePanelApi;
  /** Test seam: extra lessons the tutor proposes. */
  extraApi?: ExtraLessonsPanelApi;
  /** Test seam: new classes the tutor offers families they teach. */
  newClassApi?: NewClassPanelApi;
  /** From `?tab=`, so a rate notice opens Rates. */
  initialTab?: string;
}) {
  const client = useMemo(
    () => api ?? tutorBookingApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [api, orgId],
  );
  const readTally = useMemo(
    () =>
      loadTally ??
      ((period: { from: string; to: string }) =>
        lessonTallyApi.read(
          createApiClient(createSupabaseBrowserClient()),
          orgId,
          period,
        )),
    [loadTally, orgId],
  );
  const invites = useMemo<TutorInvitePanelApi>(() => {
    if (inviteApi) return inviteApi;
    const http = () => createApiClient(createSupabaseBrowserClient());
    return {
      mine: () => tutorInvitesApi.mine(http(), orgId),
      issue: () => tutorInvitesApi.issue(http(), orgId),
      revoke: () => tutorInvitesApi.revoke(http(), orgId),
    };
  }, [inviteApi, orgId]);
  const extra = useMemo<ExtraLessonsPanelApi>(() => {
    if (extraApi) return extraApi;
    const http = () => createApiClient(createSupabaseBrowserClient());
    return {
      list: () => lessonProposalsApi.tutorList(http(), orgId),
      options: (enrollmentId) => lessonProposalsApi.options(http(), orgId, enrollmentId),
      propose: (enrollmentId, input) =>
        lessonProposalsApi.propose(http(), orgId, enrollmentId, input),
      withdraw: (proposalId) => lessonProposalsApi.withdraw(http(), orgId, proposalId),
    };
  }, [extraApi, orgId]);
  const newClass = useMemo<NewClassPanelApi>(() => {
    if (newClassApi) return newClassApi;
    const http = () => createApiClient(createSupabaseBrowserClient());
    return {
      list: () => classOffersApi.tutorList(http(), orgId),
      times: (query) => classOffersApi.times(http(), orgId, query),
      offer: (input) => classOffersApi.offer(http(), orgId, input),
      withdraw: (offerId) => classOffersApi.withdraw(http(), orgId, offerId),
    };
  }, [newClassApi, orgId]);
  return (
    <Tabs
      defaultValue={
        initialTab && TEACHING_TABS.includes(initialTab) ? initialTab : 'availability'
      }
      className="space-y-4"
    >
      <TabsList>
        <TabsTrigger value="availability">Availability</TabsTrigger>
        <TabsTrigger value="away">Away times</TabsTrigger>
        <TabsTrigger value="rates">Rates</TabsTrigger>
        <TabsTrigger value="cancellations">Cancellations</TabsTrigger>
        <TabsTrigger value="lessons">Lessons</TabsTrigger>
        <TabsTrigger value="extra">Extra lessons</TabsTrigger>
        <TabsTrigger value="new-class">New class</TabsTrigger>
        <TabsTrigger value="invite">Invite</TabsTrigger>
      </TabsList>
      <TabsContent value="availability">
        <AvailabilityPanel api={client} />
      </TabsContent>
      <TabsContent value="away">
        <AwayTimesPanel api={client} />
      </TabsContent>
      <TabsContent value="rates">
        <RatesPanel api={client} />
      </TabsContent>
      <TabsContent value="cancellations">
        <CancellationTermsPanel api={client} />
      </TabsContent>
      <TabsContent value="lessons">
        <LessonTallyCard
          title="Your lessons"
          description="Each classroom you teach this month. Select a number to see its lessons."
          load={readTally}
          include={(classroom) => classroom.role === 'tutor'}
          empty="No lessons in this month."
        />
      </TabsContent>
      <TabsContent value="extra">
        <ExtraLessonsPanel api={extra} />
      </TabsContent>
      <TabsContent value="new-class">
        <NewClassPanel api={newClass} />
      </TabsContent>
      <TabsContent value="invite">
        <InvitePanel api={invites} />
      </TabsContent>
    </Tabs>
  );
}
