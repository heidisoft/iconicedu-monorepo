'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { describeGrades, describeOwnPayRequest } from '@iconicedu/shared-types';
import type {
  PriceTableClassVM,
  PriceTableVM,
  SavePriceTablePayload,
  DayAvailability,
  TutorAwayPeriodInput,
  TutorAwayPeriodVM,
  TutorAwayPreviewVM,
  TutorCalendarVM,
  TutorPayRequestVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input, Label, Switch, Textarea } from '@iconicedu/ui-web';
import {
  CalendarCheck,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Plane,
  School,
  Trash2,
} from 'lucide-react';
import { PriceTable } from '@iconicedu/web/components/rates/price-table';
import { RateNotice, RateSection } from '@iconicedu/web/components/rates/rate-list';
import { AvailabilityScheduler } from '@iconicedu/ui-web/components/shared/availability-scheduler';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { tutorInvitesApi } from '@iconicedu/web/lib/api/tutor-invites';
import { InvitePanel, type TutorInvitePanelApi } from './invite-panel';
import { ExtraLessonsPanel, type ExtraLessonsPanelApi } from './extra-lessons-panel';
import { lessonProposalsApi } from '@iconicedu/web/lib/api/lesson-proposals';
import { classOffersApi } from '@iconicedu/web/lib/api/class-offers';
import { NewClassPanel, type NewClassPanelApi } from './new-class-panel';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  tutorBookingApi,
  type TutorBookingApi,
} from '@iconicedu/web/lib/booking/tutor-booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { CancellationTermsPanel } from './cancellation-terms-panel';
import {
  AvailabilitySkeleton,
  AwayTimesSkeleton,
  RatesSkeleton,
} from './teaching-skeletons';
import { useStaffAction } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';
import { AdminSaveBar } from '@iconicedu/web/components/admin/admin-form';
import { teachingSection } from './teaching-sections';
import {
  TeachingCard,
  TeachingColumns,
  TeachingEmpty,
  TeachingStatus,
} from './teaching-ui';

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

/** A start and end, naming the day once when both are on it. */
function formatRangeInZone(startAt: string, endAt: string, timezone: string) {
  const end = new Date(endAt);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
  const sameDay = day.format(new Date(startAt)) === day.format(end);
  const until = sameDay
    ? new Intl.DateTimeFormat(undefined, {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: timezone,
      }).format(end)
    : formatInZone(endAt, timezone);
  return `${formatInZone(startAt, timezone)} to ${until}`;
}

/** A calendar date in words, such as "Mon, Jan 4, 2027". */
function formatDay(date: string) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** When an away period runs, on one line. */
export function describeAway(period: TutorAwayPeriodVM) {
  const { allDay, startDate, endDate, startTime, endTime } = period;
  const sameDay = startDate === endDate;
  if (allDay) {
    return sameDay
      ? `${formatDay(startDate)} (all day)`
      : `${formatDay(startDate)} to ${formatDay(endDate)} (all day)`;
  }
  return `${formatDay(startDate)}, ${startTime} to ${
    sameDay ? '' : `${formatDay(endDate)}, `
  }${endTime}`;
}

const BUSY_KIND_TONES = {
  lesson: 'bg-primary-subtle text-primary',
  hold: 'bg-warning/10 text-warning',
  away: 'bg-accent-periwinkle text-accent-periwinkle-foreground',
  closure: 'bg-muted text-muted-foreground',
} as const;

const BUSY_KIND_LABELS = {
  lesson: 'Class',
  hold: 'Held for a family',
  away: 'Away',
  closure: 'Academy closed',
} as const;

/** TASK-037: weekly availability with this week's classes, holds and away time shown as busy. */
export function AvailabilityPanel({ api }: { api: TutorBookingApi }) {
  const [calendar, setCalendar] = useState<TutorCalendarVM>();
  const [saved, setSaved] = useState<DayAvailability>();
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
        setSaved(result.availability);
        // Looking at another week keeps hours changed but not saved yet.
        setDraft((current) => current ?? result.availability);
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
    if (result) {
      setSaved(result.availability);
      setDraft(result.availability);
    }
  };

  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(saved);

  if (!calendar || !draft) {
    return (
      <section aria-label="Weekly availability">
        {error ? <TeachingStatus error={error} notice="" /> : <AvailabilitySkeleton />}
      </section>
    );
  }
  return (
    <section aria-label="Weekly availability">
      <TeachingColumns
        main={
          <TeachingCard
            icon={CalendarClock}
            title="Hours families can book"
            description={`The same every week. Times are in ${calendar.timezone}.`}
            className="space-y-5"
          >
            <AvailabilityScheduler
              value={draft}
              onChange={setDraft}
              busyHours={calendar.busyHours}
            />
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <AdminSaveBar
                dirty={dirty}
                pending={busy}
                error={error}
                notice={dirty ? '' : notice}
                onDiscard={() => setDraft(saved)}
                saveLabel="Save availability"
              />
            </form>
          </TeachingCard>
        }
        side={
          <TeachingCard
            icon={CalendarCheck}
            title="Busy this week"
            description={
              <span data-testid="week-start">
                {`${formatDay(calendar.weekStart)} to ${formatDay(shiftDate(calendar.weekStart, 6))}`}
              </span>
            }
            className="space-y-4"
          >
            <div className="flex justify-between gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void load(shiftDate(calendar.weekStart, -7))}
              >
                <ChevronLeft aria-hidden />
                Previous week
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void load(shiftDate(calendar.weekStart, 7))}
              >
                Next week
                <ChevronRight aria-hidden />
              </Button>
            </div>
            {calendar.busy.length ? (
              <ul className="divide-y divide-border/60 text-sm">
                {calendar.busy.map((period, index) => (
                  <li
                    // Two classes can share a time, so the time alone is not unique.
                    key={`${period.kind}-${period.startAt}-${index}`}
                    className="space-y-1 py-3"
                  >
                    <Badge variant="secondary" className={BUSY_KIND_TONES[period.kind]}>
                      {BUSY_KIND_LABELS[period.kind]}
                    </Badge>
                    {period.title ? <p className="font-medium">{period.title}</p> : null}
                    <p className="text-muted-foreground">
                      {formatRangeInZone(period.startAt, period.endAt, calendar.timezone)}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <TeachingEmpty icon={CalendarCheck}>
                Nothing booked this week.
              </TeachingEmpty>
            )}
            <p className="text-xs text-muted-foreground">
              Hours marked busy have a class, a family’s hold, your away time or an
              academy closure in this week.
            </p>
          </TeachingCard>
        }
      />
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
    <section className="space-y-6" aria-label="Away times">
      <TeachingStatus error={error} notice={notice} />
      <TeachingColumns
        main={
          <TeachingCard
            icon={Plane}
            title={editing ? 'Change away time' : 'Add away time'}
            description={`Only you and staff see your reason.${timezone ? ` Times are in ${timezone}.` : ''}`}
          >
            <form
              key={formKey}
              className="grid gap-4 sm:grid-cols-2"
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
              <div className="space-y-2">
                <Label htmlFor="away-start-date">
                  {allDay ? 'First day' : 'Start date'}
                </Label>
                <Input
                  id="away-start-date"
                  name="startDate"
                  type="date"
                  required
                  min={today()}
                  defaultValue={editing?.startDate}
                />
              </div>
              <div className="space-y-2">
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
                  <div className="space-y-2">
                    <Label htmlFor="away-start-time">Start time</Label>
                    <Input
                      id="away-start-time"
                      name="startTime"
                      type="time"
                      required
                      defaultValue={editing?.startTime ?? undefined}
                    />
                  </div>
                  <div className="space-y-2">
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
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="away-reason">Reason (optional, private)</Label>
                <Textarea
                  id="away-reason"
                  name="reason"
                  maxLength={500}
                  defaultValue={editing?.reason ?? undefined}
                />
              </div>
              <div className="flex gap-2 sm:col-span-2">
                <Button
                  type="submit"
                  variant={preview ? 'outline' : 'default'}
                  disabled={busy}
                >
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
              <div
                className="mt-5 space-y-3 rounded-xl bg-muted/50 p-4"
                aria-label="Away time preview"
              >
                <p className="text-sm font-medium">
                  {formatRangeInZone(preview.startAt, preview.endAt, preview.timezone)}
                </p>
                {preview.activeHolds.length ? (
                  <p className="text-sm text-destructive" role="alert">
                    A family is holding{' '}
                    {preview.activeHolds.length === 1
                      ? 'a time'
                      : `${preview.activeHolds.length} times`}{' '}
                    with you in this period. Try again after the hold ends, or ask staff
                    to release it.
                  </p>
                ) : null}
                {preview.affectedLessons.length ? (
                  <div className="text-sm">
                    <p>
                      These booked classes stay booked. Staff will move or cancel them
                      with the families:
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
          </TeachingCard>
        }
        side={
          periods ? (
            <TeachingCard icon={CalendarClock} title="Upcoming" className="px-5 py-1">
              {periods.length ? (
                <ul className="divide-y divide-border/60">
                  {periods.map((period) => (
                    <li key={period.id} className="space-y-2 py-4 text-sm">
                      <p className="font-medium">{describeAway(period)}</p>
                      {period.reason ? (
                        <p className="text-muted-foreground">{period.reason}</p>
                      ) : null}
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => startEdit(period)}
                        >
                          <Pencil aria-hidden />
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void onRemove(period)}
                        >
                          <Trash2 aria-hidden />
                          Remove
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="py-4 text-sm text-muted-foreground">
                  No upcoming away times.
                </p>
              )}
            </TeachingCard>
          ) : error ? null : (
            <AwayTimesSkeleton />
          )
        }
      />
    </section>
  );
}

const RATES = teachingSection('rates');

/**
 * ADR-043 §2: what the tutor is paid by subject and grade, what each class pays them, and
 * a form to ask the academy for new rates.
 */
export function RatesPanel({
  api,
  heading = false,
}: {
  api: TutorBookingApi;
  /** Titles the panel where no page heading does, as in the settings dialog. */
  heading?: boolean;
}) {
  const [rates, setRates] = useState<{
    table: PriceTableVM;
    classes: PriceTableClassVM[];
    request: TutorPayRequestVM | null;
    canAsk: boolean;
  }>();
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(
      () =>
        Promise.all([
          api.priceTable(today()),
          api.priceTableClasses(today()),
          api.payRequest(),
          api.payOptions(),
        ]),
      { fallback: 'Could not load your rates.', keepMessages: true },
    );
    if (!result) return;
    const [table, classes, request, { canAsk }] = result;
    setRates({ table, classes, request, canAsk });
  }, [api, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const ask = async (input: SavePriceTablePayload) => {
    const sent = await run(
      () =>
        api.askForPay({
          currency: input.payCurrency,
          lines: input.rows.map((row) => ({
            subjectId: row.subjectId,
            gradeIds: row.gradeIds,
            hourlyRateMinor: row.tutorPayMinor!,
          })),
          ...(input.reason ? { note: input.reason } : {}),
        }),
      {
        fallback: 'Could not send your rates.',
        done: (request) =>
          request.status === 'approved'
            ? 'Your new rates are set. Classes you already teach keep theirs.'
            : 'Sent to the academy. Your current rates apply until they approve it.',
      },
    );
    if (!sent) return false;
    await load();
    return true;
  };

  const requestText = rates?.request
    ? describeOwnPayRequest(rates.request, formatMinor)
    : null;
  const money = (amount: number) => formatMinor(amount, rates!.table.payCurrency);
  const subjects = new Map(
    rates?.table.subjects.map(({ subjectId, subject }) => [subjectId, subject]),
  );

  return (
    <section className="space-y-6" aria-label="Your rates">
      {heading ? (
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">{RATES.title}</h2>
          <p className="text-sm text-muted-foreground">{RATES.description}</p>
        </div>
      ) : null}
      <TeachingStatus error={error} notice={notice} />
      {requestText ? (
        <p
          className="rounded-lg border bg-muted/40 px-3 py-2 text-sm"
          aria-label="Your pay request"
        >
          {requestText}
        </p>
      ) : null}
      {rates ? (
        <>
          {rates.table.subjects.length ? (
            <PriceTable
              table={rates.table}
              asking
              canEdit={rates.canAsk}
              busy={busy}
              onCurrency={() => undefined}
              onSave={ask}
            />
          ) : (
            <TeachingEmpty icon={School}>
              You have no subjects set up for booking yet.
            </TeachingEmpty>
          )}
          {rates.canAsk ? null : (
            <RateNotice>
              The academy sets tutors’ rates. Contact them if you’d like yours changed.
            </RateNotice>
          )}
          <RateSection
            icon={School}
            title="Your classes"
            aria-label="Your classes"
            role="group"
            description="What each class pays you. The academy sets it for the class, so it can differ from your rate."
            count={rates.classes.length}
            empty={
              rates.classes.length
                ? null
                : {
                    title: 'No classes yet',
                    description: 'Classes appear here once you teach them.',
                  }
            }
          >
            {rates.classes.map((room) => (
              <li
                key={room.classroomId}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5"
              >
                <div className="min-w-0">
                  <p className="font-medium">{room.classroom ?? 'Class'}</p>
                  <p className="text-sm text-muted-foreground">
                    {[
                      subjects.get(room.subjectId),
                      ...new Set(
                        room.gradeIds.flatMap((grade) =>
                          grade ? [describeGrades([grade])] : [],
                        ),
                      ),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <p className="text-sm font-medium tabular-nums">
                  {room.tutorHourlyMinor === null
                    ? 'No rate set yet'
                    : `${money(room.tutorHourlyMinor)} an hour`}
                </p>
              </li>
            ))}
          </RateSection>
        </>
      ) : error ? null : (
        <RatesSkeleton />
      )}
    </section>
  );
}

/** The Teaching page `?tab=` names; `TeachingFrame` draws the menu and heading round it. */
export function TeachingScreen({
  orgId,
  api,
  inviteApi,
  extraApi,
  newClassApi,
  tab,
}: {
  orgId: string;
  api?: TutorBookingApi;
  /** Test seam: the tutor's invitation link. */
  inviteApi?: TutorInvitePanelApi;
  /** Test seam: extra lessons the tutor proposes. */
  extraApi?: ExtraLessonsPanelApi;
  /** Test seam: new classes the tutor offers families they teach. */
  newClassApi?: NewClassPanelApi;
  /** From `?tab=`, so a rate notice opens Rates. */
  tab?: string;
}) {
  const client = useMemo(
    () => api ?? tutorBookingApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [api, orgId],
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
  switch (teachingSection(tab).id) {
    case 'availability':
      return <AvailabilityPanel api={client} />;
    case 'away':
      return <AwayTimesPanel api={client} />;
    case 'rates':
      return <RatesPanel api={client} />;
    case 'cancellations':
      return <CancellationTermsPanel api={client} />;
    case 'extra':
      return <ExtraLessonsPanel api={extra} />;
    case 'new-class':
      return <NewClassPanel api={newClass} />;
    case 'invite':
      return <InvitePanel api={invites} />;
  }
}
