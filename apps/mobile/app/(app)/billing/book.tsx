import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react-native';
import {
  AUTOPAY_CONSENT_TEXT,
  classRequestSubjectFields,
  LATE_CANCEL_ALLOWANCE_COPY,
  LESSON_CREDIT_SAFETY_COPY,
  OFFER_COPY,
  optionsForCountry,
  isTutorLinkCode,
  unavailableCurrencyMessage,
  type BookingHoldVM,
  type BookingOptionsVM,
  type WeeklySlotSearchVM,
  type WeeklySlotVM,
} from '@iconicedu/shared-types';
import { dateOfWeekday } from '@iconicedu/utils';
import { asksForCard, BookingCardOffer } from '@/components/billing/booking-card-offer';
import { DayTimes, TimeChip } from '@/components/lessons/day-times';
import { AddChildSheet } from '@/components/billing/add-child-sheet';
import { BookingSkeleton } from '@/components/skeletons';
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
  setLearnerGrade,
  startBookingCheckout,
  startFamilyCardSetup,
} from '@/lib/api/billing';
import { ApiError } from '@/lib/api/http-client';
import { submitClassRequest } from '@/lib/api/queries';
import {
  addWeeks,
  formatMinor,
  operationKey,
  webReturnPath,
  searchStartOf,
  weeklyLabel,
} from '@/lib/billing/billing-format';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { openCheckout } from '@/lib/billing/open-checkout';
import { useFamilyView } from '@/providers/family-view-provider';
import { useTheme } from '@/providers/theme-provider';

const GRADE_OPTIONS = optionsForCountry('global');
/** How far ahead empty days look for the next opening (same as web). */
const WEEKS_AHEAD = 16;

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
 * Book a class on mobile (TASK-003 to TASK-007): choose the learner and
 * subject, pick a weekly time, then either pay for the first credit in the
 * browser (DEP-005) or accept the pay-after terms.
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
  const s = useMemo(() => makeBillingStyles(colors), [colors]);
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
  // The empty week "Find times" started from, when a later week is shown instead.
  /** The first later opening, looked for while these 7 days are empty. */
  const [nextOpening, setNextOpening] = useState<{ week: string; startAt: string }>();
  const [hold, setHold] = useState<BookingHoldVM>();
  const [addingChild, setAddingChild] = useState(false);
  // The time a hold was made for, and the one that stopped being available
  // (taken, repriced or no longer giving the tutor notice), for TASK-018.
  const [heldSlot, setHeldSlot] = useState<WeeklySlotVM>();
  const [previousSlot, setPreviousSlot] = useState<WeeklySlotVM>();
  const [checkoutOpened, setCheckoutOpened] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [autopay, setAutopay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  // A class nobody can book yet: the family asks the team for it from here.
  const [request, setRequest] = useState<{
    subject: string;
    reason: 'no_tutor' | 'no_openings' | 'other';
  }>();
  const [otherSubject, setOtherSubject] = useState('');
  const [requestGoals, setRequestGoals] = useState('');
  const [requestNotes, setRequestNotes] = useState('');
  const [sentRequest, setSentRequest] = useState<{
    channelId: string;
    subject: string;
  }>();

  // ADR-040 §9: booking starts on a student: the only child, or the first of
  // several. A guardian can still choose another.
  const learnerId = selectedLearnerId ?? options.data?.learners[0]?.learnerProfileId;
  // With one child the learner is settled; "Change" shows the choices again.
  const [choosingLearner, setChoosingLearner] = useState(false);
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
    ((checkoutOpened && hold.status === 'held') ||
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
    const poll = async () => {
      try {
        const next = await fetchBookingHold(orgId, polledHoldId);
        if (!active) return;
        setHold((current) => (current?.holdId === polledHoldId ? next : current));
      } catch {
        // The next poll retries a transient failure.
      }
      if (active) timer = setTimeout(() => void poll(), 3000);
    };
    timer = setTimeout(() => void poll(), 3000);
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

  const lookAheadRequest = useRef(0);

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
    if (!learnerId || !subjectId) return;
    lookAheadRequest.current += 1;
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
      result = await readWeek(week, learnerId, subjectId, code);
    }
    if (currentSelection.current !== expected) return;
    setSlots(result);
    if (result.status !== 'ready' || result.slots.length) return;
    // These 7 days can be read, and the class requested, while this looks ahead.
    void findNextOpening(week, learnerId, subjectId, code, expected).catch(
      () => undefined,
    );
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

  const startRequest = (
    subject: string,
    reason: 'no_tutor' | 'no_openings' | 'other',
  ) => {
    if (reason !== 'no_openings') {
      setSubjectId(undefined);
      setSlots(undefined);
    }
    setOtherSubject('');
    setRequestGoals('');
    setRequestNotes('');
    setRequest({ subject, reason });
  };
  const sendRequest = () =>
    act(async () => {
      if (!request || !learnerId) return;
      const subject = request.reason === 'other' ? otherSubject.trim() : request.subject;
      const sent = await submitClassRequest({
        requestIntent: 'ongoing-tutoring',
        studentProfileIds: [learnerId],
        ...classRequestSubjectFields(subject),
        learningGoals: requestGoals.trim(),
        specialRequirements: requestNotes.trim() || null,
      });
      setRequest(undefined);
      setSentRequest({ channelId: sent.channelId, subject });
    }, 'Could not send the request. Try again.');

  /** Drops a hold that no longer stands and shows fresh times; choices stay. */
  const recover = async (lost: WeeklySlotVM | undefined) => {
    if (hold?.status === 'held')
      await releaseBookingHold(orgId, hold.holdId).catch(() => undefined);
    setHold(undefined);
    setHeldSlot(undefined);
    setCheckoutOpened(false);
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

  const holdSlot = (slot: WeeklySlotVM) =>
    act(
      async () => {
        if (!learnerId || !subjectId || !slot.lessons[0]) return;
        setTermsAccepted(false);
        setCheckoutOpened(false);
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
          }),
        );
        setHeldSlot(slot);
        setPreviousSlot(undefined);
      },
      'That time was just taken. Choose another.',
      () => recover(slot),
    );

  /**
   * The booking already stands, so a card or autopay problem is only reported.
   * Stripe's card page opens in the browser, like payment.
   */
  const finishBooking = async (confirmed: BookingHoldVM, withCard: boolean) => {
    const offer = hold?.cardOffer;
    try {
      if (offer && !offer.savedCard && withCard && orgSlug) {
        const start = await startFamilyCardSetup(orgId, offer.familyId, {
          currency: confirmed.currency,
          returnPath: `${webReturnPath(orgSlug, 'book')}?hold=${encodeURIComponent(confirmed.holdId)}`,
          ...(autopay ? { autopayConsentText: AUTOPAY_CONSENT_TEXT } : {}),
          ui: 'in_page',
        });
        await openCheckout(orgId, start, { purpose: 'card' });
      } else if (offer?.savedCard && !offer.autopay && autopay) {
        await setFamilyAutopay(orgId, offer.familyId, {
          currency: confirmed.currency,
          enabled: true,
          consentText: AUTOPAY_CONSENT_TEXT,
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
          ...(autopay && hold.cardOffer && !hold.cardOffer.autopay
            ? { autopayConsentText: AUTOPAY_CONSENT_TEXT }
            : {}),
          ui: 'in_page',
        });
        await openCheckout(orgId, start);
        setCheckoutOpened(true);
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

  const checkAgain = () =>
    act(async () => {
      if (hold) setHold(await fetchBookingHold(orgId, hold.holdId));
    }, 'Could not check the booking.');

  const leaveHold = () =>
    act(async () => {
      if (hold?.status === 'held') await releaseBookingHold(orgId, hold.holdId);
      setHold(undefined);
      setHeldSlot(undefined);
      setPreviousSlot(undefined);
      setCheckoutOpened(false);
    }, 'Could not release the time.');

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

  const dueTodayMinor =
    hold?.paymentOption === 'lesson_credit'
      ? (selectedPurchase?.chargeTodayMinor ?? 0)
      : 0;
  const addCard = Boolean(hold && orgSlug && asksForCard(hold, dueTodayMinor));
  const cardOffer = hold ? (
    <BookingCardOffer
      hold={hold}
      dueTodayMinor={dueTodayMinor}
      autopay={autopay}
      disabled={busy}
      onAutopayChange={setAutopay}
      s={s}
    />
  ) : null;
  const bookWithoutCard = (blocked: boolean, onPress: () => void) =>
    addCard ? (
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ disabled: blocked }}
        disabled={blocked}
        onPress={onPress}
        style={[s.secondaryButton, blocked && s.disabled]}
      >
        <Text style={s.secondaryButtonText}>Book without a card</Text>
      </TouchableOpacity>
    ) : null;

  // The family lands in the new classroom as soon as it is ready.
  const readyChannelId =
    hold?.status === 'confirmed' && hold.classroom?.status === 'ready'
      ? (hold.classroom.channelId ?? null)
      : null;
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
      <ScrollView contentContainerStyle={s.scroll}>
        {fromSignup && !hold && (
          <TouchableOpacity
            accessibilityRole="button"
            onPress={goHome}
            style={s.secondaryButton}
          >
            <Text style={s.secondaryButtonText}>Skip for now</Text>
          </TouchableOpacity>
        )}
        {(families.isPending || options.isPending) && families.data !== null && (
          <BookingSkeleton />
        )}
        {(isViewingAsChild || families.data === null) && (
          <Text style={s.body}>Booking is not available for your organization yet.</Text>
        )}
        {options.isError && families.data !== null && (
          <Text accessibilityRole="alert" style={s.error}>
            Could not load booking options.
          </Text>
        )}
        {problem ? (
          <Text accessibilityRole="alert" style={s.error}>
            {problem}
          </Text>
        ) : null}

        {sentRequest ? (
          <View style={s.card} testID="booking-request-sent">
            <Text style={s.title}>Request sent</Text>
            <Text style={s.body}>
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
        ) : hold ? (
          <View style={s.card}>
            <Text style={s.title}>
              {hold.status === 'confirmed'
                ? 'Booked'
                : hold.status === 'held'
                  ? 'Time held for you'
                  : 'This hold has ended'}
            </Text>
            <Text style={s.muted}>
              {hold.lessons.length} lesson(s) quoted · first{' '}
              {new Date(hold.lessons[0]?.startAt ?? hold.expiresAt).toLocaleString()}
            </Text>
            {hold.offers?.length ? (
              <View style={s.offerNote}>
                {hold.offers.map((offer) => (
                  <Text key={offer.offerType} style={s.title}>
                    {OFFER_COPY.applied(offer)}
                  </Text>
                ))}
                <Text style={s.muted}>{OFFER_COPY.appliedNote}</Text>
              </View>
            ) : null}
            {hold.nextOffer && hold.status !== 'expired' ? (
              <View style={s.offerNote}>
                <Text style={s.title}>{OFFER_COPY.next(hold.nextOffer).title}</Text>
                <Text style={s.muted}>{OFFER_COPY.next(hold.nextOffer).detail}</Text>
                {hold.status === 'confirmed' && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void leaveHold()}
                    style={s.secondaryButton}
                  >
                    <Text style={s.secondaryButtonText}>Book another class</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : null}
            {hold.replacementBooking && (
              <Text style={s.body}>
                Your payment was added as family credit. Choose another time or request a
                refund from Billing.
              </Text>
            )}
            {hold.status === 'held' && (
              <Text style={s.muted}>
                Held until {new Date(hold.expiresAt).toLocaleTimeString()}.
              </Text>
            )}
            {hold.status === 'confirmed' && (
              <>
                <Text style={s.body}>
                  {hold.classroom?.status === 'ready'
                    ? 'Your classroom is ready.'
                    : 'We are setting up your classroom. It appears in Spaces shortly.'}
                </Text>
                {hold.classroom?.channelId && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={s.button}
                    onPress={() =>
                      router.replace({
                        pathname: '/(app)/spaces/[channelId]',
                        params: { channelId: hold.classroom!.channelId! },
                      })
                    }
                  >
                    <Text style={s.buttonText}>Open classroom</Text>
                  </TouchableOpacity>
                )}
                {fromSignup && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={goHome}
                    style={s.secondaryButton}
                  >
                    <Text style={s.secondaryButtonText}>Continue to home</Text>
                  </TouchableOpacity>
                )}
              </>
            )}
            {hold.status === 'held' &&
              hold.paymentOption === 'lesson_credit' &&
              selectedPurchase && (
                <>
                  {hold.lessonCreditTerms && (
                    <View style={s.card}>
                      <Text style={s.title}>{LESSON_CREDIT_SAFETY_COPY.title}</Text>
                      <Text style={s.muted}>{LESSON_CREDIT_SAFETY_COPY.available}</Text>
                      <Text style={s.muted}>
                        {LESSON_CREDIT_SAFETY_COPY.neverExpires}
                      </Text>
                      <Text style={s.muted}>
                        {LESSON_CREDIT_SAFETY_COPY.cancellation(
                          hold.lessonCreditTerms.cancellationCutoffHours,
                        )}
                      </Text>
                      {hold.lessonCreditTerms.lateCancelAllowancePerMonth ? (
                        <Text style={s.muted}>
                          {LATE_CANCEL_ALLOWANCE_COPY.terms(
                            hold.lessonCreditTerms.lateCancelAllowancePerMonth,
                          )}
                        </Text>
                      ) : null}
                      {hold.lessonCreditTerms.lateMovesCount ? (
                        <Text style={s.muted}>
                          {LATE_CANCEL_ALLOWANCE_COPY.moveTerms}
                        </Text>
                      ) : null}
                      <Text style={s.muted}>{LESSON_CREDIT_SAFETY_COPY.refund}</Text>
                      <Text style={s.muted}>{LESSON_CREDIT_SAFETY_COPY.promotion}</Text>
                    </View>
                  )}
                  <Text style={s.body}>
                    {coveredByCredit
                      ? `Nothing to pay today: ${formatMinor(selectedPurchase.availableCreditAppliedMinor, hold.currency)} of your credit covers ${selectedPurchase.lessonCount} lesson(s).`
                      : `Charged today ${formatMinor(selectedPurchase.chargeTodayMinor, hold.currency)} for ${selectedPurchase.lessonCount} lesson(s).`}
                  </Text>
                  {cardOffer}
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityState={{
                      disabled: busy || (!coveredByCredit && !orgSlug),
                    }}
                    disabled={busy || (!coveredByCredit && !orgSlug)}
                    onPress={() => void pay(addCard)}
                    style={[
                      s.button,
                      (busy || (!coveredByCredit && !orgSlug)) && s.disabled,
                    ]}
                  >
                    <Text style={s.buttonText}>
                      {!coveredByCredit
                        ? 'Pay in browser'
                        : addCard
                          ? 'Book using your credit and add a card'
                          : 'Book using your credit'}
                    </Text>
                  </TouchableOpacity>
                  {bookWithoutCard(busy, () => void pay(false))}
                  {!coveredByCredit && (
                    <TouchableOpacity
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void checkAgain()}
                      style={s.secondaryButton}
                    >
                      <Text style={s.secondaryButtonText}>I have paid: check again</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}
            {hold.status === 'held' &&
              hold.paymentOption === 'pay_after' &&
              hold.payAfterTerms && (
                <>
                  <Text style={s.body}>
                    You pay after lessons. The first bill (about{' '}
                    {formatMinor(
                      hold.payAfterTerms.estimate.firstBillEstimateMinor,
                      hold.currency,
                    )}
                    ) is issued {hold.payAfterTerms.estimate.firstBillIssueDate} and due{' '}
                    {hold.payAfterTerms.estimate.firstBillDueDate}. Cancel at least{' '}
                    {hold.payAfterTerms.cancellationCutoffHours} hours ahead to avoid a
                    charge.
                  </Text>
                  {hold.payAfterTerms.lateCancelAllowancePerMonth ? (
                    <Text style={s.muted}>
                      {LATE_CANCEL_ALLOWANCE_COPY.terms(
                        hold.payAfterTerms.lateCancelAllowancePerMonth,
                      )}
                    </Text>
                  ) : null}
                  {hold.payAfterTerms.lateMovesCount ? (
                    <Text style={s.muted}>{LATE_CANCEL_ALLOWANCE_COPY.moveTerms}</Text>
                  ) : null}
                  <TouchableOpacity
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: termsAccepted }}
                    onPress={() => setTermsAccepted((value) => !value)}
                    style={[s.chip, termsAccepted && s.chipSelected]}
                  >
                    <Text style={s.chipText}>
                      {termsAccepted ? '✓ ' : ''}I agree to the pay-after terms
                    </Text>
                  </TouchableOpacity>
                  {cardOffer}
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityState={{ disabled: busy || !termsAccepted }}
                    disabled={busy || !termsAccepted}
                    onPress={() => void confirmPayAfter(addCard)}
                    style={[s.button, (busy || !termsAccepted) && s.disabled]}
                  >
                    <Text style={s.buttonText}>
                      {addCard ? 'Add card and book' : 'Confirm booking'}
                    </Text>
                  </TouchableOpacity>
                  {bookWithoutCard(
                    busy || !termsAccepted,
                    () => void confirmPayAfter(false),
                  )}
                </>
              )}
            {hold.status !== 'confirmed' && (
              <TouchableOpacity
                accessibilityRole="button"
                disabled={busy}
                onPress={() =>
                  void (hold.replacementBooking
                    ? act(() => recover(heldSlot), 'Could not find times. Try again.')
                    : leaveHold())
                }
                style={s.secondaryButton}
              >
                <Text style={s.secondaryButtonText}>Choose another time</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          !isViewingAsChild &&
          options.data && (
            <>
              {options.data.learners.length === 0 && (
                <Text style={s.body}>
                  Add a child to book a class for them. Only a guardian who manages
                  billing can book.
                </Text>
              )}
              <Text style={s.sectionLabel}>Subject</Text>
              <View style={s.chips}>
                {options.data.subjects.map((subject) => (
                  <TouchableOpacity
                    key={subject.subjectId}
                    accessibilityRole="button"
                    accessibilityState={{ selected: subject.subjectId === subjectId }}
                    onPress={() => {
                      setSubjectId(subject.subjectId);
                      setChosenTutorId(undefined);
                      setSlots(undefined);
                      setRequest(undefined);
                    }}
                    style={[s.chip, subject.subjectId === subjectId && s.chipSelected]}
                  >
                    <Text style={s.chipText}>{subject.name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {options.data.unavailableCurrency ? (
                // ADR-043 §3: until the family's currency is settled, every subject is
                // a request.
                <Text style={s.body}>
                  {unavailableCurrencyMessage(options.data.unavailableCurrency)}
                </Text>
              ) : (
                <>
                  {!options.data.subjects.length && (
                    <Text style={s.body}>
                      No subjects have tutors to book yet. Request one below and our team
                      will find a tutor.
                    </Text>
                  )}
                  <Text style={s.sectionLabel}>Need another subject?</Text>
                  <Text style={s.muted}>
                    No tutor teaches these yet. Request one and our team will find a
                    tutor.
                  </Text>
                </>
              )}
              <View style={s.chips}>
                {[
                  ...(options.data.requestableSubjects ?? []).map((item) => ({
                    key: item.subjectId,
                    name: item.name,
                    reason: 'no_tutor' as const,
                  })),
                  { key: 'other', name: 'Something else', reason: 'other' as const },
                ].map((item) => {
                  const selected =
                    request?.reason === item.reason &&
                    (item.reason === 'other' || request.subject === item.name);
                  return (
                    <TouchableOpacity
                      key={item.key}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() =>
                        startRequest(
                          item.reason === 'other' ? '' : item.name,
                          item.reason,
                        )
                      }
                      style={[s.chip, selected && s.chipSelected]}
                    >
                      <Text style={s.chipText}>{item.name}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <Text style={s.sectionLabel}>Learner</Text>
              <AddChildSheet
                visible={addingChild}
                onClose={() => setAddingChild(false)}
                onCreated={(child) => {
                  setAddingChild(false);
                  void options.refetch().then(() => {
                    setLearnerId(child.learnerProfileId);
                    setChosenTutorId(undefined);
                    setSlots(undefined);
                  });
                }}
              />
              {options.data.learners.length === 1 && !choosingLearner ? (
                <View style={s.chips}>
                  <View style={[s.chip, s.chipSelected]}>
                    <Text style={s.chipText}>
                      {options.data.learners[0]!.displayName ?? 'Learner'}
                    </Text>
                  </View>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Change the learner"
                    onPress={() => setChoosingLearner(true)}
                    style={s.chip}
                  >
                    <Text style={s.chipText}>Change</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={s.chips}>
                  {options.data.learners.map((item) => (
                    <TouchableOpacity
                      key={item.learnerProfileId}
                      accessibilityRole="button"
                      accessibilityState={{
                        selected: item.learnerProfileId === learnerId,
                      }}
                      onPress={() => {
                        setLearnerId(item.learnerProfileId);
                        setChosenTutorId(undefined);
                        setSlots(undefined);
                      }}
                      style={[
                        s.chip,
                        item.learnerProfileId === learnerId && s.chipSelected,
                      ]}
                    >
                      <Text style={s.chipText}>{item.displayName ?? 'Learner'}</Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => setAddingChild(true)}
                    style={s.chip}
                  >
                    <Text style={s.chipText}>+ Add a child</Text>
                  </TouchableOpacity>
                </View>
              )}
              {options.data.familyOffer && (
                <Text style={s.muted}>{OFFER_COPY.family(options.data.familyOffer)}</Text>
              )}
              {learner?.gradeRequired && (
                <>
                  <Text style={s.body}>
                    Which grade is {learner.displayName ?? 'the learner'} in?
                  </Text>
                  <View style={s.chips}>
                    {GRADE_OPTIONS.map((grade) => (
                      <TouchableOpacity
                        key={grade.value}
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => void chooseGrade(grade.value)}
                        style={s.chip}
                      >
                        <Text style={s.chipText}>{grade.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              )}
              {tutorChoices.length > 1 && (
                <>
                  <Text style={s.sectionLabel}>Teacher</Text>
                  <View style={s.chips}>
                    {[
                      { tutorProfileId: undefined, displayName: 'Any teacher' },
                      ...tutorChoices,
                    ].map((choice) => (
                      <TouchableOpacity
                        key={choice.tutorProfileId ?? 'any'}
                        accessibilityRole="button"
                        accessibilityState={{
                          selected: choice.tutorProfileId === chosenTutorId,
                        }}
                        onPress={() => {
                          setChosenTutorId(choice.tutorProfileId);
                          setLinkCode(undefined);
                          setSlots(undefined);
                        }}
                        style={[
                          s.chip,
                          choice.tutorProfileId === chosenTutorId && s.chipSelected,
                        ]}
                      >
                        <Text style={s.chipText}>{choice.displayName}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              )}
              {request && (
                <View style={s.card} testID="booking-class-request">
                  <Text style={s.title}>
                    {request.subject ? `Request ${request.subject}` : 'Request a class'}
                  </Text>
                  <Text style={s.body}>
                    {request.reason === 'no_openings'
                      ? `No ${request.subject} tutor has an opening in the next few months. `
                      : ''}
                    Tell us what {learner?.displayName ?? 'your learner'} needs and our
                    team will find a tutor. You will get a reply in a Class Requests
                    conversation; nothing is booked or charged.
                  </Text>
                  {!learnerId && (
                    <Text style={s.muted}>Choose the learner above first.</Text>
                  )}
                  {request.reason === 'other' && (
                    <TextInput
                      accessibilityLabel="Which subject?"
                      placeholder="Which subject?"
                      value={otherSubject}
                      maxLength={80}
                      onChangeText={setOtherSubject}
                      style={s.input}
                    />
                  )}
                  <TextInput
                    accessibilityLabel="What would you like help with? (optional)"
                    placeholder="What would you like help with? (optional)"
                    value={requestGoals}
                    maxLength={2000}
                    multiline
                    onChangeText={setRequestGoals}
                    style={s.input}
                  />
                  <TextInput
                    accessibilityLabel="Anything else we should know? (optional)"
                    placeholder="Anything else we should know? (optional)"
                    value={requestNotes}
                    maxLength={2000}
                    multiline
                    onChangeText={setRequestNotes}
                    style={s.input}
                  />
                  {(() => {
                    const blocked =
                      busy ||
                      !learnerId ||
                      (request.reason === 'other' && !otherSubject.trim());
                    return (
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityState={{ disabled: blocked }}
                        disabled={blocked}
                        onPress={() => void sendRequest()}
                        style={[s.button, blocked && s.disabled]}
                      >
                        <Text style={s.buttonText}>Send request</Text>
                      </TouchableOpacity>
                    );
                  })()}
                  <TouchableOpacity
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => setRequest(undefined)}
                    style={s.secondaryButton}
                  >
                    <Text style={s.secondaryButtonText}>Cancel request</Text>
                  </TouchableOpacity>
                </View>
              )}
              {!request && (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{
                    disabled:
                      busy || !learnerId || !subjectId || Boolean(learner?.gradeRequired),
                  }}
                  disabled={
                    busy || !learnerId || !subjectId || Boolean(learner?.gradeRequired)
                  }
                  onPress={() => void find(searchStartOf(new Date()))}
                  style={[
                    s.button,
                    (busy || !learnerId || !subjectId || learner?.gradeRequired) &&
                      s.disabled,
                  ]}
                >
                  <Text style={s.buttonText}>Find times</Text>
                </TouchableOpacity>
              )}

              {!request && slots?.status === 'not_offered' && (
                <>
                  <Text style={s.body}>
                    This subject is not open for booking right now. Request it and our
                    team will find a tutor.
                  </Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() =>
                      startRequest(
                        options.data?.subjects.find(
                          (item) => item.subjectId === subjectId,
                        )?.name ?? '',
                        'no_openings',
                      )
                    }
                    style={s.secondaryButton}
                  >
                    <Text style={s.secondaryButtonText}>Request this class</Text>
                  </TouchableOpacity>
                </>
              )}
              {slots?.status === 'grade_required' && (
                <Text style={s.body}>Add the learner&apos;s grade first.</Text>
              )}
              {!request && slots?.status === 'ready' && (
                <>
                  {previousSlot && (
                    <View style={s.card} testID="booking-time-changed">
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
                  {(() => {
                    const savings = [
                      ...new Map(
                        slots.slots
                          .flatMap((slot) => slot.offers ?? [])
                          .map((offer) => [offer.offerType, offer]),
                      ).values(),
                    ];
                    return savings.length ? (
                      <View style={s.offerNote}>
                        <Text style={s.body}>{OFFER_COPY.pricesInclude(savings)}</Text>
                      </View>
                    ) : null;
                  })()}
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
                      <View style={s.card}>
                        <Text style={s.body}>
                          No times are free in these 7 days. Request this class and our
                          team will find a tutor.
                        </Text>
                        <TouchableOpacity
                          accessibilityRole="button"
                          onPress={() =>
                            startRequest(
                              options.data?.subjects.find(
                                (item) => item.subjectId === subjectId,
                              )?.name ?? '',
                              'no_openings',
                            )
                          }
                          style={s.button}
                        >
                          <Text style={s.buttonText}>Request this class</Text>
                        </TouchableOpacity>
                        {nextOpening ? (
                          <TouchableOpacity
                            accessibilityRole="button"
                            disabled={busy}
                            onPress={() => void find(nextOpening.week)}
                            style={s.secondaryButton}
                          >
                            <Text style={s.secondaryButtonText}>
                              Next opening:{' '}
                              {new Date(nextOpening.startAt).toLocaleDateString(
                                undefined,
                                { weekday: 'short', month: 'short', day: 'numeric' },
                              )}
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    }
                  />
                  {slots.slots.length > 0 && (
                    <Text style={s.muted}>
                      {slots.slots[0]!.durationMinutes}-minute lessons, every week at the
                      time you choose
                      {slots.slots.some((slot) => slot.displayTimeVaries)
                        ? '. Some times shift with daylight saving'
                        : ''}
                      .
                    </Text>
                  )}
                </>
              )}
            </>
          )
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
