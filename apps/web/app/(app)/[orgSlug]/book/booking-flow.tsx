'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Moon,
  MoonStar,
  Sun,
  Sunset,
  UserPlus,
} from 'lucide-react';
import {
  AUTOPAY_CONSENT_TEXT,
  cardFeeFor,
  classRequestSubjectFields,
  isTutorLinkCode,
  LATE_CANCEL_ALLOWANCE_COPY,
  LESSON_CREDIT_SAFETY_COPY,
} from '@iconicedu/shared-types';
import type {
  BookingHoldVM,
  BookingOptionsVM,
  FirstCreditPurchaseOption,
  TutorCodeLookupVM,
  WeeklySlotSearchVM,
  WeeklySlotVM,
} from '@iconicedu/shared-types';
import { OFFER_COPY } from '@iconicedu/shared-types';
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
  Textarea,
  RadioGroupItem,
  toast,
} from '@iconicedu/ui-web';
import { useIsMobile } from '@iconicedu/ui-web/hooks/use-mobile';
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
  weekDateLabel,
  bookingApi,
  lessonDateLabel,
  searchStartOf,
  weeklyLabel,
} from '@iconicedu/web/lib/booking/booking.api';
import { openBookingUrl } from '@iconicedu/web/lib/booking/booking-dialog-url';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import {
  PendingCheckoutDialog,
  useCheckout,
} from '@iconicedu/web/components/payments/use-checkout';
import { asksForCard, BookingCardOffer } from './booking-card-offer';
import { BookingSkeleton } from './booking-skeleton';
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
  /** Shown over another page: the address keeps that page and gains the booking. */
  inDialog?: boolean;
  /** The student chosen to begin with when the family has several. */
  firstLearnerId?: string;
};

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function newOperationKey() {
  return `web-hold:${crypto.randomUUID()}`;
}

function openAddStudent() {
  window.dispatchEvent(
    new CustomEvent('iconicedu:open-user-settings', {
      detail: { tab: 'family', action: 'add-child' },
    }),
  );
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
  inDialog = false,
  firstLearnerId,
}: BookingFlowProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnedHold = searchParams.get('hold');
  const checkoutReturn = searchParams.get('checkout');
  const cardReturn = searchParams.get('card');
  const fromSignup = searchParams.get('from') === 'signup';
  // Explore Classes sends a guardian here with the subject they chose.
  const requestedSubjectId = searchParams.get('subject');
  // A tutor's own link (ADR-032) arrives with their code: search narrows to them.
  const rawLinkCode = searchParams.get('tutor')?.trim().toUpperCase() ?? '';
  const linkCode = isTutorLinkCode(rawLinkCode) ? rawLinkCode : null;
  const linkTriedFor = React.useRef<string | null>(null);
  const api = React.useMemo(
    () =>
      injectedApi ?? bookingApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [injectedApi, orgId],
  );
  const homePath = `/${orgSlug}`;
  // Where Stripe returns to: the booking dialog over home, or this page.
  const bookQuery = new URLSearchParams({
    ...(inDialog ? { booking: '1' } : {}),
    ...(fromSignup ? { from: 'signup' } : {}),
  }).toString();
  const bookPath = `${homePath}${inDialog ? '' : '/book'}${bookQuery ? `?${bookQuery}` : ''}`;

  const holdPath = (holdId: string) =>
    `${bookPath}${bookQuery ? '&' : '?'}hold=${encodeURIComponent(holdId)}`;

  const [options, setOptions] = React.useState<BookingOptionsVM | null>(null);
  const [unavailable, setUnavailable] = React.useState(false);
  const [optionsError, setOptionsError] = React.useState(false);
  const [optionsRetry, setOptionsRetry] = React.useState(0);
  const [learnerId, setLearnerId] = React.useState('');
  const [subjectId, setSubjectId] = React.useState('');
  // The first day of the 7 days searched: today, then a week later for each step on.
  const [weekStart, setWeekStart] = React.useState(() =>
    searchStartOf(new Date(), timezone),
  );
  const [codeOpen, setCodeOpen] = React.useState(false);
  const [code, setCode] = React.useState(() => linkCode ?? '');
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
  // The hold made in this visit: already on screen, so its link is not read again.
  const madeHold = React.useRef<string | null>(null);
  const [heldSlot, setHeldSlot] = React.useState<WeeklySlotVM | null>(null);
  const [previousSlot, setPreviousSlot] = React.useState<WeeklySlotVM | null>(null);
  const [acceptedTerms, setAcceptedTerms] = React.useState(false);
  const [autopay, setAutopay] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const checkout = useCheckout(navigate);
  // A finished step the family reopened with "Change"; null follows the natural order.
  const [editing, setEditing] = React.useState<'student' | 'subject' | null>(null);
  // The empty week the search skipped to reach the first week with openings.
  const [skippedWeek, setSkippedWeek] = React.useState<string | null>(null);
  // A class nobody can book yet: the family asks the team for it from here.
  const [classRequest, setClassRequest] = React.useState<{
    subject: string;
    /** Why booking could not offer it, which sets the request's wording. */
    reason: 'no_tutor' | 'no_openings' | 'other';
  } | null>(null);
  const [sentRequest, setSentRequest] = React.useState<{
    channelId: string;
    subject: string;
  } | null>(null);

  const selectedLearner = options?.learners.find(
    (row) => row.learnerProfileId === learnerId,
  );
  const currentStep: BookingStepKey =
    !selectedLearner || selectedLearner.gradeRequired || editing === 'student'
      ? 'student'
      : (!subjectId && !classRequest) || editing === 'subject'
        ? 'subject'
        : classRequest
          ? 'request'
          : hold
            ? 'review'
            : 'time';
  // Moving to another step moves focus to it, so keyboard and screen reader users
  // follow along. The first step shown on load is left alone.
  const shownStep = React.useRef<BookingStepKey | null>(null);
  React.useEffect(() => {
    if (!options) return;
    const previous = shownStep.current;
    shownStep.current = currentStep;
    if (!previous || previous === currentStep) return;
    requestAnimationFrame(() => {
      const section = document.getElementById(BOOKING_STEP_IDS[currentStep]);
      section?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      section?.focus({ preventScroll: true });
    });
  }, [currentStep, options]);

  React.useEffect(() => {
    let active = true;
    void api
      .options()
      .then((value) => {
        if (!active) return;
        setOptions(value);
        const first =
          value.learners.find((row) => row.learnerProfileId === firstLearnerId) ??
          (value.learners.length === 1 ? value.learners[0] : undefined);
        if (first) setLearnerId((current) => current || first.learnerProfileId);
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
    if (!returnedHold || returnedHold === madeHold.current) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const next = await api.getHold(returnedHold);
        if (cancelled) return;
        setHold(next);
        setPreviousSlot(null);
        if (checkoutReturn === 'success' && next.status === 'held')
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

  // Back from saving a card after the booking was confirmed.
  React.useEffect(() => {
    if (cardReturn === 'saved')
      toast.success("Your card is saved. You haven't been charged.", {
        id: 'booking-card',
      });
    else if (cardReturn === 'cancelled')
      toast.info('Your class is booked. No card was added; you can add one in Billing.', {
        id: 'booking-card',
      });
  }, [cardReturn]);

  // Closing the dialog gives the time back; otherwise the family's own hold would make
  // it look taken when they reopen booking. A payment being confirmed keeps its hold.
  const abandonedHold = React.useRef<string | null>(null);
  abandonedHold.current =
    inDialog && hold?.status === 'held' && checkoutReturn !== 'success'
      ? hold.holdId
      : null;
  React.useEffect(
    () => () => {
      if (abandonedHold.current)
        void api.releaseHold(abandonedHold.current).catch(() => undefined);
    },
    [api],
  );

  const pendingClassroomHoldId =
    hold?.status === 'confirmed' && hold.classroom?.status === 'setting_up'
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
      /** When these 7 days are empty, open the first later 7 days that have times. */
      skipEmptyWeek?: boolean;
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
      if (!opts.after) setSkippedWeek(null);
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
                  if (opts.skipEmptyWeek) {
                    const emptyWeek = opts.week ?? weekStart;
                    if (!afterTutorProfileId) {
                      // The first page of that week is already here: show it as is.
                      setSearch(future);
                      setSlots(future.slots);
                      setWeekStart(candidateWeek);
                      setAvailabilityUpdatedAt(new Date());
                      setSkippedWeek(emptyWeek);
                      return;
                    }
                    await find({
                      learnerProfileId: opts.learnerProfileId,
                      subjectId: opts.subjectId,
                      tutorCode,
                      week: candidateWeek,
                    });
                    if (requestId + 1 === nextAvailabilityRequest.current)
                      setSkippedWeek(emptyWeek);
                  }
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
    // The link's code is tried once per student; if it no longer works, the family
    // sees why and searches every tutor instead.
    if (linkCode && !tutor && linkTriedFor.current !== learnerId) {
      linkTriedFor.current = learnerId;
      void applyCode(linkCode).then((applied) => {
        if (!applied) {
          setCodeOpen(true);
          void find({ tutorCode: '', skipEmptyWeek: true });
        }
      });
      return;
    }
    void find({ skipEmptyWeek: true });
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

  /** Resolves true once the code narrowed the search to its tutor. */
  const applyCode = (value = code.trim()) => {
    let applied = false;
    return run('code', async () => {
      const found = await api.lookupTutorCode({
        learnerProfileId: learnerId,
        code: value,
      });
      automaticSearchKey.current = `${learnerId}:${subjectId}:${found.tutorProfileId}`;
      setTutor(found);
      applied = true;
      await find({ tutorCode: value, skipEmptyWeek: true });
    }).then(() => applied);
  };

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
          ...(tutor && code.trim() ? { tutorCode: code.trim() } : {}),
        });
        // Refreshing, or going Back from Stripe, reopens this held time. Without it
        // the family starts over and finds their own time taken by their hold.
        madeHold.current = next.holdId;
        if (inDialog) {
          const url = new URL(window.location.href);
          url.searchParams.set('hold', next.holdId);
          window.history.replaceState(null, '', url);
        } else {
          window.history.replaceState(null, '', holdPath(next.holdId));
        }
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
    if (inDialog)
      window.history.replaceState(
        null,
        '',
        openBookingUrl(window.location.href, { fromSignup }),
      );
    else if (returnedHold) router.replace(bookPath);
    if (replacement) {
      setLearnerId(replacement.learnerProfileId);
      setSubjectId(replacement.subjectId);
    }
    if (replacement || (learnerId && subjectId)) await find(replacement);
  }

  /** After a booking: start the next one for the same child, with a fresh subject. */
  const bookAnother = () => {
    setHold(null);
    setHeldSlot(null);
    setPreviousSlot(null);
    setSearch(null);
    setSlots([]);
    setSubjectId('');
    setAcceptedTerms(false);
    if (inDialog)
      window.history.replaceState(
        null,
        '',
        openBookingUrl(window.location.href, { fromSignup }),
      );
    else router.replace(bookPath);
  };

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
            Booking is not available for your account. Ask the guardian who manages
            billing to book or request a class.
          </p>
        </CardContent>
      </Card>
    );

  /**
   * The booking already stands, so a card or autopay problem is only reported.
   * Adding a card leaves for Stripe and comes back to this booking.
   */
  const finishBooking = async (confirmed: BookingHoldVM, withCard: boolean) => {
    const offer = hold?.cardOffer;
    try {
      if (offer && !offer.savedCard && withCard) {
        const request = {
          currency: confirmed.currency,
          returnPath: holdPath(confirmed.holdId),
          ...(autopay ? { autopayConsentText: AUTOPAY_CONSENT_TEXT } : {}),
        };
        setHold(confirmed);
        checkout.open(await api.addCard(offer.familyId, { ...request, ui: 'in_page' }), {
          purpose: 'card',
          title: 'Save a card',
          submitLabel: 'Save card',
          hosted: () => api.addCard(offer.familyId, { ...request, ui: 'hosted' }),
          onSettled: () => toast.success("Your card is saved. You haven't been charged."),
        });
        return;
      }
      if (offer?.savedCard && !offer.autopay && autopay) {
        await api.turnOnAutopay(offer.familyId, {
          currency: confirmed.currency,
          consentText: AUTOPAY_CONSENT_TEXT,
        });
        toast.success('Automatic payments are on.');
      }
    } catch {
      toast.error(
        'Your class is booked, but we could not set up your card. You can do it in Billing.',
      );
    }
    setHold(confirmed);
  };

  const holdStepProps = hold
    ? {
        hold,
        slot: heldSlot,
        timezone,
        busy,
        paymentReturned: checkoutReturn,
        homePath,
        fromSignup,
        acceptedTerms,
        onAcceptTerms: setAcceptedTerms,
        autopay,
        onAutopayChange: setAutopay,
        onChangePurchase: (option: FirstCreditPurchaseOption) =>
          heldSlot && holdSlot(heldSlot, option),
        onBack: backToTimes,
        onBookAnother: bookAnother,
        onConfirmPayAfter: (withCard: boolean) =>
          run(
            'confirm',
            async () => {
              await finishBooking(
                await api.acceptPayAfter(hold.holdId, hold.payAfterTerms!.version),
                withCard,
              );
            },
            recoverHeldTime,
          ),
        onPay: (withCard: boolean) =>
          run(
            'checkout',
            async () => {
              const chosen = hold.firstPurchaseOptions.find(
                (option) => option.option === hold.selectedFirstPurchase,
              );
              // Credit already covers it: no payment page, the booking confirms now.
              if (chosen && chosen.chargeTodayMinor === 0) {
                await finishBooking(await api.confirmWithCredit(hold.holdId), withCard);
                return;
              }
              const request = {
                quoteVersion: hold.quoteVersion,
                returnPath: bookPath,
                ...(autopay && hold.cardOffer && !hold.cardOffer.autopay
                  ? { autopayConsentText: AUTOPAY_CONSENT_TEXT }
                  : {}),
              };
              const holdId = hold.holdId;
              checkout.open(
                await api.startCheckout(holdId, { ...request, ui: 'in_page' }),
                {
                  purpose: 'payment',
                  title: 'Pay and book',
                  submitLabel: 'Pay and book',
                  hosted: () => api.startCheckout(holdId, { ...request, ui: 'hosted' }),
                  // The API settled it: show the booking as it now stands.
                  onSettled: () =>
                    void api
                      .getHold(holdId)
                      .then(setHold, (error: unknown) =>
                        toast.error(errorMessage(error, 'Could not load the booking.')),
                      ),
                },
              );
            },
            recoverHeldTime,
          ),
      }
    : null;

  // A time held in this visit is reviewed as the last step, with the earlier choices
  // still in view. A booking reopened from a link or back from Stripe, or one that is
  // confirmed or no longer held, stands on its own.
  const reviewInSteps = Boolean(
    hold && hold.status === 'held' && heldSlot && checkoutReturn !== 'success' && options,
  );
  const checkoutDialog = (
    <PendingCheckoutDialog
      pending={checkout.pending}
      close={checkout.close}
      navigate={navigate}
      readState={api.checkoutState}
      pollMs={pollMs}
    />
  );

  if (holdStepProps && !reviewInSteps)
    return (
      <>
        {checkoutDialog}
        <HoldStep {...holdStepProps} />
      </>
    );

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

  if (!options) return <BookingSkeleton />;

  if (!options.learners.length)
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-6 text-sm text-muted-foreground">
          <p>
            Who is the class for? Add a student to see times. Only a guardian who manages
            billing can book.
          </p>
          <Button onClick={openAddStudent}>
            <UserPlus className="size-4" />
            Add a student
          </Button>
        </CardContent>
      </Card>
    );

  const learner = selectedLearner;
  if (sentRequest)
    return (
      <Card>
        <CardHeader>
          <CardTitle>Request sent</CardTitle>
          <CardDescription>
            Our team will look for a {sentRequest.subject} tutor for{' '}
            {learner?.displayName ?? 'your student'} and reply in your Class Requests
            conversation. Nothing is booked or charged yet.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href={`${homePath}/c/${encodeURIComponent(sentRequest.channelId)}`}>
              Open the conversation
            </Link>
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setSentRequest(null);
              setClassRequest(null);
              setSubjectId('');
              setEditing(null);
            }}
          >
            Book or request another class
          </Button>
        </CardContent>
      </Card>
    );
  const subject = options.subjects.find((row) => row.subjectId === subjectId);
  const resetTimes = () => {
    setPreviousSlot(null);
    setSearch(null);
    setSlots([]);
  };
  const chooseLearner = (value: string) => {
    if (value !== learnerId) {
      setLearnerId(value);
      resetTimes();
    }
    setEditing(null);
  };
  const chooseSubject = (value: string) => {
    if (value !== subjectId) {
      setSubjectId(value);
      resetTimes();
    }
    setClassRequest(null);
    setEditing(null);
  };
  /** Moves to the request step for a subject the family cannot book. */
  const requestSubject = (
    name: string,
    reason: NonNullable<typeof classRequest>['reason'],
  ) => {
    if (reason !== 'no_openings') {
      setSubjectId('');
      resetTimes();
    }
    setClassRequest({ subject: name, reason });
    setEditing(null);
  };
  const requestableSubjects = options.requestableSubjects ?? [];
  const stepOrder: BookingStepKey[] = classRequest
    ? ['student', 'subject', 'request']
    : ['student', 'subject', 'time', 'review'];
  const statusOf = (step: BookingStepKey): BookingStepStatus => {
    const position = stepOrder.indexOf(step);
    const current = stepOrder.indexOf(currentStep);
    return position < current ? 'done' : position === current ? 'current' : 'upcoming';
  };
  // Earlier choices stay fixed while a time is held: changing the time releases it first.
  const canChange = (step: BookingStepKey) =>
    statusOf(step) === 'done' && !hold && busy === null;
  const heldTimeSummary =
    hold && heldSlot
      ? weeklyLabel(heldSlot.displayWeekday, heldSlot.displayLocalTime)
      : null;

  return (
    <>
      {checkoutDialog}
      <ol aria-label="Booking steps" className="flex flex-col gap-3">
        <BookingStep
          step="student"
          number={1}
          title="Student"
          status={statusOf('student')}
          summary={learner?.displayName ?? null}
          onChange={canChange('student') ? () => setEditing('student') : undefined}
        >
          <div className="flex flex-col gap-3">
            <Label id="booking-learner-label">Who is this lesson for?</Label>
            <RadioGroup
              value={learnerId}
              onValueChange={chooseLearner}
              aria-labelledby="booking-learner-label"
              className="grid gap-2 sm:grid-cols-2"
            >
              {options.learners.map((row) => (
                <Label
                  key={row.learnerProfileId}
                  htmlFor={`learner-${row.learnerProfileId}`}
                  // Choosing the student already selected confirms it and moves on.
                  onClick={() => {
                    if (row.learnerProfileId === learnerId) setEditing(null);
                  }}
                  className={cn(
                    'flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border p-2 transition-colors hover:border-primary/40',
                    learnerId === row.learnerProfileId && 'border-primary bg-primary/5',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="flex size-8 items-center justify-center rounded-lg bg-muted text-sm font-semibold text-primary"
                  >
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
                className="h-auto min-h-12 justify-start gap-2 rounded-xl border border-dashed px-2"
                onClick={openAddStudent}
              >
                <span className="flex size-8 items-center justify-center rounded-lg bg-muted">
                  <UserPlus className="size-5" />
                </span>
                <span className="text-left">
                  <span className="block font-medium">Add a student</span>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {options.familyOffer
                      ? OFFER_COPY.family(options.familyOffer)
                      : 'Create another child profile'}
                  </span>
                </span>
              </Button>
            </RadioGroup>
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
                    setEditing(null);
                    toast.success('Grade saved.');
                  })
                }
              />
            ) : null}
          </div>
        </BookingStep>

        <BookingStep
          step="subject"
          number={2}
          title="Subject"
          status={statusOf('subject')}
          summary={
            classRequest
              ? `${classRequest.subject || 'Another subject'} · class request`
              : (subject?.name ?? null)
          }
          onChange={canChange('subject') ? () => setEditing('subject') : undefined}
        >
          <div className="flex flex-col gap-5">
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
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No subjects have tutors to book yet. Request one below and our team will
                find a tutor.
              </p>
            )}
            <div className="flex flex-col gap-2 border-t pt-4">
              <p className="text-sm font-medium" id="booking-request-label">
                Need another subject?
              </p>
              <p className="text-sm text-muted-foreground">
                No tutor teaches these yet. Request one and our team will find a tutor.
              </p>
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-labelledby="booking-request-label"
              >
                {requestableSubjects.map((item) => (
                  <Button
                    key={item.subjectId}
                    type="button"
                    variant="outline"
                    className="rounded-full border-dashed px-4"
                    onClick={() => requestSubject(item.name, 'no_tutor')}
                  >
                    {item.name}
                  </Button>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-full border-dashed px-4"
                  onClick={() => requestSubject('', 'other')}
                >
                  Something else
                </Button>
              </div>
            </div>
          </div>
        </BookingStep>

        {classRequest ? (
          <BookingStep
            step="request"
            number={3}
            title="Request"
            status={statusOf('request')}
            summary={null}
          >
            <ClassRequestForm
              key={`${learnerId}:${classRequest.subject}`}
              learnerName={learner?.displayName ?? 'your student'}
              request={classRequest}
              busy={busy === 'request'}
              onCancel={() => {
                setClassRequest(null);
                if (classRequest.reason !== 'no_openings') setEditing('subject');
              }}
              onSubmit={(details) =>
                void run('request', async () => {
                  const subjectName = details.otherSubject ?? classRequest.subject;
                  const sent = await api.requestClass({
                    requestIntent: 'ongoing-tutoring',
                    studentProfileIds: [learnerId],
                    ...classRequestSubjectFields(subjectName),
                    learningGoals: details.learningGoals,
                    specialRequirements: details.specialRequirements,
                  });
                  setSentRequest({ channelId: sent.channelId, subject: subjectName });
                })
              }
            />
          </BookingStep>
        ) : (
          <>
            <BookingStep
              step="time"
              number={3}
              title="Time"
              status={statusOf('time')}
              summary={heldTimeSummary}
              onChange={
                statusOf('time') === 'done' && busy === null
                  ? () => void backToTimes()
                  : undefined
              }
              changeLabel="Change time"
              sectionRef={availabilitySectionRef}
            >
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                  {tutor ? (
                    <span className="flex items-center gap-2">
                      <Badge variant="secondary">With {tutor.displayName}</Badge>
                    </span>
                  ) : (
                    <Button
                      variant="link"
                      className="h-auto p-0"
                      aria-expanded={codeOpen}
                      onClick={() => setCodeOpen((open) => !open)}
                    >
                      Have a tutor code?
                    </Button>
                  )}
                </div>
                {codeOpen && !tutor ? (
                  <form
                    className="flex flex-wrap items-end gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (code.trim().length >= 4 && busy === null) void applyCode();
                    }}
                  >
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="tutor-code">Tutor invitation code</Label>
                      <Input
                        id="tutor-code"
                        value={code}
                        maxLength={20}
                        autoComplete="off"
                        onChange={(event) => setCode(event.target.value)}
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="outline"
                      disabled={code.trim().length < 4 || busy !== null}
                    >
                      Find tutor
                    </Button>
                  </form>
                ) : null}

                {previousSlot && search?.status === 'ready' && !replacement && (
                  <div
                    role="status"
                    className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"
                  >
                    <p className="font-medium">That time is no longer available</p>
                    <p className="text-muted-foreground">
                      {slots.length
                        ? 'Choose another time below to review a fresh quote.'
                        : 'Try a different week or clear the tutor filter to check more times.'}
                    </p>
                  </div>
                )}

                {previousSlot && replacement && (
                  <div role="status" className="rounded-lg border p-3 text-sm">
                    <p className="font-medium">Compare the updated time and prices</p>
                    <p className="text-muted-foreground">
                      Select a time below to review a fresh quote before booking.
                    </p>
                    <div className="mt-3 grid gap-4 sm:grid-cols-2">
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
                    </div>
                  </div>
                )}

                {search ? (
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
                    skippedWeek={skippedWeek}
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
                    onRequestClass={() =>
                      requestSubject(subject?.name ?? '', 'no_openings')
                    }
                    onClearTutor={() => {
                      automaticSearchKey.current = `${learnerId}:${subjectId}:any`;
                      setTutor(null);
                      setCode('');
                      setCodeOpen(false);
                      setPreviousSlot(null);
                      void find({ tutorCode: '', skipEmptyWeek: true });
                    }}
                  />
                ) : (
                  <p
                    role="status"
                    className="flex items-center gap-2 text-sm text-muted-foreground"
                  >
                    <Loader2 className="size-4 animate-spin" />
                    Checking live availability…
                  </p>
                )}
              </div>
            </BookingStep>

            <BookingStep
              step="review"
              number={4}
              title="Review and book"
              status={statusOf('review')}
              summary={null}
            >
              {holdStepProps ? <HoldStep {...holdStepProps} embedded /> : null}
            </BookingStep>
          </>
        )}
      </ol>
    </>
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
  skippedWeek,
  onHold,
  onWeek,
  onNextAvailability,
  onMore,
  onClearTutor,
  onRequestClass,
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
  skippedWeek: string | null;
  onHold: (slot: WeeklySlotVM) => void;
  onWeek: (offset: number) => void;
  onNextAvailability: (weekStart: string) => void;
  onMore: (afterTutorProfileId: string) => void;
  onClearTutor: () => void;
  /** Asks the team for this subject when nothing opens for months. */
  onRequestClass: () => void;
}) {
  const [showLateNight, setShowLateNight] = React.useState(false);
  // Seven columns do not fit a phone: small screens list the days instead.
  const compact = useIsMobile();
  if (search.status === 'grade_required')
    return (
      <p className="text-sm text-muted-foreground">
        Add the learner’s grade in their profile to see times.
      </p>
    );
  if (search.status === 'not_offered')
    return (
      <div className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
        <p>
          This subject is not open for booking yet. Request it and our team will find a
          tutor.
        </p>
        <Button size="sm" onClick={onRequestClass}>
          Request this class
        </Button>
      </div>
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
  // Late-night times sort after the evening, so 11:30 PM comes before 12:30 AM.
  const displayedTimes = Array.from(
    new Set(slots.map((slot) => slot.displayLocalTime)),
  ).sort((left, right) => dayOrderMinutes(left) - dayOrderMinutes(right));
  const allGroups = BOOKING_TIME_GROUPS.map((group) => {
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
  const daytimeCount = allGroups
    .filter((group) => !group.lateNight)
    .reduce((count, group) => count + group.availableCellCount, 0);
  const lateNight = allGroups.find((group) => group.lateNight);
  // Late-night times are rarely wanted for a lesson; they stay one click away, and
  // show straight away when they are the only times in these 7 days.
  const timeGroups = allGroups.filter(
    (group) => !group.lateNight || showLateNight || daytimeCount === 0,
  );
  const today = searchStartOf(new Date(), timezone);
  const days = daysFrom(search.weekStart);
  const weekRange = `${weekDateLabel(search.weekStart, 0)} – ${weekDateLabel(search.weekStart, 6)}`;
  const savings = [
    ...new Map(
      slots.flatMap((slot) => slot.offers ?? []).map((offer) => [offer.offerType, offer]),
    ).values(),
  ];
  return (
    <div className="flex flex-col gap-3">
      {savings.length ? (
        <p className="text-sm text-success">{OFFER_COPY.pricesInclude(savings)}</p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1" role="group" aria-label="Days shown">
          <Button
            size="icon"
            variant="outline"
            aria-label="Previous 7 days"
            disabled={busy !== null || search.weekStart <= today}
            onClick={() => onWeek(-1)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <p
            className="min-w-36 text-center text-sm font-semibold tabular-nums"
            aria-live="polite"
          >
            {search.weekStart === today ? 'Next 7 days · ' : ''}
            {weekRange}
          </p>
          <Button
            size="icon"
            variant="outline"
            aria-label="Next 7 days"
            disabled={busy !== null}
            onClick={() => onWeek(1)}
          >
            <ChevronRight className="size-4" />
          </Button>
          {busy === 'search' ? (
            <Loader2
              className="ml-1 size-4 animate-spin text-muted-foreground"
              aria-label="Loading times"
            />
          ) : null}
        </div>
        {slots.length ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="size-2 rounded-full bg-success" aria-hidden="true" />
            <span className="font-medium text-foreground">Live availability</span>
            {availabilityUpdatedAt
              ? ` · updated ${availabilityUpdatedAt.toLocaleTimeString('en-US', {
                  hour: 'numeric',
                  minute: '2-digit',
                })}`
              : null}
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {selectedTutorName ? `Times with ${selectedTutorName}. ` : ''}Times are in your
        timezone ({search.displayTimezone}) and repeat every week. Choosing one holds it
        for you while you review.
      </p>
      {skippedWeek && slots.length ? (
        <p role="status" className="rounded-lg bg-muted px-3 py-2 text-sm">
          Nothing was open {weekDateLabel(skippedWeek, 0)} –{' '}
          {weekDateLabel(skippedWeek, 6)}, so here are the first 7 days with times.
        </p>
      ) : null}
      {!slots.length ? (
        <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          <p>
            {tutorCodeUsed
              ? 'This tutor has no open times in these 7 days.'
              : 'No open times in these 7 days.'}
          </p>
          {nextAvailabilityLoading ? (
            <p role="status" className="flex items-center gap-2 text-xs">
              <Loader2 className="size-3.5 animate-spin" />
              Finding the next opening…
            </p>
          ) : null}
          {nextAvailability && nextAvailability.weekStart !== search.weekStart ? (
            <Button
              size="sm"
              onClick={() => onNextAvailability(nextAvailability.weekStart)}
            >
              Next opening: {lessonDateLabel(nextAvailability.startAt, timezone)}
              <ArrowRight className="size-4" />
            </Button>
          ) : null}
          {!nextAvailabilityLoading && !nextAvailability ? (
            <>
              <p className="text-xs">
                No openings in the next few months. Request this class and our team will
                find a tutor.
              </p>
              <Button size="sm" onClick={onRequestClass}>
                Request this class
              </Button>
            </>
          ) : null}
          {tutorCodeUsed ? (
            <Button variant="outline" size="sm" onClick={onClearTutor}>
              See other tutors
            </Button>
          ) : null}
        </div>
      ) : null}
      {slots.length && compact ? (
        <ul
          aria-label={`Available weekly times in ${search.displayTimezone}`}
          className="flex flex-col divide-y rounded-lg border"
        >
          {days.map((day, index) => {
            const dayTimes = timeGroups
              .flatMap((group) => group.times)
              .filter((time) => slotsByDayAndTime.has(`${day.key}:${time}`));
            if (!dayTimes.length) return null;
            return (
              <li key={day.key} className="flex flex-col gap-2 p-3">
                <p className="text-sm font-semibold">
                  {day.short}{' '}
                  <span className="font-normal text-muted-foreground">
                    {weekDateLabel(search.weekStart, index)}
                  </span>
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {dayTimes.map((time) => {
                    const cellSlots = slotsByDayAndTime.get(`${day.key}:${time}`)!;
                    return (
                      <WeeklySlotButton
                        key={time}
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
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      {slots.length && !compact ? (
        <div className="overflow-x-auto rounded-lg border" aria-label="Weekly times">
          <div
            role="grid"
            aria-label={`Available weekly times in ${search.displayTimezone}`}
            className="min-w-[52.5rem]"
          >
            <div role="row" className="grid grid-cols-7 border-b bg-muted/40">
              {days.map((day, index) => {
                const dayDate = addDays(search.weekStart, index);
                const isPast = dayDate < today;
                return (
                  <div
                    key={day.key}
                    role="columnheader"
                    className={cn(
                      'px-2 py-2.5 text-center',
                      index > 0 && 'border-l',
                      isPast && 'text-muted-foreground',
                    )}
                  >
                    <span className="block text-sm font-semibold">{day.short}</span>
                    <span className="block text-xs font-normal text-muted-foreground">
                      {weekDateLabel(search.weekStart, index)}
                    </span>
                  </div>
                );
              })}
            </div>
            {timeGroups.map((group) => (
              <React.Fragment key={group.label}>
                <div role="row" className="border-b bg-muted/20">
                  <div
                    role="rowheader"
                    aria-colspan={7}
                    className="flex items-center gap-2 px-3 py-2 text-sm font-semibold text-foreground"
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
                    {days.map((day, index) => {
                      const cellSlots = slotsByDayAndTime.get(`${day.key}:${time}`) ?? [];
                      return (
                        <div
                          key={day.key}
                          role="gridcell"
                          className={cn('p-1', index > 0 && 'border-l')}
                        >
                          {cellSlots.length ? (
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
                          ) : (
                            <span className="block min-h-9" aria-hidden="true" />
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
      <div className="flex flex-wrap gap-2">
        {lateNight && daytimeCount > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showLateNight}
            onClick={() => setShowLateNight((shown) => !shown)}
          >
            <MoonStar className="size-4" />
            {showLateNight
              ? 'Hide late-night times'
              : `Show late-night times (${lateNight.availableCellCount})`}
          </Button>
        ) : null}
        {search.nextTutorCursor && last ? (
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => onMore(last.tutor.profileId)}
          >
            More tutors
          </Button>
        ) : null}
      </div>
    </div>
  );
}

type BookingStepKey = 'student' | 'subject' | 'time' | 'review' | 'request';
type BookingStepStatus = 'done' | 'current' | 'upcoming';

const BOOKING_STEP_IDS: Record<BookingStepKey, string> = {
  student: 'booking-step-student',
  subject: 'booking-step-subject',
  // Kept stable: the times section is focused when fresh times arrive.
  time: 'available-weekly-times',
  review: 'booking-step-review',
  request: 'booking-step-request',
};

/**
 * The request step: a short note to the team about a class nobody can book
 * yet. The student and subject come from the earlier steps.
 */
function ClassRequestForm({
  learnerName,
  request,
  busy,
  onCancel,
  onSubmit,
}: {
  learnerName: string;
  request: { subject: string; reason: 'no_tutor' | 'no_openings' | 'other' };
  busy: boolean;
  onCancel: () => void;
  onSubmit: (details: {
    otherSubject: string | null;
    learningGoals: string;
    specialRequirements: string | null;
  }) => void;
}) {
  const [otherSubject, setOtherSubject] = React.useState('');
  const [learningGoals, setLearningGoals] = React.useState('');
  const [specialRequirements, setSpecialRequirements] = React.useState('');
  const asksSubject = request.reason === 'other';
  const ready = !asksSubject || otherSubject.trim().length > 0;
  return (
    <form
      aria-label="Class request"
      className="flex flex-col gap-4 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || busy) return;
        onSubmit({
          otherSubject: asksSubject ? otherSubject.trim() : null,
          learningGoals: learningGoals.trim(),
          specialRequirements: specialRequirements.trim() || null,
        });
      }}
    >
      <p className="text-muted-foreground">
        {request.reason === 'no_openings'
          ? `No ${request.subject} tutor has an opening in the next few months. `
          : ''}
        Tell us what {learnerName} needs and our team will find a tutor. You will get a
        reply in a Class Requests conversation; nothing is booked or charged.
      </p>
      {asksSubject ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="request-subject">Which subject?</Label>
          <Input
            id="request-subject"
            value={otherSubject}
            maxLength={80}
            required
            onChange={(event) => setOtherSubject(event.target.value)}
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="request-goals">What would you like help with? (optional)</Label>
        <Textarea
          id="request-goals"
          value={learningGoals}
          rows={3}
          maxLength={2000}
          placeholder="Topics, goals, or upcoming tests"
          onChange={(event) => setLearningGoals(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="request-notes">Anything else we should know? (optional)</Label>
        <Textarea
          id="request-notes"
          value={specialRequirements}
          rows={2}
          maxLength={2000}
          placeholder="Preferred days, learning needs, or a tutor you have in mind"
          onChange={(event) => setSpecialRequirements(event.target.value)}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!ready || busy}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          Send request
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
          {request.reason === 'no_openings' ? 'Back to times' : 'Choose another subject'}
        </Button>
      </div>
    </form>
  );
}

/**
 * One step of the booking, laid out the same way for every step: a numbered
 * header, a one-line summary once it is done (with Change to reopen it), and its
 * content only while it is the current step.
 */
function BookingStep({
  step,
  number,
  title,
  status,
  summary,
  onChange,
  changeLabel,
  sectionRef,
  children,
}: {
  step: BookingStepKey;
  number: number;
  title: string;
  status: BookingStepStatus;
  summary: string | null;
  onChange?: () => void;
  changeLabel?: string;
  sectionRef?: React.Ref<HTMLElement>;
  children: React.ReactNode;
}) {
  const id = BOOKING_STEP_IDS[step];
  return (
    <li className="list-none">
      <section
        id={id}
        ref={sectionRef}
        tabIndex={-1}
        aria-labelledby={`${id}-title`}
        aria-current={status === 'current' ? 'step' : undefined}
        className={cn(
          'scroll-mt-4 rounded-xl border bg-card outline-none transition-shadow',
          status === 'current' && 'border-primary/40 shadow-sm',
          status === 'upcoming' && 'bg-transparent',
        )}
      >
        <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">
          <span
            aria-hidden="true"
            className={cn(
              'flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
              status === 'done' && 'bg-primary text-primary-foreground',
              status === 'current' && 'border-2 border-primary text-primary',
              status === 'upcoming' && 'border text-muted-foreground',
            )}
          >
            {status === 'done' ? <Check className="size-4" /> : number}
          </span>
          <div className="min-w-0 flex-1">
            <h2
              id={`${id}-title`}
              className={cn(
                'text-sm font-semibold',
                status === 'upcoming' && 'text-muted-foreground',
              )}
            >
              <span className="sr-only">
                Step {number}
                {status === 'done' ? ', done' : ''}:{' '}
              </span>
              {title}
            </h2>
            {summary && status !== 'current' ? (
              <p className="truncate text-sm text-muted-foreground">{summary}</p>
            ) : null}
          </div>
          {onChange ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={changeLabel ?? `Change ${title.toLowerCase()}`}
              onClick={onChange}
            >
              Change
            </Button>
          ) : null}
        </div>
        {status === 'current' ? <div className="border-t p-4">{children}</div> : null}
      </section>
    </li>
  );
}

function dayOrderMinutes(localTime: string) {
  const [hours, minutes] = localTime.split(':').map(Number) as [number, number];
  // The day runs from 6 AM; earlier times belong to the night before.
  return ((hours + 24 - 6) % 24) * 60 + minutes;
}

function addDays(isoDate: string, days: number) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The 7 weekdays from `start` (YYYY-MM-DD) in date order, so today comes first. */
function daysFrom(start: string) {
  const first = (new Date(`${start}T00:00:00Z`).getUTCDay() + 6) % 7;
  return BOOKING_WEEKDAYS.map((_, index) => BOOKING_WEEKDAYS[(first + index) % 7]!);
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
    lateNight: false,
    Icon: Sun,
    includes: (time: string) => {
      const hour = Number(time.slice(0, 2));
      return hour >= 6 && hour < 12;
    },
  },
  {
    label: 'Afternoon',
    lateNight: false,
    Icon: Sunset,
    includes: (time: string) => {
      const hour = Number(time.slice(0, 2));
      return hour >= 12 && hour < 17;
    },
  },
  {
    label: 'Evening',
    lateNight: false,
    Icon: Moon,
    includes: (time: string) => {
      const hour = Number(time.slice(0, 2));
      return hour >= 17 && hour < 22;
    },
  },
  {
    label: 'Late night',
    Icon: MoonStar,
    lateNight: true,
    includes: (time: string) => {
      const hour = Number(time.slice(0, 2));
      return hour < 6 || hour >= 22;
    },
  },
] as const;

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
  timezone,
  busy,
  paymentReturned,
  homePath,
  fromSignup,
  acceptedTerms,
  onAcceptTerms,
  autopay,
  onAutopayChange,
  onChangePurchase,
  onBack,
  onBookAnother,
  onConfirmPayAfter,
  onPay,
  embedded = false,
}: {
  hold: BookingHoldVM;
  slot: WeeklySlotVM | null;
  timezone: string;
  busy: string | null;
  paymentReturned: string | null;
  homePath: string;
  fromSignup: boolean;
  acceptedTerms: boolean;
  onAcceptTerms: (accepted: boolean) => void;
  autopay: boolean;
  onAutopayChange: (autopay: boolean) => void;
  onChangePurchase: (option: FirstCreditPurchaseOption) => void;
  onBack: () => void;
  /** After a confirmed booking: book the next class for the same child. */
  onBookAnother?: () => void;
  /** `withCard`: go on to save a card once the booking is confirmed. */
  onConfirmPayAfter: (withCard: boolean) => void;
  onPay: (withCard: boolean) => void;
  /** Shown as the last booking step, under the earlier choices, not as its own card. */
  embedded?: boolean;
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
          {hold.nextOffer && onBookAnother ? (
            <NextOfferPrompt
              offer={hold.nextOffer}
              action={
                <Button size="sm" onClick={onBookAnother}>
                  Book another class
                </Button>
              }
            />
          ) : null}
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

  const dueTodayMinor =
    hold.paymentOption === 'lesson_credit' ? (selected?.chargeTodayMinor ?? 0) : 0;
  const addCard = asksForCard(hold, dueTodayMinor);
  const cardOffer = (
    <BookingCardOffer
      hold={hold}
      dueTodayMinor={dueTodayMinor}
      autopay={autopay}
      disabled={busy !== null}
      onAutopayChange={onAutopayChange}
    />
  );
  const bookWithoutCard = (blocked: boolean, onClick: () => void) =>
    addCard ? (
      <Button variant="ghost" disabled={blocked} onClick={onClick}>
        Book without a card
      </Button>
    ) : null;

  const intro = `${slot ? `Matched with ${slot.tutor.displayName}. ` : ''}Complete the booking to keep this weekly time.`;
  const details = (
    <>
      <ReservationStatus expiresAt={hold.expiresAt} heldUntil={heldUntil} />
      <LessonList hold={hold} timezone={timezone} />
      {hold.introductoryOffer ? (
        <div className="rounded-md border border-primary/25 bg-primary-subtle p-3 text-sm">
          <p className="font-medium">{introductoryOfferTitle(hold.introductoryOffer)}</p>
          <p className="text-muted-foreground">
            The academy covers {money(hold.introductoryOffer.discountMinor)}.{' '}
            {hold.paymentOption === 'lesson_credit'
              ? 'Your starting payment covers only the remaining prepaid lessons.'
              : 'Free lessons never appear on your monthly bill.'}
          </p>
        </div>
      ) : null}
      {hold.offers?.length ? <AppliedOffersNote offers={hold.offers} /> : null}
      {hold.nextOffer ? <NextOfferPrompt offer={hold.nextOffer} /> : null}
      <CurrencyEstimateNote currency={hold.currency} />

      {hold.paymentOption === 'lesson_credit' ? (
        <>
          {hold.lessonCreditTerms ? (
            <div className="rounded-md border bg-muted/40 p-3 text-sm">
              <p className="font-medium">{LESSON_CREDIT_SAFETY_COPY.title}</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
                <li>{LESSON_CREDIT_SAFETY_COPY.available}</li>
                <li>{LESSON_CREDIT_SAFETY_COPY.neverExpires}</li>
                <li>
                  {LESSON_CREDIT_SAFETY_COPY.cancellation(
                    hold.lessonCreditTerms.cancellationCutoffHours,
                  )}
                </li>
                {hold.lessonCreditTerms.lateCancelAllowancePerMonth ? (
                  <li>
                    {LATE_CANCEL_ALLOWANCE_COPY.terms(
                      hold.lessonCreditTerms.lateCancelAllowancePerMonth,
                    )}
                  </li>
                ) : null}
                {hold.lessonCreditTerms.lateMovesCount ? (
                  <li>{LATE_CANCEL_ALLOWANCE_COPY.moveTerms}</li>
                ) : null}
                <li>{LESSON_CREDIT_SAFETY_COPY.refund}</li>
                <li>{LESSON_CREDIT_SAFETY_COPY.promotion}</li>
              </ul>
            </div>
          ) : null}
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
              {cardOffer}
              <div className="mt-2 flex flex-wrap gap-2">
                <Button disabled={busy !== null} onClick={() => onPay(addCard)}>
                  {busy === 'checkout' ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : null}
                  {selected.chargeTodayMinor > 0
                    ? `Add ${money(selected.chargeTodayMinor)} credit and book`
                    : addCard
                      ? 'Book using your credit and add a card'
                      : 'Book using your credit'}
                </Button>
                {bookWithoutCard(busy !== null, () => onPay(false))}
              </div>
              <span className="text-xs text-muted-foreground">
                {selected.chargeTodayMinor === 0
                  ? `Nothing to pay today: ${money(selected.availableCreditAppliedMinor)} of your credit covers these lessons.`
                  : chargedTodayLabel(selected.chargeTodayMinor, hold.cardFee, money)}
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
              <p className="text-muted-foreground">
                The lessons on your first bill are free.
              </p>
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
              Cancel at least {hold.payAfterTerms.cancellationCutoffHours} hours before a
              lesson
              {hold.payAfterTerms.lateCancellationBillable
                ? '; later cancellations are billed.'
                : '.'}
            </li>
            {hold.payAfterTerms.lateCancelAllowancePerMonth ? (
              <li>
                {LATE_CANCEL_ALLOWANCE_COPY.terms(
                  hold.payAfterTerms.lateCancelAllowancePerMonth,
                )}
              </li>
            ) : null}
            {hold.payAfterTerms.lateMovesCount ? (
              <li>{LATE_CANCEL_ALLOWANCE_COPY.moveTerms}</li>
            ) : null}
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
              I agree to pay monthly for the lessons above on these terms.
            </Label>
          </div>
          {cardOffer}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={!acceptedTerms || busy !== null}
              onClick={() => onConfirmPayAfter(addCard)}
            >
              {busy === 'confirm' ? <Loader2 className="size-4 animate-spin" /> : null}
              {addCard ? 'Add card and book' : 'Confirm booking'} · nothing to pay today
            </Button>
            {bookWithoutCard(!acceptedTerms || busy !== null, () =>
              onConfirmPayAfter(false),
            )}
          </div>
        </>
      ) : null}
    </>
  );
  if (embedded)
    return (
      <div className="flex flex-col gap-4 text-sm">
        <p className="text-muted-foreground">{intro}</p>
        {details}
      </div>
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {slot
            ? weeklyLabel(slot.displayWeekday, slot.displayLocalTime)
            : 'Your weekly time'}
        </CardTitle>
        <CardDescription>{intro}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {details}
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

function introductoryOfferTitle(offer: NonNullable<BookingHoldVM['introductoryOffer']>) {
  if (offer.type === 'first_week_free')
    return (offer.freeLessonCount ?? 1) > 1
      ? `Your first week is free (${offer.freeLessonCount} lessons)`
      : 'Your first week is free';
  return 'Your first lesson is free';
}

/** Automatic offers already in the lesson prices (ADR-023). */
function AppliedOffersNote({ offers }: { offers: NonNullable<BookingHoldVM['offers']> }) {
  return (
    <div className="rounded-md border border-success/30 bg-success/10 p-3 text-sm">
      {offers.map((offer) => (
        <p key={offer.offerType} className="font-medium">
          {OFFER_COPY.applied(offer)}
        </p>
      ))}
      <p className="text-muted-foreground">{OFFER_COPY.appliedNote}</p>
    </div>
  );
}

/** The saving one more weekly class reaches. */
function NextOfferPrompt({
  offer,
  action,
}: {
  offer: NonNullable<BookingHoldVM['nextOffer']>;
  action?: React.ReactNode;
}) {
  const copy = OFFER_COPY.next(offer);
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-md border border-primary/25 bg-primary-subtle p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="font-medium">{copy.title}</p>
        <p className="text-muted-foreground">{copy.detail}</p>
      </div>
      {action}
    </div>
  );
}

/**
 * ADR-035: what the card is charged today, with the card processing fee the
 * academy passes on named, so the total matches the payment page.
 */
function chargedTodayLabel(
  amountMinor: number,
  policy: BookingHoldVM['cardFee'],
  money: (minor: number) => string,
) {
  const fee = policy ? cardFeeFor(amountMinor, policy) : null;
  if (!fee?.chargeMinor) return `Charged today: ${money(amountMinor)}`;
  const tax = fee.taxMinor > 0 ? ' and its tax' : '';
  return `Charged today: ${money(amountMinor + fee.chargeMinor)}, including a ${money(fee.chargeMinor)} card processing fee${tax}. ${money(amountMinor)} becomes credit.`;
}
