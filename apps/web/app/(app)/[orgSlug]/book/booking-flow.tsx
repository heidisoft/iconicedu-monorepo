'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ArrowRight, Check, UserPlus } from 'lucide-react';
import {
  bookingCheckoutCardOffer,
  CHECKOUT_CARD_DEFAULTS,
  checkoutCardPayload,
  classRequestSubjectFields,
  isTutorLinkCode,
  unavailableCurrencyMessage,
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
  Button,
  Input,
  Label,
  Loader2,
  RadioGroup,
  Textarea,
  RadioGroupItem,
  toast,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { dateOfWeekday } from '@iconicedu/utils';
import { DayTimes } from '@iconicedu/web/components/lessons/day-times';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  addWeeks,
  weekDateLabel,
  bookingApi,
  lessonDateLabel,
  searchStartOf,
  weeklyLabel,
} from '@iconicedu/web/lib/booking/booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { InlineCheckout } from '@iconicedu/web/components/payments/inline-checkout';
import { useCheckout } from '@iconicedu/web/components/payments/use-checkout';
import { BOOKING_CARD, BookingReview } from './booking-review';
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
  /** After this long, say the payment is taking a while and check less often. */
  slowAfterMs?: number;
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

/**
 * Family self-booking on web (TASK-003, TASK-020, TASK-021): choose a learner
 * and subject, find a weekly time (or use a tutor code), hold it, then either
 * pay ahead for the first lessons or confirm a pay-after booking with nothing to
 * pay today. It is one page: each step replaces the last, and the payment form
 * opens in the review itself. Prices and dates always come from the API's quote.
 */
export function BookingFlow({
  orgId,
  orgSlug,
  api: injectedApi,
  navigate = (url) => window.location.assign(url),
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  pollMs = 3000,
  slowAfterMs = 60_000,
}: BookingFlowProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnedHold = searchParams.get('hold');
  const checkoutReturn = searchParams.get('checkout');
  const cardReturn = searchParams.get('card');
  const from = searchParams.get('from');
  const fromSignup = from === 'signup';
  const fromBilling = from === 'billing';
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
  const heading = (learnerName?: string | null) => (
    <BookingHeading
      orgSlug={orgSlug}
      fromBilling={fromBilling}
      title={
        fromSignup
          ? `Next, book ${learnerName ? `${learnerName}’s` : 'your'} first class`
          : 'Book a class'
      }
      description={
        fromSignup
          ? 'Pick a subject and a weekly time to finish setting up.'
          : 'Pick a weekly time with a tutor. It repeats every week until you change it.'
      }
    />
  );
  // Where Stripe returns to.
  const bookQuery = fromSignup || fromBilling ? `from=${from}` : '';
  const bookPath = `${homePath}/book${bookQuery ? `?${bookQuery}` : ''}`;

  const holdPath = (holdId: string) =>
    `${bookPath}${bookQuery ? '&' : '?'}hold=${encodeURIComponent(holdId)}`;

  const [options, setOptions] = React.useState<BookingOptionsVM | null>(null);
  const [unavailable, setUnavailable] = React.useState(false);
  const [optionsError, setOptionsError] = React.useState(false);
  const [optionsRetry, setOptionsRetry] = React.useState(0);
  const [learnerId, setLearnerId] = React.useState('');
  // The learner as of the last render, for the options load (it runs once).
  const learnerIdRef = React.useRef(learnerId);
  learnerIdRef.current = learnerId;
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
  const [nextAvailability, setNextAvailability] = React.useState<{
    weekStart: string;
    startAt: string;
  } | null>(null);
  const [nextAvailabilityLoading, setNextAvailabilityLoading] = React.useState(false);
  const nextAvailabilityRequest = React.useRef(0);
  const automaticSearchKey = React.useRef<string | null>(null);
  const [hold, setHold] = React.useState<BookingHoldVM | null>(null);
  // The hold made in this visit: already on screen, so its link is not read again.
  const madeHold = React.useRef<string | null>(null);
  const [heldSlot, setHeldSlot] = React.useState<WeeklySlotVM | null>(null);
  const [previousSlot, setPreviousSlot] = React.useState<WeeklySlotVM | null>(null);
  const [acceptedTerms, setAcceptedTerms] = React.useState(false);
  const [cardChoices, setCardChoices] = React.useState(CHECKOUT_CARD_DEFAULTS);
  const [busy, setBusy] = React.useState<string | null>(null);
  const checkout = useCheckout(navigate);
  // Stripe has taken the payment on this page: the hold is no longer ours to drop.
  const [paying, setPaying] = React.useState(false);
  /** The API settled that payment; the booking is being read again. */
  const [paid, setPaid] = React.useState(false);
  /** They already waited in the payment form, so don't start the wait over. */
  const [paymentLate, setPaymentLate] = React.useState(false);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A finished step the family reopened with "Change"; null follows the natural order.
  const [editing, setEditing] = React.useState<'student' | 'subject' | null>(null);
  // The empty week the search skipped to reach the first week with openings.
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
      section?.focus({ preventScroll: true });
      // Steps replace each other in the same place, so this rarely has to move.
      const top = section?.getBoundingClientRect().top ?? 0;
      if (top < 0 || top > window.innerHeight / 2)
        section?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    });
  }, [currentStep, options]);

  React.useEffect(() => {
    let active = true;
    void api
      .options()
      .then((value) => {
        if (!active) return;
        setOptions(value);
        // An only child settles the step. With several nobody is selected, so the
        // family always says who the class is for.
        const [only, another] = value.learners;
        if (only && !another && !learnerIdRef.current)
          setLearnerId(only.learnerProfileId);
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

  /** How long until a payment being confirmed is read again: slower once it is late. */
  const confirmingPollMs = React.useCallback(
    (startedAt: number) => (Date.now() - startedAt < slowAfterMs ? pollMs : pollMs * 5),
    [pollMs, slowAfterMs],
  );

  // Back from Stripe, or reopening a booking whose payment is being confirmed.
  React.useEffect(() => {
    if (!returnedHold || returnedHold === madeHold.current) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shown = false;
    const startedAt = Date.now();
    const readAgain = () => {
      timer = setTimeout(() => void read(), confirmingPollMs(startedAt));
    };
    const read = async () => {
      try {
        const next = await api.getHold(returnedHold);
        if (cancelled) return;
        shown = true;
        setHold(next);
        setPreviousSlot(null);
        if (checkoutReturn === 'success' && next.status === 'held') readAgain();
      } catch (error) {
        if (cancelled) return;
        // Once the page says it is confirming, one failed read must not end the wait.
        if (shown) readAgain();
        else toast.error(errorMessage(error, 'Could not load the booking.'));
      }
    };
    void read();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [api, returnedHold, checkoutReturn, confirmingPollMs]);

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

  // Leaving booking gives back a time held in this visit; otherwise the family's own
  // hold would make it look taken when they start again. A payment being confirmed
  // keeps its hold, and so does a booking opened from a link, such as a tutor's offer.
  const abandonedHold = React.useRef<string | null>(null);
  abandonedHold.current =
    hold?.status === 'held' && hold.holdId === madeHold.current && !paying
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
  const savingCard = busy !== null || checkout.pending !== null;
  React.useEffect(() => {
    if (!readyChannelId || openedClassroom.current === readyChannelId) return;
    // Not while they are still saving a card for it.
    if (savingCard) return;
    openedClassroom.current = readyChannelId;
    router.push(`${homePath}/s/${encodeURIComponent(readyChannelId)}`);
  }, [readyChannelId, homePath, router, savingCard]);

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
      const read = (afterTutorProfileId?: string) =>
        api.searchSlots({
          learnerProfileId: opts.learnerProfileId ?? learnerId,
          subjectId: opts.subjectId ?? subjectId,
          weekStart: opts.week ?? weekStart,
          displayTimezone: timezone,
          tutorCode,
          tutorProfileId: undefined,
          afterTutorProfileId,
        });
      let result = await read(opts.after);
      // These 7 days are only empty once every tutor has been read.
      while (result.status === 'ready' && !result.slots.length && result.nextTutorCursor)
        result = await read(result.nextTutorCursor);
      setSearch(result);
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
    // The link's code is tried once per student; if it no longer works, the family
    // sees why and searches every tutor instead.
    if (linkCode && !tutor && linkTriedFor.current !== learnerId) {
      linkTriedFor.current = learnerId;
      void applyCode(linkCode).then((applied) => {
        if (!applied) {
          setCodeOpen(true);
          void find({ tutorCode: '' });
        }
      });
      return;
    }
    void find();
    // The current inputs are represented by key; this effect intentionally owns search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [learnerId, options, subjectId, tutor?.tutorProfileId]);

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
      await find({ tutorCode: value });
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
        window.history.replaceState(null, '', holdPath(next.holdId));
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
    setPaid(false);
    setPaying(false);
    checkout.close();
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
    setPaid(false);
    setPaying(false);
    checkout.close();
    router.replace(bookPath);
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
      <BookingPage heading={heading()}>
        <p className={`${BOOKING_CARD} text-muted-foreground`}>
          Booking is not available for your account. Ask the guardian who manages billing
          to book or request a class.
        </p>
      </BookingPage>
    );

  /**
   * The booking already stands, so a problem with the card or with turning on
   * automatic payments is only reported.
   * Adding a card leaves for Stripe and comes back to this booking.
   */
  const finishBooking = async (confirmed: BookingHoldVM, withCard: boolean) => {
    const offer = hold?.cardOffer;
    const accepted = hold
      ? checkoutCardPayload(
          bookingCheckoutCardOffer(hold),
          cardChoices,
          confirmed.currency,
        )
      : {};
    try {
      if (offer && !offer.savedCard && withCard) {
        const request = {
          currency: confirmed.currency,
          returnPath: holdPath(confirmed.holdId),
          ...accepted,
        };
        setHold(confirmed);
        checkout.open(await api.addCard(offer.familyId, { ...request, ui: 'in_page' }), {
          purpose: 'card',
          title: 'Add your card',
          submitLabel: 'Save card',
          hosted: () => api.addCard(offer.familyId, { ...request, ui: 'hosted' }),
          onSettled: () => toast.success("Your card is saved. You haven't been charged."),
        });
        return;
      }
      if (offer?.savedCard) {
        const { currency } = confirmed;
        if (accepted.autopayConsentText)
          await api.turnOnAutopay(offer.familyId, {
            currency,
            consentText: accepted.autopayConsentText,
          });
        if (accepted.autoReload)
          await api.turnOnAutoReload(offer.familyId, {
            currency,
            ...accepted.autoReload,
          });
        if (accepted.autopayConsentText || accepted.autoReload)
          toast.success('Automatic payments are on.');
      }
    } catch {
      toast.error(
        'Your class is booked, but we could not set up your card. You can do it in Billing.',
      );
    }
    setHold(confirmed);
  };

  /** The API settled it: show the booking as it now stands, however long that takes. */
  const showPaid = async (holdId: string) => {
    if (paid) return;
    setPaid(true);
    const startedAt = Date.now();
    while (mounted.current) {
      const next = await api.getHold(holdId).catch(() => null);
      if (!mounted.current) return;
      if (next && next.status !== 'held') return setHold(next);
      await new Promise((resolve) => setTimeout(resolve, confirmingPollMs(startedAt)));
    }
  };

  const payment = checkout.pending ? (
    <InlineCheckout
      pending={checkout.pending}
      close={() => {
        checkout.close();
        // Closed while Stripe still has it: wait here instead of offering to pay again.
        if (paying && hold?.status === 'held') {
          // Only the form's own "taking a while" can be closed by the family.
          setPaymentLate(true);
          void showPaid(hold.holdId);
        }
      }}
      cancelLabel={checkout.pending.purpose === 'card' ? 'Not now' : 'Change'}
      navigate={navigate}
      readState={api.checkoutState}
      onConfirming={() => setPaying(true)}
      onEnded={() => setPaying(false)}
      pollMs={pollMs}
    />
  ) : null;

  const reviewProps = hold
    ? {
        hold,
        payment,
        slot: heldSlot,
        timezone,
        busy,
        paymentReturned: paid ? 'success' : checkoutReturn,
        paymentLate,
        slowAfterMs,
        homePath,
        fromSignup,
        acceptedTerms,
        onAcceptTerms: setAcceptedTerms,
        cardChoices,
        onCardChoicesChange: setCardChoices,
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
                ...checkoutCardPayload(
                  bookingCheckoutCardOffer(hold),
                  cardChoices,
                  hold.currency,
                ),
              };
              const holdId = hold.holdId;
              checkout.open(
                await api.startCheckout(holdId, { ...request, ui: 'in_page' }),
                {
                  purpose: 'payment',
                  title: 'Pay and book',
                  submitLabel: `Pay ${formatMinor(chosen?.chargeTodayMinor ?? 0, hold.currency)} now`,
                  hosted: () => api.startCheckout(holdId, { ...request, ui: 'hosted' }),
                  // Closing the form, which comes first, already reads the booking.
                  onSettled: () => setPaymentLate(false),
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
    hold &&
    hold.status === 'held' &&
    heldSlot &&
    checkoutReturn !== 'success' &&
    !paid &&
    options,
  );
  if (reviewProps && !reviewInSteps)
    return (
      <BookingPage heading={heading()}>
        <BookingReview {...reviewProps} />
      </BookingPage>
    );

  if (optionsError)
    return (
      <BookingPage heading={heading()}>
        <div className={`${BOOKING_CARD} flex flex-col items-start gap-3`}>
          <p role="alert">Could not load booking options.</p>
          <Button
            variant="outline"
            onClick={() => {
              setOptionsError(false);
              setOptionsRetry((attempt) => attempt + 1);
            }}
          >
            Try again
          </Button>
        </div>
      </BookingPage>
    );

  if (!options)
    return (
      <BookingPage heading={heading()}>
        <BookingSkeleton />
      </BookingPage>
    );

  if (!options.learners.length)
    return (
      <BookingPage heading={heading()}>
        <div className={`${BOOKING_CARD} flex flex-col items-start gap-4`}>
          <p>
            Who is the class for? Add a student to see times. Only a guardian who manages
            billing can book.
          </p>
          <Button onClick={openAddStudent}>
            <UserPlus className="size-4" />
            Add a student
          </Button>
        </div>
      </BookingPage>
    );

  const learner = selectedLearner;
  if (sentRequest)
    return (
      <BookingPage heading={heading()}>
        <div className={BOOKING_CARD}>
          <h3 className="text-xl font-semibold tracking-tight">Request sent</h3>
          <p className="mt-1 text-muted-foreground">
            Our team will look for a {sentRequest.subject} tutor for{' '}
            {learner?.displayName ?? 'your student'} and reply in your Class Requests
            conversation. Nothing is booked or charged yet.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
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
          </div>
        </div>
      </BookingPage>
    );
  const subject = options.subjects.find((row) => row.subjectId === subjectId);
  const resetTimes = () => {
    setPreviousSlot(null);
    setSearch(null);
    setSlots([]);
    // A new choice starts from today again.
    setWeekStart(searchStartOf(new Date(), timezone));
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
  // ADR-043 §3: until the family's currency is settled, every subject is a request.
  const waitingFor = options.unavailableCurrency ?? null;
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
    <BookingPage
      heading={heading(options.learners.length === 1 ? learner?.displayName : null)}
    >
      <ol aria-label="Booking steps" className="flex flex-wrap items-center gap-2">
        <BookingStep
          step="student"
          title="Who is this class for?"
          name="student"
          status={statusOf('student')}
          summary={learner?.displayName ?? null}
          onChange={canChange('student') ? () => setEditing('student') : undefined}
        >
          <div className="flex flex-col gap-3">
            <RadioGroup
              value={learnerId}
              onValueChange={chooseLearner}
              aria-label="Student"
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
                    'flex min-h-12 cursor-pointer items-center gap-2 rounded-2xl border bg-background p-3 transition-colors hover:border-primary/40',
                    learnerId === row.learnerProfileId &&
                      'border-primary ring-1 ring-primary',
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
                className="h-auto min-h-12 justify-start gap-2 rounded-2xl border border-dashed px-3"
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
          title="What would you like to learn?"
          name="subject"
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
            ) : waitingFor ? (
              <p
                role="status"
                className="rounded-lg border bg-muted/40 px-3 py-2 text-sm"
              >
                {unavailableCurrencyMessage(waitingFor)}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                No subjects have tutors to book yet. Request one below and our team will
                find a tutor.
              </p>
            )}
            <div className="flex flex-col gap-2 border-t pt-4">
              <p className="text-sm font-medium" id="booking-request-label">
                {waitingFor ? 'Request a class' : 'Need another subject?'}
              </p>
              {waitingFor ? null : (
                <p className="text-sm text-muted-foreground">
                  No tutor teaches these yet. Request one and our team will find a tutor.
                </p>
              )}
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
            title="Request this class"
            name="request"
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
              title="Pick a weekly time"
              name="time"
              status={statusOf('time')}
              summary={heldTimeSummary}
              onChange={
                statusOf('time') === 'done' && busy === null && !paying
                  ? () => void backToTimes()
                  : undefined
              }
            >
              <div className="flex flex-col gap-4">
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
                    onRequestClass={() =>
                      requestSubject(subject?.name ?? '', 'no_openings')
                    }
                    onClearTutor={() => {
                      automaticSearchKey.current = `${learnerId}:${subjectId}:any`;
                      setTutor(null);
                      setCode('');
                      setCodeOpen(false);
                      setPreviousSlot(null);
                      void find({ tutorCode: '' });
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
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                  {tutor ? (
                    <span className="flex items-center gap-2">
                      <span className="rounded-full bg-primary-subtle px-3 py-1 font-medium">
                        With {tutor.displayName}
                      </span>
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
              </div>
            </BookingStep>

            <BookingStep
              step="review"
              title="Review and book"
              name="review"
              status={statusOf('review')}
              summary={null}
            >
              {reviewProps ? <BookingReview {...reviewProps} embedded /> : null}
            </BookingStep>
          </>
        )}
      </ol>
    </BookingPage>
  );
}

function SlotResults({
  search,
  slots,
  timezone,
  busy,
  tutorCodeUsed,
  selectedTutorName,
  nextAvailability,
  nextAvailabilityLoading,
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
  nextAvailability: { weekStart: string; startAt: string } | null;
  nextAvailabilityLoading: boolean;
  onHold: (slot: WeeklySlotVM) => void;
  onWeek: (offset: number) => void;
  onNextAvailability: (weekStart: string) => void;
  onMore: (afterTutorProfileId: string) => void;
  onClearTutor: () => void;
  /** Asks the team for this subject when these 7 days have nothing. */
  onRequestClass: () => void;
}) {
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
  // One button per weekly time, whoever teaches it, cheapest first.
  const byTime = new Map<string, { startAt: string; slots: WeeklySlotVM[] }>();
  for (const slot of slots) {
    // Weekly times are already in the family's timezone, so the clock is read as is.
    const startAt = `${dateOfWeekday(search.weekStart, slot.displayWeekday)}T${slot.displayLocalTime}:00Z`;
    const sameTime = byTime.get(startAt)?.slots ?? [];
    byTime.set(startAt, {
      startAt,
      slots: [...sameTime, slot].sort(
        (left, right) => left.firstLessonPriceMinor - right.firstLessonPriceMinor,
      ),
    });
  }
  const today = searchStartOf(new Date(), timezone);
  const weekRange = `${weekDateLabel(search.weekStart, 0)} – ${weekDateLabel(search.weekStart, 6)}`;
  const savings = [
    ...new Map(
      slots.flatMap((slot) => slot.offers ?? []).map((offer) => [offer.offerType, offer]),
    ).values(),
  ];
  return (
    <div className="flex flex-col gap-3">
      {slots.length ? <p>{pricingLine(slots)}</p> : null}
      {savings.length ? (
        <p className="text-sm text-success">{OFFER_COPY.pricesInclude(savings)}</p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <p className="text-sm font-semibold tabular-nums" aria-live="polite">
            {search.weekStart === today ? 'Next 7 days · ' : ''}
            {weekRange}
          </p>
          {busy === 'search' ? (
            <Loader2
              className="ml-1 size-4 animate-spin text-muted-foreground"
              aria-label="Loading times"
            />
          ) : null}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Times are in your timezone ({search.displayTimezone})
      </p>
      <DayTimes
        key={search.weekStart}
        times={[...byTime.values()]}
        timeZone="UTC"
        from={search.weekStart}
        today={today}
        disabled={busy !== null}
        onEarlier={search.weekStart > today ? () => onWeek(-1) : null}
        onLater={() => onWeek(1)}
        timesClassName="grid grid-cols-3 gap-2 sm:grid-cols-4"
        renderTime={(time) => (
          <WeeklySlotButton
            key={time.startAt}
            slot={time.slots[0]!}
            openingCount={time.slots.length}
            pricesVary={time.slots.some(
              (slot) =>
                slot.firstLessonPriceMinor !== time.slots[0]!.firstLessonPriceMinor,
            )}
            selectedTutorName={selectedTutorName}
            timezone={timezone}
            disabled={busy !== null}
            onChoose={onHold}
          />
        )}
        empty={
          <div className="flex flex-col items-start gap-3 rounded-2xl bg-muted/60 p-4 text-sm text-muted-foreground">
            <p>
              {tutorCodeUsed
                ? 'This tutor has no open times in these 7 days.'
                : 'No open times in these 7 days.'}{' '}
              Request this class and our team will find a tutor.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {nextAvailability && nextAvailability.weekStart !== search.weekStart ? (
                <Button
                  size="sm"
                  onClick={() => onNextAvailability(nextAvailability.weekStart)}
                >
                  Next opening: {lessonDateLabel(nextAvailability.startAt, timezone)}
                  <ArrowRight className="size-4" />
                </Button>
              ) : null}
              <Button size="sm" variant="outline" onClick={onRequestClass}>
                Request this class
              </Button>
              {tutorCodeUsed ? (
                <Button variant="outline" size="sm" onClick={onClearTutor}>
                  See other tutors
                </Button>
              ) : null}
            </div>
            {nextAvailabilityLoading ? (
              <p role="status" className="flex items-center gap-2 text-xs">
                <Loader2 className="size-3.5 animate-spin" />
                Finding the next opening…
              </p>
            ) : null}
          </div>
        }
      />
      <div className="flex flex-wrap gap-2">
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
          ? `No ${request.subject} tutor has an opening in these 7 days. `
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

/** The page: centred, with the way back and what this is above the steps. */
function BookingPage({
  heading,
  children,
}: {
  heading: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      {heading}
      {children}
    </div>
  );
}

function BookingHeading({
  orgSlug,
  fromBilling,
  title,
  description,
}: {
  orgSlug: string;
  fromBilling: boolean;
  title: string;
  description: string;
}) {
  return (
    <div className="px-1">
      <Link
        href={fromBilling ? `/${orgSlug}/billing` : `/${orgSlug}`}
        className="inline-flex items-center gap-1.5 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {fromBilling ? 'Billing' : 'Home'}
      </Link>
      <h2 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
      <p className="mt-1 text-muted-foreground">{description}</p>
    </div>
  );
}

/**
 * One step of the booking. Only the current one is open; a finished step is a small
 * answer above it, with Change to reopen it, and later ones wait unseen.
 */
function BookingStep({
  step,
  name,
  title,
  status,
  summary,
  onChange,
  children,
}: {
  step: BookingStepKey;
  /** What Change changes, as in "Change student". */
  name: string;
  title: string;
  status: BookingStepStatus;
  summary: string | null;
  onChange?: () => void;
  children: React.ReactNode;
}) {
  const id = BOOKING_STEP_IDS[step];
  if (status === 'upcoming') return null;
  if (status === 'done')
    return (
      <li className="inline-flex h-10 max-w-full min-w-0 items-center gap-2 rounded-full bg-card pr-1.5 pl-3.5 text-sm shadow-soft">
        <Check className="size-4 shrink-0 text-primary" aria-hidden />
        <span className="truncate font-medium">{summary}</span>
        {onChange ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2.5 text-muted-foreground"
            aria-label={`Change ${name}`}
            onClick={onChange}
          >
            Change
          </Button>
        ) : (
          <span className="w-1" />
        )}
      </li>
    );
  return (
    <li className="mt-2 basis-full">
      <section
        id={id}
        tabIndex={-1}
        aria-labelledby={`${id}-title`}
        aria-current="step"
        className={cn(BOOKING_CARD, 'scroll-mt-6 animate-in duration-200 fade-in-0')}
      >
        <h3 id={`${id}-title`} className="mb-5 text-xl font-semibold tracking-tight">
          {title}
        </h3>
        {children}
      </section>
    </li>
  );
}

/** What a lesson costs and how paying works, before a time is chosen. */
function pricingLine(slots: WeeklySlotVM[]) {
  // A free first lesson is priced at zero, so the usual price is the highest quoted.
  const prices = slots.map((slot) =>
    Math.max(slot.firstLessonPriceMinor, ...slot.lessons.map((row) => row.priceMinor)),
  );
  const lowest = Math.min(...prices);
  const price = `${prices.some((row) => row !== lowest) ? 'From ' : ''}${formatMinor(
    lowest,
    slots[0]!.currency,
  )} a lesson`;
  const lengths = new Set(slots.map((slot) => slot.durationMinutes));
  const options = new Set(slots.map((slot) => slot.paymentOption));
  return [
    price,
    lengths.size === 1 ? `${slots[0]!.durationMinutes} minutes` : null,
    options.size > 1
      ? null
      : options.has('pay_after')
        ? 'pay monthly, after your lessons'
        : 'pay ahead with lesson credit',
  ]
    .filter(Boolean)
    .join(' · ');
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
