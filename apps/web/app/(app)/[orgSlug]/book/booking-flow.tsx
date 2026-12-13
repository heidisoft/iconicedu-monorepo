'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, Check, Clock3, Moon, Sun, Sunset, UserPlus } from 'lucide-react';
import type {
  BookingHoldVM,
  BookingOptionsVM,
  FirstCreditPurchaseOption,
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
import { cn } from '@iconicedu/ui-web/lib/utils';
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
  const [search, setSearch] = React.useState<WeeklySlotSearchVM | null>(null);
  const [slots, setSlots] = React.useState<WeeklySlotVM[]>([]);
  const [availabilityUpdatedAt, setAvailabilityUpdatedAt] = React.useState<Date | null>(
    null,
  );
  const [nextAvailability, setNextAvailability] = React.useState<{
    weekStart: string;
    startAt: string;
  } | null>(null);
  const [nextAvailabilityLoading, setNextAvailabilityLoading] = React.useState(false);
  const nextAvailabilityRequest = React.useRef(0);
  const automaticSearchKey = React.useRef<string | null>(null);
  const availabilitySectionRef = React.useRef<HTMLDivElement | null>(null);
  const lastNavigatedAvailability = React.useRef<string | null>(null);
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

  React.useEffect(() => {
    const handleChildProfileFinished = (event: Event) => {
      const learnerProfileId = (
        event as CustomEvent<{ learnerProfileId?: string | null }>
      ).detail?.learnerProfileId;
      if (!learnerProfileId) return;
      void api
        .options()
        .then((value) => {
          setOptions(value);
          if (value.learners.some((row) => row.learnerProfileId === learnerProfileId)) {
            setLearnerId(learnerProfileId);
            setPreviousSlot(null);
            setSearch(null);
            setSlots([]);
          }
        })
        .catch(() =>
          toast.error('Student added, but booking options could not refresh.'),
        );
    };
    window.addEventListener(
      'iconicedu:add-child-profile-finished',
      handleChildProfileFinished,
    );
    return () =>
      window.removeEventListener(
        'iconicedu:add-child-profile-finished',
        handleChildProfileFinished,
      );
  }, [api]);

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
    } = {},
  ) =>
    run('search', async () => {
      const tutorCode = opts.tutorCode ?? (tutor ? code.trim() : undefined);
      const result = await api.searchSlots({
        learnerProfileId: opts.learnerProfileId ?? learnerId,
        subjectId: opts.subjectId ?? subjectId,
        weekStart: opts.week ?? weekStart,
        displayTimezone: timezone,
        tutorCode,
        tutorProfileId: undefined,
        afterTutorProfileId: opts.after,
      });
      setSearch(result);
      setAvailabilityUpdatedAt(new Date());
      const requestId = ++nextAvailabilityRequest.current;
      setNextAvailability(null);
      setNextAvailabilityLoading(false);
      if (opts.week) setWeekStart(opts.week);
      setSlots((current) =>
        result.status !== 'ready'
          ? []
          : opts.after
            ? [...current, ...result.slots]
            : result.slots,
      );
      if (result.status === 'ready' && !result.slots.length && !opts.after) {
        setNextAvailabilityLoading(true);
        void (async () => {
          try {
            for (let offset = 1; offset <= 16; offset += 1) {
              const candidateWeek = addWeeks(opts.week ?? weekStart, offset);
              let afterTutorProfileId: string | undefined;
              for (let page = 0; page < 20; page += 1) {
                const future = await api.searchSlots({
                  learnerProfileId: opts.learnerProfileId ?? learnerId,
                  subjectId: opts.subjectId ?? subjectId,
                  weekStart: candidateWeek,
                  displayTimezone: timezone,
                  tutorCode,
                  tutorProfileId: undefined,
                  afterTutorProfileId,
                });
                if (requestId !== nextAvailabilityRequest.current) return;
                if (future.status !== 'ready') return;
                if (future.slots.length) {
                  const first = [...future.slots].sort((left, right) =>
                    left.lessons[0]!.startAt.localeCompare(right.lessons[0]!.startAt),
                  )[0]!;
                  setNextAvailability({
                    weekStart: candidateWeek,
                    startAt: first.lessons[0]!.startAt,
                  });
                  return;
                }
                if (!future.nextTutorCursor) break;
                afterTutorProfileId = future.nextTutorCursor;
              }
            }
          } finally {
            if (requestId === nextAvailabilityRequest.current)
              setNextAvailabilityLoading(false);
          }
        })();
      }
    });

  React.useEffect(() => {
    const learner = options?.learners.find((row) => row.learnerProfileId === learnerId);
    if (!learnerId || !subjectId || !learner || learner.gradeRequired) return;
    const key = `${learnerId}:${subjectId}:${tutor?.tutorProfileId ?? 'any'}`;
    if (automaticSearchKey.current === key) return;
    automaticSearchKey.current = key;
    void find();
    // The current inputs are represented by key; this effect intentionally owns search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [learnerId, options, subjectId, tutor?.tutorProfileId]);

  React.useEffect(() => {
    if (search?.status !== 'ready' || !slots.length) return;
    const firstStart = slots[0]?.lessons[0]?.startAt;
    const key = `${search.weekStart}:${firstStart ?? ''}`;
    if (lastNavigatedAvailability.current === key) return;
    lastNavigatedAvailability.current = key;
    requestAnimationFrame(() => {
      availabilitySectionRef.current?.scrollIntoView?.({
        behavior: 'smooth',
        block: 'start',
      });
      availabilitySectionRef.current?.focus({ preventScroll: true });
    });
  }, [search, slots]);

  const applyCode = () =>
    run('code', async () => {
      const found = await api.lookupTutorCode({
        learnerProfileId: learnerId,
        code: code.trim(),
      });
      automaticSearchKey.current = `${learnerId}:${subjectId}:${found.tutorProfileId}`;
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
          recurrenceWeekday: slot.recurrenceWeekday,
          recurrenceLocalTime: slot.recurrenceLocalTime,
          recurrenceTimezone: slot.recurrenceTimezone,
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
  const chooseSubject = (value: string) => {
    setSubjectId(value);
    setPreviousSlot(null);
    setTrial(false);
    setSearch(null);
    setSlots([]);
  };

  return (
    <div className="flex flex-col gap-6">
      <Card className="overflow-hidden">
        <CardHeader className="border-b bg-muted/20 px-4 py-3">
          <CardTitle className="text-sm">Set up your lesson</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 p-4 lg:grid-cols-2">
          {options.subjects.length ? (
            <div className="flex flex-col gap-3">
              <Label id="booking-subject-label">What would you like to learn?</Label>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Subject">
                {options.subjects.map((item) => {
                  const selected = item.subjectId === subjectId;
                  return (
                    <Button
                      key={item.subjectId}
                      type="button"
                      variant={selected ? 'default' : 'outline'}
                      aria-pressed={selected}
                      className="rounded-full px-5"
                      onClick={() => chooseSubject(item.subjectId)}
                    >
                      {item.name}
                      {selected ? <Check className="size-4" /> : null}
                    </Button>
                  );
                })}
              </div>
              <Button
                type="button"
                variant="link"
                className="h-auto self-start p-0"
                onClick={() =>
                  window.dispatchEvent(new CustomEvent('iconicedu:open-class-request'))
                }
              >
                Explore all classes
                <ArrowRight className="size-4" />
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No subjects have tutors to book yet. Use Explore Classes in the sidebar to
              request one, and our team will find a tutor.
            </p>
          )}
          <div className="flex flex-col gap-3">
            <Label id="booking-learner-label">Who is this lesson for?</Label>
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
                <Label
                  key={row.learnerProfileId}
                  htmlFor={`learner-${row.learnerProfileId}`}
                  className={cn(
                    'flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border p-2 transition-colors',
                    learnerId === row.learnerProfileId && 'border-primary bg-primary/5',
                  )}
                >
                  <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-sm font-semibold text-primary">
                    {(row.displayName ?? 'L').slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {row.displayName ?? 'Learner'}
                  </span>
                  <RadioGroupItem
                    value={row.learnerProfileId}
                    id={`learner-${row.learnerProfileId}`}
                  />
                </Label>
              ))}
              <Button
                type="button"
                variant="ghost"
                className="h-auto min-h-10 justify-start gap-2 rounded-xl px-2"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent('iconicedu:open-user-settings', {
                      detail: { tab: 'family', action: 'add-child' },
                    }),
                  )
                }
              >
                <span className="flex size-8 items-center justify-center rounded-lg bg-muted">
                  <UserPlus className="size-5" />
                </span>
                <span className="text-left">
                  <span className="block font-medium">Add a student</span>
                  <span className="block text-xs font-normal text-muted-foreground">
                    Create another child profile
                  </span>
                </span>
              </Button>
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
          <div className="flex flex-wrap items-center gap-2 border-t pt-4 lg:col-span-2">
            <Button
              variant="link"
              disabled={!ready}
              aria-expanded={codeOpen}
              onClick={() => setCodeOpen((open) => !open)}
            >
              Book with a specific tutor
              <ArrowRight className="size-4" />
            </Button>
          </div>
          {codeOpen ? (
            <div className="flex flex-wrap items-end gap-2 lg:col-span-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="tutor-code">Tutor invitation code</Label>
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
                Find tutor
              </Button>
              {tutor ? <Badge variant="secondary">{tutor.displayName}</Badge> : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {busy === 'search' && !search ? (
        <p
          role="status"
          className="flex items-center gap-2 px-1 text-sm text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" />
          Checking live availability…
        </p>
      ) : null}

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
        <div
          id="available-weekly-times"
          ref={availabilitySectionRef}
          tabIndex={-1}
          className="scroll-mt-4 outline-none"
        >
          <SlotResults
            search={search}
            slots={slots}
            timezone={timezone}
            busy={busy}
            tutorCodeUsed={Boolean(tutor)}
            selectedTutorName={tutor?.displayName ?? null}
            availabilityUpdatedAt={availabilityUpdatedAt}
            nextAvailability={nextAvailability}
            nextAvailabilityLoading={nextAvailabilityLoading}
            onHold={(slot) => void holdSlot(slot)}
            onWeek={(offset) => {
              setPreviousSlot(null);
              void find({ week: addWeeks(weekStart, offset) });
            }}
            onNextAvailability={(nextWeek) => {
              setPreviousSlot(null);
              void find({ week: nextWeek });
            }}
            onMore={(after) => void find({ after })}
            onClearTutor={() => {
              automaticSearchKey.current = `${learnerId}:${subjectId}:any`;
              setTutor(null);
              setCode('');
              setPreviousSlot(null);
              void find({ tutorCode: '' });
            }}
          />
        </div>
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
  selectedTutorName,
  availabilityUpdatedAt,
  nextAvailability,
  nextAvailabilityLoading,
  onHold,
  onWeek,
  onNextAvailability,
  onMore,
  onClearTutor,
}: {
  search: WeeklySlotSearchVM;
  slots: WeeklySlotVM[];
  timezone: string;
  busy: string | null;
  tutorCodeUsed: boolean;
  selectedTutorName: string | null;
  availabilityUpdatedAt: Date | null;
  nextAvailability: { weekStart: string; startAt: string } | null;
  nextAvailabilityLoading: boolean;
  onHold: (slot: WeeklySlotVM) => void;
  onWeek: (offset: number) => void;
  onNextAvailability: (weekStart: string) => void;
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
    slotsByDayAndTime.set(
      key,
      [...(slotsByDayAndTime.get(key) ?? []), slot].sort(
        (left, right) => left.firstLessonPriceMinor - right.firstLessonPriceMinor,
      ),
    );
  }
  const displayedTimes = Array.from(
    new Set(slots.map((slot) => slot.displayLocalTime)),
  ).sort((left, right) => left.localeCompare(right));
  const timeGroups = BOOKING_TIME_GROUPS.map((group) => {
    const times = displayedTimes.filter((time) => group.includes(time));
    const availableCellCount = times.reduce(
      (count, time) =>
        count +
        BOOKING_WEEKDAYS.filter((day) => slotsByDayAndTime.has(`${day.key}:${time}`))
          .length,
      0,
    );
    return { ...group, times, availableCellCount };
  }).filter((group) => group.times.length > 0);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <div>
          <CardTitle>
            {selectedTutorName
              ? `Times with ${selectedTutorName}`
              : 'Available weekly times'}
          </CardTitle>
          <CardDescription>
            Times shown in your timezone ({search.displayTimezone}). Times are confirmed
            when you finish booking.
          </CardDescription>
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
        {slots.length ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <span className="size-2 rounded-full bg-success" aria-hidden="true" />
              Live availability
            </span>
            <span>
              {availabilityUpdatedAt
                ? `Updated ${availabilityUpdatedAt.toLocaleTimeString('en-US', {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}`
                : 'Updated now'}
            </span>
          </div>
        ) : null}
        {!slots.length ? (
          <div className="flex flex-col gap-2 text-sm text-muted-foreground">
            <p>
              {tutorCodeUsed
                ? 'This tutor has no open times this week.'
                : 'No open times this week.'}
            </p>
            {nextAvailabilityLoading ? (
              <p role="status" className="flex items-center gap-2 text-xs">
                <Loader2 className="size-3.5 animate-spin" />
                Finding the next opening…
              </p>
            ) : null}
            {nextAvailability ? (
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => onNextAvailability(nextAvailability.weekStart)}
              >
                Next opening: {lessonDateLabel(nextAvailability.startAt, timezone)}
                <ArrowRight className="size-4" />
              </Button>
            ) : null}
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
              className="min-w-[52.5rem]"
            >
              <div role="row" className="grid grid-cols-7 border-b bg-muted/40">
                {BOOKING_WEEKDAYS.map((day, index) => (
                  <div
                    key={day.key}
                    role="columnheader"
                    className={cn('px-2 py-2.5 text-center', index > 0 && 'border-l')}
                  >
                    <span className="block text-sm font-semibold">{day.short}</span>
                    <span className="block text-xs font-normal text-muted-foreground">
                      {weekDateLabel(search.weekStart, index)}
                    </span>
                  </div>
                ))}
              </div>
              {timeGroups.map((group) => (
                <React.Fragment key={group.label}>
                  <div role="row" className="border-b bg-muted/20">
                    <div
                      role="rowheader"
                      aria-colspan={7}
                      className="flex items-center gap-2 px-3 py-2.5 text-sm font-semibold text-foreground"
                    >
                      <group.Icon
                        className="size-4 text-muted-foreground"
                        aria-hidden="true"
                      />
                      {group.label}
                      <span className="text-xs font-normal text-muted-foreground">
                        ({group.availableCellCount}{' '}
                        {group.availableCellCount === 1 ? 'time' : 'times'})
                      </span>
                    </div>
                  </div>
                  {group.times.map((time) => (
                    <div
                      key={time}
                      role="row"
                      className="grid grid-cols-7 border-b last:border-b-0"
                    >
                      {BOOKING_WEEKDAYS.map((day, index) => {
                        const cellSlots =
                          slotsByDayAndTime.get(`${day.key}:${time}`) ?? [];
                        return (
                          <div
                            key={day.key}
                            role="gridcell"
                            className={cn('min-h-14 p-1.5', index > 0 && 'border-l')}
                          >
                            {cellSlots.length ? (
                              <div className="flex flex-col gap-1.5">
                                <WeeklySlotButton
                                  slot={cellSlots[0]!}
                                  openingCount={cellSlots.length}
                                  pricesVary={cellSlots.some(
                                    (slot) =>
                                      slot.firstLessonPriceMinor !==
                                      cellSlots[0]!.firstLessonPriceMinor,
                                  )}
                                  selectedTutorName={selectedTutorName}
                                  timezone={timezone}
                                  disabled={busy !== null}
                                  onChoose={onHold}
                                />
                              </div>
                            ) : (
                              <span
                                className="flex min-h-10 items-center justify-center text-muted-foreground/40"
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
                </React.Fragment>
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

const BOOKING_TIME_GROUPS = [
  {
    label: 'Morning',
    Icon: Sun,
    includes: (time: string) => {
      const hour = Number(time.slice(0, 2));
      return hour >= 6 && hour < 12;
    },
  },
  {
    label: 'Afternoon',
    Icon: Sunset,
    includes: (time: string) => {
      const hour = Number(time.slice(0, 2));
      return hour >= 12 && hour < 17;
    },
  },
  {
    label: 'Evening',
    Icon: Moon,
    includes: (time: string) => {
      const hour = Number(time.slice(0, 2));
      return hour >= 17 && hour < 22;
    },
  },
  {
    label: 'Other times',
    Icon: Clock3,
    includes: (time: string) => {
      const hour = Number(time.slice(0, 2));
      return hour < 6 || hour >= 22;
    },
  },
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
  openingCount,
  pricesVary,
  selectedTutorName,
  timezone,
  disabled,
  onChoose,
}: {
  slot: WeeklySlotVM;
  openingCount: number;
  pricesVary: boolean;
  selectedTutorName: string | null;
  timezone: string;
  disabled: boolean;
  onChoose: (slot: WeeklySlotVM) => void;
}) {
  const first = slot.lessons[0];
  const price = `${pricesVary ? 'from ' : ''}${formatMinor(
    slot.firstLessonPriceMinor,
    slot.currency,
  )}`;
  const accessibleLabel = [
    `Choose ${weeklyLabel(slot.displayWeekday, slot.displayLocalTime).replace('Every ', '')}`,
    selectedTutorName ? `with ${selectedTutorName}` : null,
    selectedTutorName
      ? null
      : `${openingCount} weekly opening${openingCount === 1 ? '' : 's'}`,
    `${slot.durationMinutes} minutes`,
    price,
    first ? `first lesson ${lessonDateLabel(first.startAt, timezone)}` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={accessibleLabel}
      title={weeklyLabel(slot.displayWeekday, slot.displayLocalTime)}
      onClick={() => onChoose(slot)}
      className="flex min-h-10 w-full items-center justify-center whitespace-nowrap rounded-full border border-primary/25 bg-primary-subtle px-2 py-1.5 text-center text-sm font-semibold leading-none text-primary shadow-sm outline-none transition-colors hover:border-primary/50 hover:bg-primary-subtle/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 sm:text-base"
    >
      {displayTimeLabel(slot.displayLocalTime)}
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
          {slot ? `Matched with ${slot.tutor.displayName}. ` : ''}Complete the booking to
          keep this weekly time.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <ReservationStatus expiresAt={hold.expiresAt} heldUntil={heldUntil} />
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

function ReservationStatus({
  expiresAt,
  heldUntil,
}: {
  expiresAt: string;
  heldUntil: string;
}) {
  const remaining = useRemainingTime(expiresAt);
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/20 bg-primary-subtle px-3 py-2 text-primary"
    >
      <span className="font-medium">Reserved for you</span>
      <span className="tabular-nums">
        {remaining} remaining · until {heldUntil}
      </span>
    </div>
  );
}

function useRemainingTime(expiresAt: string) {
  const remaining = React.useCallback(
    () => Math.max(0, Date.parse(expiresAt) - Date.now()),
    [expiresAt],
  );
  const [milliseconds, setMilliseconds] = React.useState(remaining);

  React.useEffect(() => {
    setMilliseconds(remaining());
    const timer = window.setInterval(() => setMilliseconds(remaining()), 1_000);
    return () => window.clearInterval(timer);
  }, [remaining]);

  const totalSeconds = Math.ceil(milliseconds / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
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
