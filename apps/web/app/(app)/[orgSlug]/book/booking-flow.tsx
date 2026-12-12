'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type {
  BookingHoldVM,
  BookingOptionsVM,
  FirstCreditPurchaseOption,
  BookableTutorVM,
  TutorCodeLookupVM,
  WeeklySlotSearchVM,
  WeeklySlotVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Label,
  Loader2,
  RadioGroup,
  RadioGroupItem,
  toast,
} from '@iconicedu/ui-web';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  CurrencyEstimateNote,
  MoneyEstimate,
} from '@iconicedu/web/components/billing/currency-estimate';
import {
  FIRST_PURCHASE_LABELS,
  addWeeks,
  bookingApi,
  lessonDateLabel,
  weekStartOf,
  weeklyLabel,
} from '@iconicedu/web/lib/booking/booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { LearnerGradePicker } from './learner-grade-picker';

type BookingApi = ReturnType<typeof bookingApi>;

type BookingFlowProps = {
  orgId: string;
  orgSlug: string;
  api?: BookingApi;
  navigate?: (url: string) => void;
  /** The family's display timezone; the browser's by default. */
  timezone?: string;
  /** How often to re-read a paid hold while payment is confirmed. */
  pollMs?: number;
};

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function newOperationKey() {
  return `web-hold:${crypto.randomUUID()}`;
}

function formatBillDate(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * Family self-booking on web (TASK-003, TASK-020, TASK-021): choose a learner
 * and subject, find a weekly time (or use a tutor code), hold it, then either
 * add credit and book through Stripe or confirm a pay-after booking with
 * nothing to pay today. Prices and dates always come from the API's quote.
 */
export function BookingFlow({
  orgId,
  orgSlug,
  api: injectedApi,
  navigate = (url) => window.location.assign(url),
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  pollMs = 3000,
}: BookingFlowProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnedHold = searchParams.get('hold');
  const checkoutReturn = searchParams.get('checkout');
  const fromSignup = searchParams.get('from') === 'signup';
  // Explore Classes sends a guardian here with the subject they chose.
  const requestedSubjectId = searchParams.get('subject');
  const api = React.useMemo(
    () =>
      injectedApi ?? bookingApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [injectedApi, orgId],
  );
  const homePath = `/${orgSlug}`;
  const bookPath = `${homePath}/book${fromSignup ? '?from=signup' : ''}`;
  const signupExit = fromSignup ? (
    <Button asChild variant="link" className="self-start px-0">
      <Link href={homePath}>Skip for now</Link>
    </Button>
  ) : null;

  const [options, setOptions] = React.useState<BookingOptionsVM | null>(null);
  const [unavailable, setUnavailable] = React.useState(false);
  const [optionsError, setOptionsError] = React.useState(false);
  const [optionsRetry, setOptionsRetry] = React.useState(0);
  const [learnerId, setLearnerId] = React.useState('');
  const [subjectId, setSubjectId] = React.useState('');
  const [weekStart, setWeekStart] = React.useState(() => weekStartOf(new Date()));
  const [codeOpen, setCodeOpen] = React.useState(false);
  const [code, setCode] = React.useState('');
  const [tutor, setTutor] = React.useState<TutorCodeLookupVM | null>(null);
  const [tutorChoices, setTutorChoices] = React.useState<BookableTutorVM[]>([]);
  const [chosenTutorId, setChosenTutorId] = React.useState('');
  const [search, setSearch] = React.useState<WeeklySlotSearchVM | null>(null);
  const [slots, setSlots] = React.useState<WeeklySlotVM[]>([]);
  const [hold, setHold] = React.useState<BookingHoldVM | null>(null);
  const [heldSlot, setHeldSlot] = React.useState<WeeklySlotVM | null>(null);
  const [previousSlot, setPreviousSlot] = React.useState<WeeklySlotVM | null>(null);
  const [acceptedTerms, setAcceptedTerms] = React.useState(false);
  const [trial, setTrial] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    void api
      .options()
      .then((value) => {
        if (!active) return;
        setOptions(value);
        if (value.learners.length === 1)
          setLearnerId(value.learners[0]!.learnerProfileId);
        if (
          requestedSubjectId &&
          value.subjects.some((row) => row.subjectId === requestedSubjectId)
        )
          setSubjectId((current) => current || requestedSubjectId);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (
          error instanceof ApiHttpError &&
          (error.status === 404 || error.status === 403)
        ) {
          setUnavailable(true);
        } else {
          setOptionsError(true);
        }
      });
    return () => {
      active = false;
    };
    // The subject is read once, when the options first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, optionsRetry]);

  // Back from Stripe, or reopening a booking whose payment is being confirmed.
  React.useEffect(() => {
    if (!returnedHold) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const next = await api.getHold(returnedHold);
        if (cancelled) return;
        setHold(next);
        setPreviousSlot(null);
        if (
          (checkoutReturn === 'success' && next.status === 'held') ||
          (next.status === 'confirmed' && next.classroom?.status === 'setting_up')
        )
          timer = setTimeout(() => void read(), pollMs);
      } catch (error) {
        if (!cancelled) toast.error(errorMessage(error, 'Could not load the booking.'));
      }
    };
    void read();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [api, returnedHold, checkoutReturn, pollMs]);

  const pendingClassroomHoldId =
    !returnedHold &&
    hold?.status === 'confirmed' &&
    hold.classroom?.status === 'setting_up'
      ? hold.holdId
      : null;
  React.useEffect(() => {
    if (!pendingClassroomHoldId) return;
    let active = true;
    const timer = setInterval(() => {
      void api
        .getHold(pendingClassroomHoldId)
        .then((next) => {
          if (active && next.classroom?.status === 'ready') setHold(next);
        })
        .catch(() => undefined);
    }, pollMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api, pendingClassroomHoldId, pollMs]);

  // REQ: the family lands in their new classroom as soon as it is ready.
  const readyChannelId =
    hold?.status === 'confirmed' && hold.classroom?.status === 'ready'
      ? (hold.classroom.channelId ?? null)
      : null;
  const openedClassroom = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!readyChannelId || openedClassroom.current === readyChannelId) return;
    openedClassroom.current = readyChannelId;
    router.push(`${homePath}/s/${encodeURIComponent(readyChannelId)}`);
  }, [readyChannelId, homePath, router]);

  // Browse by teacher: list who teaches the chosen subject at the learner's grade.
  const tutorScope =
    learnerId &&
    subjectId &&
    options?.learners.some(
      (row) => row.learnerProfileId === learnerId && !row.gradeRequired,
    )
      ? `${learnerId}:${subjectId}`
      : null;
  React.useEffect(() => {
    setChosenTutorId('');
    setTutorChoices([]);
    if (!tutorScope) return;
    let active = true;
    void api
      .listTutors({ learnerProfileId: learnerId, subjectId })
      .then((result) => {
        if (active) setTutorChoices(result.status === 'ready' ? result.tutors : []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
    // learnerId and subjectId are folded into tutorScope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, tutorScope]);

  const run = async (
    action: string,
    work: () => Promise<unknown>,
    onConflict?: () => Promise<void>,
  ) => {
    setBusy(action);
    try {
      await work();
    } catch (error) {
      toast.error(errorMessage(error, 'That did not work. Try again.'));
      // 409: the held time, its price or the tutor's notice changed (TASK-018).
      if (onConflict && error instanceof ApiHttpError && error.status === 409)
        await onConflict().catch(() => undefined);
    } finally {
      setBusy(null);
    }
  };

  const find = (
    opts: {
      learnerProfileId?: string;
      subjectId?: string;
      week?: string;
      after?: string;
      tutorCode?: string;
      tutorProfileId?: string;
    } = {},
  ) =>
    run('search', async () => {
      const tutorCode = opts.tutorCode ?? (tutor ? code.trim() : undefined);
      const tutorProfileId = opts.tutorProfileId ?? chosenTutorId;
      const result = await api.searchSlots({
        learnerProfileId: opts.learnerProfileId ?? learnerId,
        subjectId: opts.subjectId ?? subjectId,
        weekStart: opts.week ?? weekStart,
        displayTimezone: timezone,
        tutorCode,
        tutorProfileId: tutorCode ? undefined : tutorProfileId || undefined,
        afterTutorProfileId: opts.after,
      });
      setSearch(result);
      if (opts.week) setWeekStart(opts.week);
      setSlots((current) =>
        result.status !== 'ready'
          ? []
          : opts.after
            ? [...current, ...result.slots]
            : result.slots,
      );
    });

  const applyCode = () =>
    run('code', async () => {
      const found = await api.lookupTutorCode({
        learnerProfileId: learnerId,
        code: code.trim(),
      });
      setTutor(found);
      await find({ tutorCode: code.trim() });
    });

  const holdSlot = (slot: WeeklySlotVM, firstPurchase?: FirstCreditPurchaseOption) =>
    run(
      `hold:${slot.tutor.profileId}:${slot.lessons[0]?.startAt}`,
      async () => {
        if (hold?.status === 'held')
          await api.releaseHold(hold.holdId).catch(() => undefined);
        const next = await api.createHold({
          operationKey: newOperationKey(),
          learnerProfileId: learnerId,
          subjectId,
          tutorProfileId: slot.tutor.profileId,
          firstLessonAt: slot.lessons[0]!.startAt,
          quoteVersion: slot.quoteVersion,
          firstPurchase,
          kind: trial ? 'trial' : undefined,
        });
        setHold(next);
        setHeldSlot(slot);
        setPreviousSlot(null);
        setAcceptedTerms(false);
      },
      async () => {
        setPreviousSlot(slot);
        await leaveHold();
      },
    ).catch(() => undefined);

  /** Drops the hold and shows fresh times; the learner, subject and tutor stay chosen. */
  async function leaveHold() {
    const replacement = hold?.replacementBooking ?? hold?.approvedRebooking;
    if (hold?.status === 'held')
      await api.releaseHold(hold.holdId).catch(() => undefined);
    setHold(null);
    setHeldSlot(null);
    setSearch(null);
    setSlots([]);
    if (returnedHold) router.replace(bookPath);
    if (replacement) {
      setLearnerId(replacement.learnerProfileId);
      setSubjectId(replacement.subjectId);
    }
    if (replacement || (learnerId && subjectId)) await find(replacement);
  }

  const backToTimes = () => {
    setPreviousSlot(null);
    return run('release', leaveHold);
  };
  const recoverHeldTime = async () => {
    setPreviousSlot(heldSlot);
    await leaveHold();
  };
  const replacement =
    previousSlot &&
    slots.find(
      (slot) =>
        slot.tutor.profileId === previousSlot.tutor.profileId &&
        slot.weekday === previousSlot.weekday &&
        slot.tutorLocalTime === previousSlot.tutorLocalTime,
    );

  if (unavailable)
    return (
      <Card>
        <CardContent className="flex flex-col py-6 text-sm text-muted-foreground">
          <p>
            Booking is not available. You can request a class from Explore Classes in the
            sidebar.
          </p>
          {signupExit}
        </CardContent>
      </Card>
    );

  if (hold) {
    return (
      <HoldStep
        hold={hold}
        slot={heldSlot}
        trial={trial}
        timezone={timezone}
        busy={busy}
        paymentReturned={checkoutReturn}
        homePath={homePath}
        fromSignup={fromSignup}
        acceptedTerms={acceptedTerms}
        onAcceptTerms={setAcceptedTerms}
        onChangePurchase={(option) => heldSlot && holdSlot(heldSlot, option)}
        onBack={backToTimes}
        onConfirmPayAfter={() =>
          run(
            'confirm',
            async () => {
              setHold(await api.acceptPayAfter(hold.holdId, hold.payAfterTerms!.version));
            },
            recoverHeldTime,
          )
        }
        onPay={() =>
          run(
            'checkout',
            async () => {
              const chosen = hold.firstPurchaseOptions.find(
                (option) => option.option === hold.selectedFirstPurchase,
              );
              // Credit already covers it: no payment page, the booking confirms now.
              if (chosen && chosen.chargeTodayMinor === 0) {
                setHold(await api.confirmWithCredit(hold.holdId));
                return;
              }
              const { url } = await api.startCheckout(hold.holdId, {
                quoteVersion: hold.quoteVersion,
                returnPath: bookPath,
              });
              navigate(url);
            },
            recoverHeldTime,
          )
        }
      />
    );
  }

  if (optionsError)
    return (
      <Card>
        <CardContent className="flex flex-col gap-2 py-6 text-sm">
          <p role="alert">Could not load booking options.</p>
          <Button
            className="self-start"
            variant="outline"
            onClick={() => {
              setOptionsError(false);
              setOptionsRetry((attempt) => attempt + 1);
            }}
          >
            Try again
          </Button>
          {signupExit}
        </CardContent>
      </Card>
    );

  if (!options)
    return (
      <Card>
        <CardContent className="flex flex-col gap-2 py-6 text-sm text-muted-foreground">
          <p role="status" className="flex items-center gap-2">
            <Loader2 className="size-4 animate-spin" />
            Loading...
          </p>
          {signupExit}
        </CardContent>
      </Card>
    );

  if (!options.learners.length)
    return (
      <Card>
        <CardContent className="flex flex-col py-6 text-sm text-muted-foreground">
          <p>
            Add a learner to your family before booking. Only a guardian who manages
            billing can book.
          </p>
          {signupExit}
        </CardContent>
      </Card>
    );

  const learner = options.learners.find((row) => row.learnerProfileId === learnerId);
  const subject = options.subjects.find((row) => row.subjectId === subjectId);
  const trialPrice =
    subject?.trialPriceMinor == null
      ? null
      : subject.trialPriceMinor === 0
        ? 'free'
        : formatMinor(subject.trialPriceMinor, options.currency ?? 'USD');
  const ready = Boolean(learner && !learner.gradeRequired && subjectId);

  return (
    <div className="flex flex-col gap-6">
      {signupExit}
      <Card>
        <CardHeader>
          <CardTitle>What would you like to book?</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {options.subjects.length ? (
            <div className="flex flex-col gap-2">
              <Label>Subject</Label>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Subject">
                {options.subjects.map((subject) => (
                  <Button
                    key={subject.subjectId}
                    size="sm"
                    variant={subject.subjectId === subjectId ? 'default' : 'outline'}
                    aria-pressed={subject.subjectId === subjectId}
                    onClick={() => {
                      setSubjectId(subject.subjectId);
                      setPreviousSlot(null);
                      setTrial(false);
                      setSearch(null);
                      setSlots([]);
                    }}
                  >
                    {subject.name}
                  </Button>
                ))}
              </div>
              <p className="text-sm text-muted-foreground">
                Need a different subject? Request it from Explore Classes in the sidebar.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No subjects have tutors to book yet. Use Explore Classes in the sidebar to
              request one, and our team will find a tutor.
            </p>
          )}
          <div className="flex flex-col gap-2">
            <Label id="booking-learner-label">Who is the class for?</Label>
            <RadioGroup
              value={learnerId}
              onValueChange={(value) => {
                setLearnerId(value);
                setPreviousSlot(null);
                setSearch(null);
                setSlots([]);
              }}
              aria-labelledby="booking-learner-label"
            >
              {options.learners.map((row) => (
                <div key={row.learnerProfileId} className="flex items-center gap-2">
                  <RadioGroupItem
                    value={row.learnerProfileId}
                    id={`learner-${row.learnerProfileId}`}
                  />
                  <Label htmlFor={`learner-${row.learnerProfileId}`}>
                    {row.displayName ?? 'Learner'}
                  </Label>
                </div>
              ))}
            </RadioGroup>
          </div>
          {learner?.gradeRequired ? (
            <LearnerGradePicker
              key={learner.learnerProfileId}
              learnerName={learner.displayName ?? 'this learner'}
              busy={busy === 'grade'}
              onSave={(gradeLevel) =>
                void run('grade', async () => {
                  setOptions(
                    await api.setLearnerGrade(learner.learnerProfileId, gradeLevel),
                  );
                  toast.success('Grade saved.');
                })
              }
            />
          ) : null}
          {trialPrice ? (
            <div className="flex items-center gap-2">
              <Checkbox
                id="trial-lesson"
                checked={trial}
                onCheckedChange={(checked) => {
                  setTrial(checked === true);
                  setPreviousSlot(null);
                }}
              />
              <Label htmlFor="trial-lesson" className="font-normal">
                Book a single trial lesson first ({trialPrice})
              </Label>
            </div>
          ) : null}
          {tutorChoices.length > 1 && !tutor ? (
            <div className="flex flex-col gap-2">
              <Label>Teacher</Label>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Teacher">
                {[
                  { tutorProfileId: '', displayName: 'Any teacher' },
                  ...tutorChoices,
                ].map((choice) => (
                  <Button
                    key={choice.tutorProfileId || 'any'}
                    size="sm"
                    variant={
                      choice.tutorProfileId === chosenTutorId ? 'default' : 'outline'
                    }
                    aria-pressed={choice.tutorProfileId === chosenTutorId}
                    onClick={() => {
                      setChosenTutorId(choice.tutorProfileId);
                      setPreviousSlot(null);
                      setSearch(null);
                      setSlots([]);
                    }}
                  >
                    {choice.displayName}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!ready || busy !== null} onClick={() => void find()}>
              {busy === 'search' ? <Loader2 className="size-4 animate-spin" /> : null}
              Find a weekly time
            </Button>
            <Button
              variant="link"
              disabled={!ready}
              aria-expanded={codeOpen}
              onClick={() => setCodeOpen((open) => !open)}
            >
              Have a tutor code?
            </Button>
          </div>
          {codeOpen ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="tutor-code">Tutor code</Label>
                <Input
                  id="tutor-code"
                  value={code}
                  maxLength={20}
                  onChange={(event) => {
                    setCode(event.target.value);
                    setTutor(null);
                  }}
                />
              </div>
              <Button
                variant="outline"
                disabled={!ready || code.trim().length < 4 || busy !== null}
                onClick={() => void applyCode()}
              >
                Use code
              </Button>
              {tutor ? <Badge variant="secondary">{tutor.displayName}</Badge> : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {previousSlot && search?.status === 'ready' && !replacement && (
        <Card role="status">
          <CardHeader>
            <CardTitle>That time is no longer available</CardTitle>
            <CardDescription>
              {slots.length
                ? 'Choose another time below to review a fresh quote.'
                : 'Try a different week or clear the tutor filter to check more times.'}
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {!trial && previousSlot && replacement && (
        <Card role="status">
          <CardHeader>
            <CardTitle>Compare the updated time and prices</CardTitle>
            <CardDescription>
              Select a time below to review a fresh quote before booking.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {(
              [
                ['Previous quote', previousSlot],
                ['Updated availability', replacement],
              ] as const
            ).map(([label, slot]) => (
              <div key={label}>
                <h3 className="font-medium">{label}</h3>
                <ul>
                  {slot.lessons.map((lesson) => (
                    <li key={lesson.startAt}>
                      {lessonDateLabel(lesson.startAt, timezone)} ·{' '}
                      {formatMinor(lesson.priceMinor, slot.currency)}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {search ? (
        <SlotResults
          search={search}
          slots={slots}
          timezone={timezone}
          busy={busy}
          tutorCodeUsed={Boolean(tutor || chosenTutorId)}
          onHold={(slot) => void holdSlot(slot)}
          onWeek={(offset) => {
            setPreviousSlot(null);
            void find({ week: addWeeks(weekStart, offset) });
          }}
          onMore={(after) => void find({ after })}
          onClearTutor={() => {
            setTutor(null);
            setCode('');
            setChosenTutorId('');
            setPreviousSlot(null);
            void find({ tutorCode: '', tutorProfileId: '' });
          }}
        />
      ) : null}
    </div>
  );
}

function SlotResults({
  search,
  slots,
  timezone,
  busy,
  tutorCodeUsed,
  onHold,
  onWeek,
  onMore,
  onClearTutor,
}: {
  search: WeeklySlotSearchVM;
  slots: WeeklySlotVM[];
  timezone: string;
  busy: string | null;
  tutorCodeUsed: boolean;
  onHold: (slot: WeeklySlotVM) => void;
  onWeek: (offset: number) => void;
  onMore: (afterTutorProfileId: string) => void;
  onClearTutor: () => void;
}) {
  if (search.status === 'grade_required')
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">
          Add the learner’s grade in their profile to see times.
        </CardContent>
      </Card>
    );
  if (search.status === 'not_offered')
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">
          This subject is not open for booking yet. Request it from Explore Classes in the
          sidebar and we will find a tutor.
        </CardContent>
      </Card>
    );
  const last = slots[slots.length - 1];
  const slotsByDayAndTime = new Map<string, WeeklySlotVM[]>();
  for (const slot of slots) {
    const key = `${slot.displayWeekday}:${slot.displayLocalTime}`;
    slotsByDayAndTime.set(key, [...(slotsByDayAndTime.get(key) ?? []), slot]);
  }
  const displayedTimes = Array.from(
    new Set(slots.map((slot) => slot.displayLocalTime)),
  ).sort((left, right) => left.localeCompare(right));
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <div>
          <CardTitle>Weekly times</CardTitle>
          <CardDescription>Times shown in {search.displayTimezone}.</CardDescription>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => onWeek(-1)}
          >
            Earlier
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => onWeek(1)}
          >
            Later
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!slots.length ? (
          <div className="flex flex-col gap-2 text-sm text-muted-foreground">
            <p>
              {tutorCodeUsed
                ? 'This tutor has no open times this week.'
                : 'No open times this week. Try a later week, or request a class from Explore Classes in the sidebar.'}
            </p>
            {tutorCodeUsed ? (
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                onClick={onClearTutor}
              >
                See other tutors
              </Button>
            ) : null}
          </div>
        ) : null}
        {slots.length ? (
          <div className="overflow-x-auto rounded-lg border" aria-label="Weekly times">
            <div
              role="grid"
              aria-label={`Available weekly times in ${search.displayTimezone}`}
              className="min-w-[58rem]"
            >
              <div
                role="row"
                className="grid grid-cols-[5.5rem_repeat(7,minmax(7.5rem,1fr))] border-b bg-muted/40"
              >
                <div
                  role="columnheader"
                  className="flex items-center px-3 py-3 text-xs font-medium text-muted-foreground"
                >
                  Time
                </div>
                {BOOKING_WEEKDAYS.map((day, index) => (
                  <div
                    key={day.key}
                    role="columnheader"
                    className="border-l px-2 py-2.5 text-center"
                  >
                    <span className="block text-sm font-semibold">{day.short}</span>
                    <span className="block text-xs font-normal text-muted-foreground">
                      {weekDateLabel(search.weekStart, index)}
                    </span>
                  </div>
                ))}
              </div>
              {displayedTimes.map((time) => (
                <div
                  key={time}
                  role="row"
                  className="grid grid-cols-[5.5rem_repeat(7,minmax(7.5rem,1fr))] border-b last:border-b-0"
                >
                  <div
                    role="rowheader"
                    className="px-3 py-3 text-sm font-medium text-muted-foreground"
                  >
                    {displayTimeLabel(time)}
                  </div>
                  {BOOKING_WEEKDAYS.map((day) => {
                    const cellSlots = slotsByDayAndTime.get(`${day.key}:${time}`) ?? [];
                    return (
                      <div
                        key={day.key}
                        role="gridcell"
                        className="min-h-24 border-l p-1.5"
                      >
                        {cellSlots.length ? (
                          <div className="flex flex-col gap-1.5">
                            {cellSlots.map((slot) => (
                              <WeeklySlotButton
                                key={`${slot.tutor.profileId}:${slot.lessons[0]?.startAt}`}
                                slot={slot}
                                timezone={timezone}
                                disabled={busy !== null}
                                onChoose={onHold}
                              />
                            ))}
                          </div>
                        ) : (
                          <span
                            className="flex min-h-20 items-center justify-center text-muted-foreground/40"
                            aria-hidden="true"
                          >
                            —
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        ) : null}
        {search.nextTutorCursor && last ? (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            disabled={busy !== null}
            onClick={() => onMore(last.tutor.profileId)}
          >
            More tutors
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

const BOOKING_WEEKDAYS = [
  { key: 'MO', short: 'Mon' },
  { key: 'TU', short: 'Tue' },
  { key: 'WE', short: 'Wed' },
  { key: 'TH', short: 'Thu' },
  { key: 'FR', short: 'Fri' },
  { key: 'SA', short: 'Sat' },
  { key: 'SU', short: 'Sun' },
] as const;

function weekDateLabel(weekStart: string, dayOffset: number) {
  const date = new Date(`${weekStart}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + dayOffset);
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function displayTimeLabel(localTime: string) {
  const [hours, minutes] = localTime.split(':').map(Number) as [number, number];
  return new Date(Date.UTC(2000, 0, 1, hours, minutes)).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  });
}

function WeeklySlotButton({
  slot,
  timezone,
  disabled,
  onChoose,
}: {
  slot: WeeklySlotVM;
  timezone: string;
  disabled: boolean;
  onChoose: (slot: WeeklySlotVM) => void;
}) {
  const first = slot.lessons[0];
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label="Choose this time"
      title={`${weeklyLabel(slot.displayWeekday, slot.displayLocalTime)} with ${slot.tutor.displayName}`}
      onClick={() => onChoose(slot)}
      className="group flex w-full flex-col rounded-md border border-primary/25 bg-primary-subtle px-2 py-2 text-left text-primary shadow-sm outline-none transition-colors hover:border-primary/50 hover:bg-primary-subtle/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
    >
      <span className="sr-only">
        <span>{weeklyLabel(slot.displayWeekday, slot.displayLocalTime)}</span> with{' '}
        {slot.tutor.displayName}.
      </span>
      <span className="font-semibold">{displayTimeLabel(slot.displayLocalTime)}</span>
      <span className="truncate text-xs font-medium">{slot.tutor.displayName}</span>
      <span className="text-[11px] text-primary/80">
        {slot.durationMinutes} min ·{' '}
        {formatMinor(slot.firstLessonPriceMinor, slot.currency)}
        <MoneyEstimate
          amountMinor={slot.firstLessonPriceMinor}
          currency={slot.currency}
        />
      </span>
      {first ? (
        <span className="sr-only">
          First lesson {lessonDateLabel(first.startAt, timezone)}.{' '}
          {slot.displayTimeVaries
            ? 'The time shifts by an hour for some lessons when clocks change.'
            : ''}
          {slot.skippedForClosure.length
            ? ` Closed on ${slot.skippedForClosure
                .map((lesson) => lessonDateLabel(lesson.startAt, timezone))
                .join(', ')}.`
            : ''}
        </span>
      ) : null}
    </button>
  );
}

function HoldStep({
  hold,
  slot,
  trial,
  timezone,
  busy,
  paymentReturned,
  homePath,
  fromSignup,
  acceptedTerms,
  onAcceptTerms,
  onChangePurchase,
  onBack,
  onConfirmPayAfter,
  onPay,
}: {
  hold: BookingHoldVM;
  slot: WeeklySlotVM | null;
  trial: boolean;
  timezone: string;
  busy: string | null;
  paymentReturned: string | null;
  homePath: string;
  fromSignup: boolean;
  acceptedTerms: boolean;
  onAcceptTerms: (accepted: boolean) => void;
  onChangePurchase: (option: FirstCreditPurchaseOption) => void;
  onBack: () => void;
  onConfirmPayAfter: () => void;
  onPay: () => void;
}) {
  const money = (minor: number) => formatMinor(minor, hold.currency);

  if (hold.status === 'confirmed')
    return (
      <Card>
        <CardHeader>
          <CardTitle>Booking confirmed</CardTitle>
          <CardDescription>
            {hold.classroom?.status === 'ready'
              ? 'The classroom is ready.'
              : 'We are setting up the classroom. You will get a notification when it is ready.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <LessonList hold={hold} timezone={timezone} />
          <div className="mt-4 flex flex-wrap gap-2">
            {hold.classroom?.channelId && (
              <Button asChild>
                <Link
                  href={`${homePath}/s/${encodeURIComponent(hold.classroom.channelId)}`}
                >
                  Open classroom
                </Link>
              </Button>
            )}
            {fromSignup && (
              <Button asChild variant="outline">
                <Link href={homePath}>Continue to home</Link>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    );

  if (paymentReturned === 'success' && hold.status === 'held')
    return (
      <Card>
        <CardContent className="flex items-center gap-2 py-6 text-sm">
          <Loader2 className="size-4 animate-spin" />
          Confirming payment... You can close this page; your booking will be confirmed
          when the payment is.
        </CardContent>
      </Card>
    );

  if (hold.status !== 'held')
    return (
      <Card>
        <CardContent className="flex flex-col gap-3 py-6 text-sm">
          <p>
            {hold.replacementBooking
              ? 'Your payment was added as family credit. Choose another time or request a refund from Billing.'
              : hold.approvedRebooking
                ? 'Pay-after booking was approved. Choose another time to review and confirm.'
                : 'This time is no longer held. Check Billing if you already paid.'}
          </p>
          <Button variant="outline" className="self-start" onClick={onBack}>
            Choose a time again
          </Button>
        </CardContent>
      </Card>
    );

  const selected = hold.firstPurchaseOptions.find(
    (option) => option.option === hold.selectedFirstPurchase,
  );
  const heldUntil = new Date(hold.expiresAt).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: timezone,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {trial && hold.lessons[0]
            ? `Trial lesson on ${lessonDateLabel(hold.lessons[0].startAt, timezone)}`
            : slot
              ? weeklyLabel(slot.displayWeekday, slot.displayLocalTime)
              : 'Your weekly time'}
        </CardTitle>
        <CardDescription>
          {slot ? `with ${slot.tutor.displayName} · ` : ''}Held for you until {heldUntil}.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <LessonList hold={hold} timezone={timezone} />
        <CurrencyEstimateNote currency={hold.currency} />

        {hold.paymentOption === 'lesson_credit' ? (
          <>
            <RadioGroup
              value={hold.selectedFirstPurchase ?? ''}
              onValueChange={(value) =>
                onChangePurchase(value as FirstCreditPurchaseOption)
              }
              aria-label="Starting credit"
            >
              {hold.firstPurchaseOptions.map((option) => (
                <div key={option.option} className="flex items-start gap-2">
                  <RadioGroupItem
                    value={option.option}
                    id={`purchase-${option.option}`}
                    disabled={busy !== null || !slot}
                  />
                  <Label
                    htmlFor={`purchase-${option.option}`}
                    className="flex flex-col gap-0.5"
                  >
                    <span>
                      {FIRST_PURCHASE_LABELS[option.option]} · {option.lessonCount} lesson
                      {option.lessonCount === 1 ? '' : 's'} ·{' '}
                      {money(option.chargeTodayMinor)}{' '}
                      <MoneyEstimate
                        amountMinor={option.chargeTodayMinor}
                        currency={hold.currency}
                      />
                    </span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {option.nextLessonOutsidePurchase
                        ? `Next payment before ${lessonDateLabel(option.nextLessonOutsidePurchase.startAt, timezone)}`
                        : 'Covers every quoted lesson'}
                      {option.availableCreditAppliedMinor > 0
                        ? ` · uses ${money(option.availableCreditAppliedMinor)} of your credit`
                        : ''}
                    </span>
                  </Label>
                </div>
              ))}
            </RadioGroup>
            {selected ? (
              <div className="flex flex-col gap-1">
                <Button disabled={busy !== null} onClick={onPay} className="self-start">
                  {busy === 'checkout' ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : null}
                  {selected.chargeTodayMinor === 0
                    ? 'Book using your credit'
                    : `Add ${money(selected.chargeTodayMinor)} credit and book`}
                </Button>
                <span className="text-xs text-muted-foreground">
                  {selected.chargeTodayMinor === 0
                    ? `Nothing to pay today: ${money(selected.availableCreditAppliedMinor)} of your credit covers these lessons.`
                    : `Charged today: ${money(selected.chargeTodayMinor)}`}
                </span>
              </div>
            ) : null}
            {paymentReturned === 'cancelled' ? (
              <p className="text-xs text-muted-foreground">
                Payment was not completed. Your time is still held.
              </p>
            ) : null}
          </>
        ) : hold.payAfterTerms ? (
          <>
            <div className="rounded-md border p-3">
              <p className="font-medium">Nothing to pay today</p>
              {hold.payAfterTerms.estimate.firstBillEstimateMinor === 0 ? (
                <p className="text-muted-foreground">This trial lesson is free.</p>
              ) : (
                <p className="text-muted-foreground">
                  Estimated first bill:{' '}
                  {money(hold.payAfterTerms.estimate.firstBillEstimateMinor)}{' '}
                  <MoneyEstimate
                    amountMinor={hold.payAfterTerms.estimate.firstBillEstimateMinor}
                    currency={hold.currency}
                  />{' '}
                  for {hold.payAfterTerms.estimate.firstBillMonth}, sent{' '}
                  {formatBillDate(hold.payAfterTerms.estimate.firstBillIssueDate)} and due{' '}
                  {formatBillDate(hold.payAfterTerms.estimate.firstBillDueDate)}.
                </p>
              )}
            </div>
            <ul className="list-disc pl-5 text-xs text-muted-foreground">
              <li>
                Cancel at least {hold.payAfterTerms.cancellationCutoffHours} hours before
                a lesson
                {hold.payAfterTerms.lateCancellationBillable
                  ? '; later cancellations are billed.'
                  : '.'}
              </li>
              {hold.payAfterTerms.noShowBillable ? (
                <li>Missed lessons are billed.</li>
              ) : null}
              <li>
                Bills are due {hold.payAfterTerms.dueWindowDays} days after they are sent.
              </li>
            </ul>
            <div className="flex items-start gap-2">
              <Checkbox
                id="pay-after-terms"
                checked={acceptedTerms}
                onCheckedChange={(checked) => onAcceptTerms(checked === true)}
              />
              <Label htmlFor="pay-after-terms" className="font-normal">
                {trial
                  ? 'I agree to these terms for the trial lesson.'
                  : 'I agree to pay monthly for the lessons above on these terms.'}
              </Label>
            </div>
            <Button
              className="self-start"
              disabled={!acceptedTerms || busy !== null}
              onClick={onConfirmPayAfter}
            >
              {busy === 'confirm' ? <Loader2 className="size-4 animate-spin" /> : null}
              Confirm booking · nothing to pay today
            </Button>
          </>
        ) : null}

        <Button variant="link" className="self-start px-0" onClick={onBack}>
          Choose a different time
        </Button>
      </CardContent>
    </Card>
  );
}

function LessonList({ hold, timezone }: { hold: BookingHoldVM; timezone: string }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="font-medium">Upcoming lessons</p>
      <ul className="flex flex-wrap gap-2 text-xs text-muted-foreground">
        {hold.lessons.slice(0, 8).map((lesson) => (
          <li key={lesson.startAt} className="rounded border px-2 py-1">
            {lessonDateLabel(lesson.startAt, timezone)}
          </li>
        ))}
      </ul>
    </div>
  );
}
