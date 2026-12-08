'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type {
  DayAvailability,
  TutorAwayPeriodInput,
  TutorAwayPeriodVM,
  TutorAwayPreviewVM,
  TutorCalendarVM,
  TutorPricingWithBoundsVM,
  TutorSubjectRateVM,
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
import { AvailabilityScheduler } from '@iconicedu/ui-web/components/shared/availability-scheduler';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import {
  tutorBookingApi,
  type TutorBookingApi,
} from '@iconicedu/web/lib/booking/tutor-booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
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
      ) : null}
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
      ) : null}
    </section>
  );
}

function rateStatus(subject: TutorSubjectRateVM) {
  if (subject.pendingRate) return 'pending' as const;
  if (subject.upcomingRate) return 'upcoming' as const;
  return null;
}

/** TASK-029: the tutor's rate for each subject they teach, within the academy's bounds. */
export function RatesPanel({ api }: { api: TutorBookingApi }) {
  const [pricing, setPricing] = useState<TutorPricingWithBoundsVM>();
  const [editing, setEditing] = useState<string | null>(null);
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

  const bounds = pricing?.bounds ?? null;
  const canSubmit = !!bounds?.allowTutorSubmission;
  const money = (amount: number) =>
    pricing ? formatMinor(amount, pricing.currency) : '';

  const onSubmit = async (
    event: FormEvent<HTMLFormElement>,
    subject: TutorSubjectRateVM,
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
      () =>
        api.submitRate({
          subjectId: subject.subjectId,
          currency: pricing.currency,
          amount,
          effectiveFrom,
          reason: 'Tutor rate update',
        }),
      {
        fallback: 'Could not submit your rate.',
        done: bounds?.requireStaffApproval
          ? `Sent for approval. It applies from ${effectiveFrom} once staff approve it.`
          : `Saved. It applies to lessons from ${effectiveFrom}.`,
      },
    );
    if (saved) {
      setEditing(null);
      await load();
    }
  };

  return (
    <section className="space-y-4" aria-label="Your rates">
      <div>
        <h2 className="text-lg font-semibold">Your rates</h2>
        <p className="text-sm text-muted-foreground">
          What you are paid per lesson for each subject you teach.
          {bounds
            ? ` The academy allows ${money(bounds.minimumMinor)} to ${money(bounds.maximumMinor)}.`
            : ''}
          {bounds && !bounds.allowTutorSubmission
            ? ' Rates are set by the academy; contact staff to change yours.'
            : ''}
        </p>
      </div>
      <ActionStatus error={error || formError} notice={notice} />
      {pricing && !pricing.subjects.length ? (
        <p className="text-sm text-muted-foreground">
          You have no subjects set up for booking yet.
        </p>
      ) : null}
      <ul className="space-y-3">
        {pricing?.subjects.map((subject) => {
          const current = subject.currentRate ?? subject.defaultRate;
          const status = rateStatus(subject);
          return (
            <li key={subject.subjectId} className="space-y-2 rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{subject.subject}</p>
                  <p className="text-sm text-muted-foreground">
                    {current
                      ? `${money(current.amountMinor)} per lesson${subject.currentRate ? '' : ' (academy default)'}`
                      : 'No rate set yet'}
                  </p>
                  {subject.upcomingRate ? (
                    <p className="text-sm">
                      {money(subject.upcomingRate.amountMinor)} from{' '}
                      {subject.upcomingRate.effectiveFrom}
                    </p>
                  ) : null}
                  {subject.pendingRate ? (
                    <p className="text-sm">
                      {money(subject.pendingRate.amountMinor)} from{' '}
                      {subject.pendingRate.effectiveFrom}, waiting for staff approval
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  {status === 'pending' ? (
                    <Badge variant="outline">Awaiting approval</Badge>
                  ) : null}
                  {status === 'upcoming' ? (
                    <Badge variant="secondary">Change scheduled</Badge>
                  ) : null}
                  {canSubmit ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setEditing(
                          editing === subject.subjectId ? null : subject.subjectId,
                        )
                      }
                    >
                      Change rate
                    </Button>
                  ) : null}
                </div>
              </div>
              {editing === subject.subjectId && pricing ? (
                <form
                  className="flex flex-wrap items-end gap-3"
                  onSubmit={(event) => void onSubmit(event, subject)}
                >
                  <div className="space-y-1">
                    <Label htmlFor={`rate-${subject.subjectId}`}>
                      New rate ({pricing.currency})
                    </Label>
                    <Input
                      id={`rate-${subject.subjectId}`}
                      name="amount"
                      inputMode="decimal"
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`rate-from-${subject.subjectId}`}>
                      Takes effect on
                    </Label>
                    <Input
                      id={`rate-from-${subject.subjectId}`}
                      name="effectiveFrom"
                      type="date"
                      required
                      min={shiftDate(today(), 1)}
                      defaultValue={shiftDate(today(), 7)}
                    />
                  </div>
                  <Button type="submit" disabled={busy}>
                    {bounds?.requireStaffApproval ? 'Send for approval' : 'Save rate'}
                  </Button>
                </form>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The tutor's booking readiness: availability with busy time, away times and rates. */
export function TeachingScreen({ orgId, api }: { orgId: string; api?: TutorBookingApi }) {
  const client = useMemo(
    () => api ?? tutorBookingApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [api, orgId],
  );
  return (
    <Tabs defaultValue="availability" className="space-y-4">
      <TabsList>
        <TabsTrigger value="availability">Availability</TabsTrigger>
        <TabsTrigger value="away">Away times</TabsTrigger>
        <TabsTrigger value="rates">Rates</TabsTrigger>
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
    </Tabs>
  );
}
