import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, UserPlus } from 'lucide-react-native';
import {
  bookingCheckoutCardOffer,
  CHECKOUT_CARD_DEFAULTS,
  checkoutCardPayload,
  classRequestSubjectFields,
  OFFER_COPY,
  optionsForCountry,
  isTutorLinkCode,
  unavailableCurrencyMessage,
  type BookingHoldVM,
  type BookingOptionsVM,
  type FirstCreditPurchaseOption,
  type WeeklySlotSearchVM,
  type WeeklySlotVM,
} from '@iconicedu/shared-types';
import { dateOfWeekday } from '@iconicedu/utils';
import {
  BookingRequestForm,
  type BookingRequest,
} from '@/components/billing/booking-request-form';
import {
  BookingConfirmed,
  BookingEnded,
  BookingReview,
  ConfirmingPayment,
  type BookingPayment,
} from '@/components/billing/booking-review';
import {
  ChoicePill,
  DoneStep,
  OpenStep,
  RadioMark,
} from '@/components/billing/booking-steps';
import { DayTimes, TimeChip } from '@/components/lessons/day-times';
import { AddChildSheet } from '@/components/billing/add-child-sheet';
import {
  BookingSkeleton,
  NextOpeningSkeleton,
  WeeklyTimesSkeleton,
} from '@/components/skeletons';
import { useBillingFamilies } from '@/hooks/use-billing-families';
import {
  acceptPayAfter,
  confirmBookingWithCredit,
  createBookingHold,
  fetchBookableTutors,
  fetchBookingHold,
  fetchBookingOptions,
  releaseBookingHold,
  searchBookingSlots,
  setFamilyAutopay,
  setFamilyAutoReload,
  setLearnerGrade,
  startBookingCheckout,
  startFamilyCardSetup,
} from '@/lib/api/billing';
import { ApiError } from '@/lib/api/http-client';
import { submitClassRequest } from '@/lib/api/queries';
import {
  addWeeks,
  everyWeekLabel,
  formatMinor,
  lessonDateLabel,
  operationKey,
  webReturnPath,
  searchStartOf,
  weeklyLabel,
} from '@/lib/billing/billing-format';
import { makeBookingStyles } from '@/lib/billing/booking-screen-styles';
import { openCheckout } from '@/lib/billing/open-checkout';
import { useFamilyView } from '@/providers/family-view-provider';
import { useTheme } from '@/providers/theme-provider';

const GRADE_OPTIONS = optionsForCountry('global');
/** How far ahead empty days look for the next opening (same as web). */
const WEEKS_AHEAD = 16;
/** How often a booking being paid for or set up is read again; slower after a minute. */
const POLL_MS = 3_000;
const SLOW_AFTER_MS = 60_000;

function messageOf(error: unknown, fallback: string) {
  return error instanceof ApiError && error.status < 500 ? error.message : fallback;
}

/** One entry per weekly time, whoever teaches it, with the cheapest tutor first. */
function weeklyTimes({ weekStart, slots }: { weekStart: string; slots: WeeklySlotVM[] }) {
  const byTime = new Map<string, WeeklySlotVM[]>();
  for (const slot of slots) {
    // Already in the family's timezone, so the clock is read as is.
    const startAt = `${dateOfWeekday(weekStart, slot.displayWeekday)}T${slot.displayLocalTime}:00Z`;
    byTime.set(startAt, [...(byTime.get(startAt) ?? []), slot]);
  }
  return [...byTime]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([startAt, sameTime], index) => ({
      startAt,
      index,
      slots: sameTime.sort(
        (left, right) => left.firstLessonPriceMinor - right.firstLessonPriceMinor,
      ),
    }));
}

/**
 * Book a class on mobile (TASK-003 to TASK-007), one step at a time like the web:
 * the learner, the subject, a weekly time, then the review, which either pays for
 * the first credit in the browser (DEP-005) or accepts the pay-after terms.
 */
export default function BookScreen() {
  const router = useRouter();
  // Explore Classes on Home sends a guardian here with the subject they chose.
  // A tutor's invitation link (ADR-032) sends a code that narrows the search to them.
  // A tutor's class offer (ADR-032 §7) opens on the booking it became.
  const {
    from,
    subject: requestedSubjectId,
    tutor: requestedTutorCode,
    hold: requestedHoldId,
  } = useLocalSearchParams<{
    from?: string;
    subject?: string;
    tutor?: string;
    hold?: string;
  }>();
  const fromSignup = from === 'signup';
  const queryClient = useQueryClient();
  const { colors } = useTheme();
  const s = useMemo(() => makeBookingStyles(colors), [colors]);
  const { account, isViewingAsChild } = useFamilyView();
  const orgId = (account?.org_id as string | undefined) ?? '';
  const families = useBillingFamilies(orgId, !isViewingAsChild);
  const orgSlug = families.data?.orgSlug ?? null;
  const displayTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const options = useQuery({
    queryKey: ['booking-options', orgId],
    enabled: Boolean(orgId) && !isViewingAsChild && Boolean(families.data),
    queryFn: () => fetchBookingOptions(orgId),
  });
  const [selectedLearnerId, setLearnerId] = useState<string>();
  const [selectedSubjectId, setSubjectId] = useState<string | undefined>(
    requestedSubjectId,
  );
  // A subject in the link that is not bookable is ignored.
  const subjectId = options.data?.subjects.some(
    (subject) => subject.subjectId === selectedSubjectId,
  )
    ? selectedSubjectId
    : undefined;
  const [chosenTutorId, setChosenTutorId] = useState<string>();
  const [linkCode, setLinkCode] = useState<string | undefined>(() => {
    const code = requestedTutorCode?.toUpperCase();
    return isTutorLinkCode(code) ? code : undefined;
  });
  // The first of the 7 days searched: today, then a week later for each step on.
  const [weekStart, setWeekStart] = useState(() => searchStartOf(new Date()));
  const [slots, setSlots] = useState<WeeklySlotSearchVM>();
  /** The first later opening, looked for while these 7 days are empty. */
  const [nextOpening, setNextOpening] = useState<{ week: string; startAt: string }>();
  // Reading a week's times, and then looking past an empty one.
  const [searching, setSearching] = useState(false);
  const [lookingAhead, setLookingAhead] = useState(false);
  const [hold, setHold] = useState<BookingHoldVM>();
  const [addingChild, setAddingChild] = useState(false);
  // The time a hold was made for, and the one that stopped being available
  // (taken, repriced or no longer giving the tutor notice), for TASK-018.
  const [heldSlot, setHeldSlot] = useState<WeeklySlotVM>();
  const [previousSlot, setPreviousSlot] = useState<WeeklySlotVM>();
  const [payment, setPayment] = useState<BookingPayment>('none');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [cardChoices, setCardChoices] = useState(CHECKOUT_CARD_DEFAULTS);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  // A class nobody can book yet: the family asks the team for it from here.
  const [request, setRequest] = useState<BookingRequest>();
  const [sentRequest, setSentRequest] = useState<{
    channelId: string;
    subject: string;
  }>();

  // Booking starts on an only child. With several nobody is selected, so the
  // guardian always says who the class is for, as on the web.
  const onlyLearner =
    options.data?.learners.length === 1 ? options.data.learners[0] : undefined;
  const learnerId = selectedLearnerId ?? onlyLearner?.learnerProfileId;
  // A finished step the guardian reopened.
  const [editing, setEditing] = useState<'learner' | 'subject'>();
  const learner = options.data?.learners.find(
    (item) => item.learnerProfileId === learnerId,
  );
  // Browse by teacher: who teaches this subject at the learner's grade.
  const tutors = useQuery({
    queryKey: ['booking-tutors', orgId, learnerId, subjectId],
    enabled: Boolean(learnerId && subjectId && learner && !learner.gradeRequired),
    queryFn: () =>
      fetchBookableTutors(orgId, {
        learnerProfileId: learnerId!,
        subjectId: subjectId!,
      }),
  });
  const tutorChoices = tutors.data?.status === 'ready' ? tutors.data.tutors : [];
  const goHome = () => router.replace('/(app)/(tabs)');
  const polledHoldId =
    hold &&
    ((payment !== 'none' && hold.status === 'held') ||
      (hold.status === 'confirmed' && hold.classroom?.status === 'setting_up'))
      ? hold.holdId
      : null;
  // Opened on a booking made elsewhere (a tutor's class offer): show its checkout.
  const openedHold = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!requestedHoldId || !orgId || openedHold.current === requestedHoldId) return;
    openedHold.current = requestedHoldId;
    fetchBookingHold(orgId, requestedHoldId)
      .then(setHold)
      .catch((error: unknown) =>
        setProblem(
          error instanceof ApiError && error.message
            ? error.message
            : 'Could not load the booking.',
        ),
      );
  }, [orgId, requestedHoldId]);
  useEffect(() => {
    if (!polledHoldId || !orgId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const startedAt = Date.now();
    const wait = () => (Date.now() - startedAt < SLOW_AFTER_MS ? POLL_MS : POLL_MS * 5);
    const poll = async () => {
      try {
        const next = await fetchBookingHold(orgId, polledHoldId);
        if (!active) return;
        setHold((current) => (current?.holdId === polledHoldId ? next : current));
      } catch {
        // The next poll retries a transient failure.
      }
      if (active) timer = setTimeout(() => void poll(), wait());
    };
    timer = setTimeout(() => void poll(), POLL_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [orgId, polledHoldId]);

  const act = useCallback(
    async (
      action: () => Promise<void>,
      fallback: string,
      onConflict?: () => Promise<void>,
    ) => {
      setBusy(true);
      setProblem('');
      try {
        await action();
      } catch (error) {
        setProblem(messageOf(error, fallback));
        // 409: the time, its price or the tutor's notice changed (TASK-018).
        if (onConflict && error instanceof ApiError && error.status === 409)
          await onConflict().catch(() => undefined);
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  // A search can take several requests; its result is dropped once the family
  // has chosen another learner, subject or teacher.
  const selection = `${learnerId}:${subjectId}:${chosenTutorId}:${linkCode}`;
  const currentSelection = useRef(selection);
  currentSelection.current = selection;

  // What times were last looked up for, so each selection is searched once.
  const searchedFor = useRef<string | undefined>(undefined);
  const lookAheadRequest = useRef(0);
  const latestSearch = useRef(0);

  /** One week's times, reading past tutors who have none. */
  const readWeek = async (
    week: string,
    learnerProfileId: string,
    subject: string,
    tutorCode: string | undefined,
  ) => {
    let afterTutorProfileId: string | undefined;
    for (;;) {
      const result = await searchBookingSlots(orgId, {
        learnerProfileId,
        subjectId: subject,
        weekStart: week,
        displayTimezone,
        ...(tutorCode ? { tutorCode } : { tutorProfileId: chosenTutorId }),
        afterTutorProfileId,
      });
      if (result.status !== 'ready' || result.slots.length || !result.nextTutorCursor)
        return result;
      afterTutorProfileId = result.nextTutorCursor;
    }
  };

  const search = async (week: string) => {
    const run = ++latestSearch.current;
    setSearching(true);
    try {
      await searchWeek(week);
    } finally {
      if (run === latestSearch.current) setSearching(false);
    }
  };
  const searchWeek = async (week: string) => {
    if (!learnerId || !subjectId) return;
    lookAheadRequest.current += 1;
    searchedFor.current = selection;
    setLookingAhead(false);
    setWeekStart(week);
    setNextOpening(undefined);
    let code = linkCode;
    let expected = selection;
    let result: WeeklySlotSearchVM;
    try {
      result = await readWeek(week, learnerId, subjectId, code);
    } catch (error) {
      // A link that no longer works: show every tutor instead.
      if (!code || !(error instanceof ApiError) || error.status >= 500) throw error;
      code = undefined;
      expected = `${learnerId}:${subjectId}:${chosenTutorId}:undefined`;
      setLinkCode(undefined);
      // Before the re-render, so this search isn't taken for a stale one.
      currentSelection.current = expected;
      searchedFor.current = expected;
      result = await readWeek(week, learnerId, subjectId, code);
    }
    if (currentSelection.current !== expected) return;
    setSlots(result);
    if (result.status !== 'ready' || result.slots.length) return;
    // These 7 days can be read, and the class requested, while this looks ahead.
    setLookingAhead(true);
    const looking = lookAheadRequest.current + 1;
    void findNextOpening(week, learnerId, subjectId, code, expected)
      .catch(() => undefined)
      .finally(() => {
        if (looking === lookAheadRequest.current) setLookingAhead(false);
      });
  };
  const findNextOpening = async (
    week: string,
    learnerProfileId: string,
    subject: string,
    code: string | undefined,
    expected: string,
  ) => {
    const request = ++lookAheadRequest.current;
    for (let offset = 1; offset <= WEEKS_AHEAD; offset += 1) {
      const later = addWeeks(week, offset);
      const future = await readWeek(later, learnerProfileId, subject, code);
      if (currentSelection.current !== expected || request !== lookAheadRequest.current)
        return;
      if (future.status !== 'ready') return;
      const [first] = future.slots
        .flatMap((slot) => slot.lessons[0]?.startAt ?? [])
        .sort();
      if (first) {
        setNextOpening({ week: later, startAt: first });
        return;
      }
    }
  };
  const find = (week: string) => {
    setPreviousSlot(undefined);
    return act(() => search(week), 'Could not find times. Try again.');
  };

  /** Forgets the times shown; the time step looks them up again from today. */
  const resetTimes = () => {
    lookAheadRequest.current += 1;
    searchedFor.current = undefined;
    setLookingAhead(false);
    setSlots(undefined);
    setNextOpening(undefined);
    setPreviousSlot(undefined);
  };
  const chooseLearner = (id: string) => {
    if (id !== learnerId) {
      setLearnerId(id);
      setChosenTutorId(undefined);
      resetTimes();
    }
    setEditing(undefined);
  };
  const chooseSubject = (id: string) => {
    if (id !== subjectId) {
      setSubjectId(id);
      setChosenTutorId(undefined);
      resetTimes();
    }
    setRequest(undefined);
    setEditing(undefined);
  };
  const startRequest = (subject: string, reason: BookingRequest['reason']) => {
    if (reason !== 'no_openings') {
      setSubjectId(undefined);
      resetTimes();
    }
    setRequest({ subject, reason });
    setEditing(undefined);
  };
  const sendRequest = (details: { subject: string; goals: string; notes: string }) =>
    act(async () => {
      if (!learnerId) return;
      const sent = await submitClassRequest({
        requestIntent: 'ongoing-tutoring',
        studentProfileIds: [learnerId],
        ...classRequestSubjectFields(details.subject),
        learningGoals: details.goals,
        specialRequirements: details.notes || null,
      });
      setRequest(undefined);
      setSubjectId(undefined);
      resetTimes();
      setSentRequest({ channelId: sent.channelId, subject: details.subject });
    }, 'Could not send the request. Try again.');

  // One step shows at a time; the review is the hold's.
  const currentStep =
    !learner || learner.gradeRequired || editing === 'learner'
      ? 'learner'
      : (!subjectId && !request) || editing === 'subject'
        ? 'subject'
        : request
          ? 'request'
          : 'time';
  useEffect(() => {
    if (hold || sentRequest || currentStep !== 'time') return;
    if (searchedFor.current === selection) return;
    void find(searchStartOf(new Date()));
    // The selection stands for everything the search reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, hold, selection, sentRequest]);

  const scroller = useRef<ScrollView>(null);
  const shownStep = hold ? hold.status : currentStep;
  useEffect(() => {
    scroller.current?.scrollTo?.({ y: 0, animated: true });
  }, [shownStep]);

  /** Drops a hold that no longer stands and shows fresh times; choices stay. */
  const recover = async (lost: WeeklySlotVM | undefined) => {
    if (hold?.status === 'held')
      await releaseBookingHold(orgId, hold.holdId).catch(() => undefined);
    setHold(undefined);
    setHeldSlot(undefined);
    setPayment('none');
    setPreviousSlot(lost);
    await search(weekStart);
  };

  const chooseGrade = (gradeLevel: string) =>
    act(async () => {
      if (!learnerId) return;
      const refreshed: BookingOptionsVM = await setLearnerGrade(
        orgId,
        learnerId,
        gradeLevel,
      );
      queryClient.setQueryData(['booking-options', orgId], refreshed);
    }, 'Could not save the grade.');

  /** Holds a time; again with another `firstPurchase` when the family changes it. */
  const holdSlot = (slot: WeeklySlotVM, firstPurchase?: FirstCreditPurchaseOption) =>
    act(
      async () => {
        if (!learnerId || !subjectId || !slot.lessons[0]) return;
        if (hold?.status === 'held')
          await releaseBookingHold(orgId, hold.holdId).catch(() => undefined);
        setTermsAccepted(false);
        setPayment('none');
        setHold(
          await createBookingHold(orgId, {
            operationKey: operationKey('hold'),
            learnerProfileId: learnerId,
            subjectId,
            tutorProfileId: slot.tutor.profileId,
            ...(linkCode ? { tutorCode: linkCode } : {}),
            firstLessonAt: slot.lessons[0].startAt,
            quoteVersion: slot.quoteVersion,
            recurrenceWeekday: slot.recurrenceWeekday,
            recurrenceLocalTime: slot.recurrenceLocalTime,
            recurrenceTimezone: slot.recurrenceTimezone,
            ...(firstPurchase ? { firstPurchase } : {}),
          }),
        );
        setHeldSlot(slot);
        setPreviousSlot(undefined);
      },
      'That time was just taken. Choose another.',
      () => recover(slot),
    );

  /**
   * The booking already stands, so a problem with the card or with turning on
   * automatic payments is only reported.
   * Stripe's card page opens in the browser, like payment.
   */
  const finishBooking = async (confirmed: BookingHoldVM, withCard: boolean) => {
    const offer = hold?.cardOffer;
    const { currency } = confirmed;
    const accepted = hold
      ? checkoutCardPayload(bookingCheckoutCardOffer(hold), cardChoices, currency)
      : {};
    try {
      if (offer && !offer.savedCard && withCard && orgSlug) {
        const start = await startFamilyCardSetup(orgId, offer.familyId, {
          currency,
          returnPath: `${webReturnPath(orgSlug, 'book')}?hold=${encodeURIComponent(confirmed.holdId)}`,
          ...accepted,
          ui: 'in_page',
        });
        await openCheckout(orgId, start, { purpose: 'card' });
      } else if (offer?.savedCard) {
        if (accepted.autopayConsentText)
          await setFamilyAutopay(orgId, offer.familyId, {
            currency,
            enabled: true,
            consentText: accepted.autopayConsentText,
          });
        if (accepted.autoReload)
          await setFamilyAutoReload(orgId, offer.familyId, {
            currency,
            enabled: true,
            atCheckout: true,
            ...accepted.autoReload,
          });
      }
    } catch {
      setProblem(
        'Your class is booked, but we could not set up your card. You can do it in Billing.',
      );
    }
    setHold(confirmed);
  };

  const pay = (withCard: boolean) =>
    act(
      async () => {
        if (!hold) return;
        if (coveredByCredit) {
          await finishBooking(
            await confirmBookingWithCredit(orgId, hold.holdId),
            withCard,
          );
          return;
        }
        if (!orgSlug) return;
        const start = await startBookingCheckout(orgId, hold.holdId, {
          quoteVersion: hold.quoteVersion,
          returnPath: `${webReturnPath(orgSlug, 'book')}${fromSignup ? '?from=signup' : ''}`,
          ...checkoutCardPayload(
            bookingCheckoutCardOffer(hold),
            cardChoices,
            hold.currency,
          ),
          ui: 'in_page',
        });
        const paid = await openCheckout(orgId, start);
        if (paid?.state === 'failed')
          setProblem("The payment didn't go through. Nothing was charged.");
        else if (paid?.state === 'expired')
          setProblem('That payment page closed. Your time is still held.');
        else setPayment(paid ? 'paid' : 'checking');
        setHold(await fetchBookingHold(orgId, hold.holdId));
      },
      'Could not start the payment. Try again.',
      () => recover(heldSlot),
    );

  const confirmPayAfter = (withCard: boolean) =>
    act(
      async () => {
        if (!hold?.payAfterTerms) return;
        await finishBooking(
          await acceptPayAfter(orgId, hold.holdId, hold.payAfterTerms.version),
          withCard,
        );
      },
      'Could not confirm the booking.',
      () => recover(heldSlot),
    );

  /** Lets the time go and shows fresh ones; what was chosen before it stays. */
  const leaveHold = () =>
    act(async () => {
      const rebook = hold?.replacementBooking ?? hold?.approvedRebooking;
      if (hold?.status === 'held') await releaseBookingHold(orgId, hold.holdId);
      if (rebook) {
        setLearnerId(rebook.learnerProfileId);
        setSubjectId(rebook.subjectId);
      }
      resetTimes();
      setHold(undefined);
      setHeldSlot(undefined);
      setPayment('none');
    }, 'Could not release the time.');
  /** After a booking: the next class for the same child, starting at its subject. */
  const bookAnother = () => {
    setSubjectId(undefined);
    setChosenTutorId(undefined);
    resetTimes();
    setHold(undefined);
    setHeldSlot(undefined);
    setTermsAccepted(false);
    setPayment('none');
  };

  // The same weekly time with the same tutor, if it is still open after a conflict.
  const replacement =
    previousSlot && slots?.status === 'ready'
      ? slots.slots.find(
          (slot) =>
            slot.tutor.profileId === previousSlot.tutor.profileId &&
            slot.weekday === previousSlot.weekday &&
            slot.tutorLocalTime === previousSlot.tutorLocalTime,
        )
      : undefined;

  const selectedPurchase = hold?.firstPurchaseOptions.find(
    (option) => option.option === hold.selectedFirstPurchase,
  );
  const coveredByCredit = selectedPurchase?.chargeTodayMinor === 0;

  const subjectName =
    options.data?.subjects.find((item) => item.subjectId === subjectId)?.name ?? '';
  const savings = [
    ...new Map(
      (slots?.status === 'ready' ? slots.slots : [])
        .flatMap((slot) => slot.offers ?? [])
        .map((offer) => [offer.offerType, offer]),
    ).values(),
  ];

  // The finished steps. While a time is held only the time can change, by letting it go.
  const reviewing = hold?.status === 'held' && heldSlot && payment !== 'paid';
  const locked = busy || Boolean(hold);
  const steps: React.ReactElement[] = [];
  if (!sentRequest && !isViewingAsChild && options.data && (!hold || reviewing)) {
    if (reviewing || currentStep !== 'learner')
      steps.push(
        <DoneStep
          key="learner"
          name="learner"
          summary={learner?.displayName ?? 'Learner'}
          onChange={locked ? undefined : () => setEditing('learner')}
          s={s}
        />,
      );
    if (reviewing || currentStep === 'time' || currentStep === 'request')
      steps.push(
        <DoneStep
          key="subject"
          name="subject"
          summary={
            request ? `${request.subject || 'Another subject'} · request` : subjectName
          }
          onChange={locked ? undefined : () => setEditing('subject')}
          s={s}
        />,
      );
    if (reviewing)
      steps.push(
        <DoneStep
          key="time"
          name="time"
          summary={everyWeekLabel(heldSlot.lessons[0]!.startAt, displayTimezone)}
          onChange={busy ? undefined : () => void leaveHold()}
          s={s}
        />,
      );
  }

  // The family lands in the new classroom as soon as it is ready.
  const readyChannelId =
    hold?.status === 'confirmed' && hold.classroom?.status === 'ready'
      ? (hold.classroom.channelId ?? null)
      : null;
  const openClassroom = (channelId: string) =>
    router.replace({ pathname: '/(app)/spaces/[channelId]', params: { channelId } });
  const openedChannel = useRef<string | null>(null);
  useEffect(() => {
    if (!readyChannelId || openedChannel.current === readyChannelId) return;
    openedChannel.current = readyChannelId;
    router.replace({
      pathname: '/(app)/spaces/[channelId]',
      params: { channelId: readyChannelId },
    });
  }, [readyChannelId, router]);

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <View style={s.nav}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => (fromSignup ? goHome() : router.back())}
          style={s.navBack}
        >
          <ChevronLeft size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={s.navTitle}>Book a class</Text>
      </View>
      <ScrollView
        ref={scroller}
        contentContainerStyle={s.scroll}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {!hold && !sentRequest && options.data && (
          <Text style={[s.muted, { paddingHorizontal: 4 }]}>
            Pick a weekly time with a tutor. It repeats every week until you change it.
          </Text>
        )}
        {(families.isPending || options.isPending) && families.data !== null && (
          <BookingSkeleton />
        )}
        {(isViewingAsChild || families.data === null) && (
          <Text style={s.body}>Booking is not available for your organization yet.</Text>
        )}
        {options.isError && families.data !== null && (
          <View style={s.card}>
            <Text accessibilityRole="alert" style={s.body}>
              Could not load booking options.
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => void options.refetch()}
              style={s.secondaryButton}
            >
              <Text style={s.secondaryButtonText}>Try again</Text>
            </TouchableOpacity>
          </View>
        )}
        {steps.length ? <View style={s.chips}>{steps}</View> : null}
        {problem ? (
          <Text accessibilityRole="alert" style={[s.error, { paddingHorizontal: 4 }]}>
            {problem}
          </Text>
        ) : null}

        {sentRequest ? (
          <View style={s.card} testID="booking-request-sent">
            <Text style={s.stepTitle}>Request sent</Text>
            <Text style={s.muted}>
              Our team will look for a {sentRequest.subject} tutor for{' '}
              {learner?.displayName ?? 'your learner'} and reply in your Class Requests
              conversation. Nothing is booked or charged yet.
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() =>
                router.push({
                  pathname: '/(app)/channel/[channelId]',
                  params: { channelId: sentRequest.channelId },
                })
              }
              style={s.button}
            >
              <Text style={s.buttonText}>Open the conversation</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => setSentRequest(undefined)}
              style={s.secondaryButton}
            >
              <Text style={s.secondaryButtonText}>Book or request another class</Text>
            </TouchableOpacity>
          </View>
        ) : hold?.status === 'confirmed' ? (
          <BookingConfirmed
            hold={hold}
            timezone={displayTimezone}
            busy={busy}
            onOpenClassroom={openClassroom}
            onBookAnother={bookAnother}
            onHome={fromSignup ? goHome : undefined}
            s={s}
          />
        ) : hold?.status === 'held' && payment === 'paid' ? (
          <ConfirmingPayment
            slowAfterMs={SLOW_AFTER_MS}
            onBilling={() => router.replace('/(app)/billing')}
            s={s}
          />
        ) : hold?.status === 'held' ? (
          <BookingReview
            hold={hold}
            slot={heldSlot ?? null}
            timezone={displayTimezone}
            busy={busy}
            canPay={Boolean(orgSlug)}
            payment={payment}
            acceptedTerms={termsAccepted}
            onAcceptTerms={setTermsAccepted}
            cardChoices={cardChoices}
            onCardChoicesChange={setCardChoices}
            onChangePurchase={(option) => heldSlot && void holdSlot(heldSlot, option)}
            onConfirmPayAfter={(withCard) => void confirmPayAfter(withCard)}
            onPay={(withCard) => void pay(withCard)}
            onChooseAnother={() => void leaveHold()}
            s={s}
          />
        ) : hold ? (
          <BookingEnded
            hold={hold}
            busy={busy}
            onChooseAnother={() =>
              void (hold.replacementBooking && heldSlot
                ? act(() => recover(heldSlot), 'Could not find times. Try again.')
                : leaveHold())
            }
            s={s}
          />
        ) : (
          !isViewingAsChild &&
          options.data && (
            <>
              <AddChildSheet
                visible={addingChild}
                onClose={() => setAddingChild(false)}
                onCreated={(child) => {
                  setAddingChild(false);
                  void options
                    .refetch()
                    .then(() => chooseLearner(child.learnerProfileId));
                }}
              />
              {currentStep === 'learner' && (
                <OpenStep title="Who is this class for?" s={s}>
                  {options.data.learners.length === 0 && (
                    <Text style={s.muted}>
                      Add a child to book a class for them. Only a guardian who manages
                      billing can book.
                    </Text>
                  )}
                  <View style={{ gap: 10 }}>
                    {options.data.learners.map((item) => {
                      const selected = item.learnerProfileId === learnerId;
                      const name = item.displayName ?? 'Learner';
                      return (
                        <TouchableOpacity
                          key={item.learnerProfileId}
                          accessibilityRole="radio"
                          accessibilityLabel={name}
                          accessibilityState={{ checked: selected, disabled: busy }}
                          disabled={busy}
                          onPress={() => chooseLearner(item.learnerProfileId)}
                          style={[s.option, selected && s.optionSelected]}
                        >
                          <View style={s.initial}>
                            <Text style={s.initialText}>
                              {name.slice(0, 1).toUpperCase()}
                            </Text>
                          </View>
                          <Text style={[s.optionTitle, s.grow]} numberOfLines={1}>
                            {name}
                          </Text>
                          <RadioMark on={selected} s={s} />
                        </TouchableOpacity>
                      );
                    })}
                    <TouchableOpacity
                      accessibilityRole="button"
                      onPress={() => setAddingChild(true)}
                      style={[s.option, s.optionDashed]}
                    >
                      <View style={s.initial}>
                        <UserPlus size={18} color={colors.primary} />
                      </View>
                      <View style={s.optionBody}>
                        <Text style={s.optionTitle}>Add a child</Text>
                        {options.data.familyOffer ? (
                          <Text style={s.muted}>
                            {OFFER_COPY.family(options.data.familyOffer)}
                          </Text>
                        ) : null}
                      </View>
                    </TouchableOpacity>
                  </View>
                  {learner?.gradeRequired && (
                    <>
                      <Text style={s.title}>
                        Which grade is {learner.displayName ?? 'the learner'} in?
                      </Text>
                      <View style={s.chips}>
                        {GRADE_OPTIONS.map((grade) => (
                          <ChoicePill
                            key={grade.value}
                            label={grade.label}
                            disabled={busy}
                            onPress={() => void chooseGrade(grade.value)}
                            s={s}
                          />
                        ))}
                      </View>
                    </>
                  )}
                </OpenStep>
              )}
              {currentStep === 'subject' && (
                <OpenStep title="What would you like to learn?" s={s}>
                  {options.data.unavailableCurrency ? (
                    // ADR-043 §3: until the family's currency is settled, every subject
                    // is a request.
                    <Text style={s.muted}>
                      {unavailableCurrencyMessage(options.data.unavailableCurrency)}
                    </Text>
                  ) : options.data.subjects.length ? (
                    <View style={s.chips}>
                      {options.data.subjects.map((subject) => (
                        <ChoicePill
                          key={subject.subjectId}
                          label={subject.name}
                          selected={subject.subjectId === subjectId}
                          onPress={() => chooseSubject(subject.subjectId)}
                          s={s}
                        />
                      ))}
                    </View>
                  ) : (
                    <Text style={s.muted}>
                      No subjects have tutors to book yet. Request one below and our team
                      will find a tutor.
                    </Text>
                  )}
                  <View style={s.divider} />
                  <View style={s.group}>
                    <Text style={s.title}>
                      {options.data.unavailableCurrency
                        ? 'Request a class'
                        : 'Need another subject?'}
                    </Text>
                    {options.data.unavailableCurrency ? null : (
                      <Text style={s.muted}>
                        No tutor teaches these yet. Request one and our team will find a
                        tutor.
                      </Text>
                    )}
                  </View>
                  <View style={s.chips}>
                    {(options.data.requestableSubjects ?? []).map((item) => (
                      <ChoicePill
                        key={item.subjectId}
                        label={item.name}
                        dashed
                        onPress={() => startRequest(item.name, 'no_tutor')}
                        s={s}
                      />
                    ))}
                    <ChoicePill
                      label="Something else"
                      dashed
                      onPress={() => startRequest('', 'other')}
                      s={s}
                    />
                  </View>
                </OpenStep>
              )}
              {currentStep === 'request' && request && (
                <BookingRequestForm
                  key={`${request.reason}:${request.subject}`}
                  request={request}
                  learnerName={learner?.displayName ?? 'your learner'}
                  busy={busy}
                  onCancel={() => setRequest(undefined)}
                  onSend={(details) => void sendRequest(details)}
                  s={s}
                />
              )}
              {currentStep === 'time' && (
                <OpenStep title="Pick a weekly time" s={s}>
                  {tutorChoices.length > 1 && (
                    <View style={{ gap: 8 }}>
                      <Text style={s.title}>Teacher</Text>
                      <View style={s.chips}>
                        {[
                          { tutorProfileId: undefined, displayName: 'Any teacher' },
                          ...tutorChoices,
                        ].map((choice) => (
                          <ChoicePill
                            key={choice.tutorProfileId ?? 'any'}
                            label={choice.displayName}
                            selected={choice.tutorProfileId === chosenTutorId}
                            onPress={() => {
                              if (choice.tutorProfileId === chosenTutorId) return;
                              setChosenTutorId(choice.tutorProfileId);
                              setLinkCode(undefined);
                              resetTimes();
                            }}
                            s={s}
                          />
                        ))}
                      </View>
                    </View>
                  )}
                  {(!slots || searching) &&
                    (problem && !busy ? (
                      <TouchableOpacity
                        accessibilityRole="button"
                        onPress={() => void find(weekStart)}
                        style={s.secondaryButton}
                      >
                        <Text style={s.secondaryButtonText}>Try again</Text>
                      </TouchableOpacity>
                    ) : (
                      <WeeklyTimesSkeleton />
                    ))}
                  {!searching && slots?.status === 'not_offered' && (
                    <>
                      <Text style={s.muted}>
                        This subject is not open for booking right now. Request it and our
                        team will find a tutor.
                      </Text>
                      <TouchableOpacity
                        accessibilityRole="button"
                        onPress={() => startRequest(subjectName, 'no_openings')}
                        style={s.button}
                      >
                        <Text style={s.buttonText}>Request this class</Text>
                      </TouchableOpacity>
                    </>
                  )}
                  {!searching && slots?.status === 'grade_required' && (
                    <Text style={s.muted}>Add the learner&apos;s grade first.</Text>
                  )}
                  {!searching && slots?.status === 'ready' && (
                    <>
                      {previousSlot && (
                        <View
                          style={[s.warningNote, { borderRadius: 16, gap: 10 }]}
                          testID="booking-time-changed"
                        >
                          <Text style={s.title}>That time is no longer available</Text>
                          {replacement ? (
                            <>
                              <Text style={s.body}>
                                {weeklyLabel(
                                  replacement.displayWeekday,
                                  replacement.displayLocalTime,
                                )}{' '}
                                with {replacement.tutor.displayName} is still open. It was{' '}
                                {formatMinor(
                                  previousSlot.firstLessonPriceMinor,
                                  previousSlot.currency,
                                )}{' '}
                                a lesson and is now{' '}
                                {formatMinor(
                                  replacement.firstLessonPriceMinor,
                                  replacement.currency,
                                )}
                                , first lesson{' '}
                                {new Date(
                                  replacement.lessons[0]?.startAt ?? '',
                                ).toLocaleDateString()}
                                .
                              </Text>
                              <TouchableOpacity
                                accessibilityRole="button"
                                disabled={busy}
                                onPress={() => void holdSlot(replacement)}
                                style={s.button}
                              >
                                <Text style={s.buttonText}>Choose the updated time</Text>
                              </TouchableOpacity>
                            </>
                          ) : (
                            <Text style={s.body}>Choose another time below.</Text>
                          )}
                        </View>
                      )}
                      {slots.slots.length > 0 && (
                        <Text style={s.muted}>
                          {slots.slots[0]!.durationMinutes}-minute lessons, every week at
                          the time you choose
                          {slots.slots.some((slot) => slot.displayTimeVaries)
                            ? '. Some times shift with daylight saving'
                            : ''}
                          . Times are in your timezone ({displayTimezone}).
                        </Text>
                      )}
                      {savings.length > 0 && (
                        <View style={s.offerNote}>
                          <Text style={s.body}>{OFFER_COPY.pricesInclude(savings)}</Text>
                        </View>
                      )}
                      <DayTimes
                        key={weekStart}
                        times={weeklyTimes(slots)}
                        timeZone="UTC"
                        from={slots.weekStart}
                        today={searchStartOf(new Date())}
                        disabled={busy}
                        onEarlier={
                          weekStart > searchStartOf(new Date())
                            ? () => void find(addWeeks(weekStart, -1))
                            : null
                        }
                        onLater={() => void find(addWeeks(weekStart, 1))}
                        colors={colors}
                        renderTime={({ startAt, slots: [slot, ...others], index }) => {
                          const price = formatMinor(
                            slot!.firstLessonPriceMinor,
                            slot!.currency,
                          );
                          const from = others.some(
                            (other) =>
                              other.firstLessonPriceMinor !== slot!.firstLessonPriceMinor,
                          );
                          return (
                            <TimeChip
                              key={startAt}
                              testID={`booking-slot-${index}`}
                              label={new Date(startAt).toLocaleTimeString('en-US', {
                                hour: 'numeric',
                                minute: '2-digit',
                                timeZone: 'UTC',
                              })}
                              detail={from ? `from ${price}` : price}
                              accessibilityLabel={`${weeklyLabel(
                                slot!.displayWeekday,
                                slot!.displayLocalTime,
                              )}, ${slot!.durationMinutes} minutes, ${from ? 'from ' : ''}${price} a lesson`}
                              disabled={busy}
                              onPress={() => void holdSlot(slot!)}
                              colors={colors}
                            />
                          );
                        }}
                        empty={
                          <View style={{ gap: 12 }}>
                            <Text style={s.muted}>
                              No times are free in these 7 days. Request this class and
                              our team will find a tutor.
                            </Text>
                            {nextOpening ? (
                              <TouchableOpacity
                                accessibilityRole="button"
                                disabled={busy}
                                onPress={() => void find(nextOpening.week)}
                                style={s.button}
                              >
                                <Text style={s.buttonText}>
                                  Next opening:{' '}
                                  {lessonDateLabel(nextOpening.startAt, displayTimezone)}
                                </Text>
                              </TouchableOpacity>
                            ) : lookingAhead ? (
                              <NextOpeningSkeleton />
                            ) : null}
                            <TouchableOpacity
                              accessibilityRole="button"
                              onPress={() => startRequest(subjectName, 'no_openings')}
                              style={s.secondaryButton}
                            >
                              <Text style={s.secondaryButtonText}>
                                Request this class
                              </Text>
                            </TouchableOpacity>
                          </View>
                        }
                      />
                    </>
                  )}
                </OpenStep>
              )}
            </>
          )
        )}
        {fromSignup && !hold && (
          <TouchableOpacity
            accessibilityRole="button"
            onPress={goHome}
            style={s.secondaryButton}
          >
            <Text style={s.secondaryButtonText}>Skip for now</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
