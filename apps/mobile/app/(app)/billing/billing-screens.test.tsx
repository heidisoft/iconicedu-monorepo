import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BillingScreen from './index';
import BookScreen from './book';
import { PAY_AFTER_AGREEMENT } from '@/components/billing/booking-review';
import {
  AUTOPAY_CONSENT_TEXT,
  BILLING_COPY,
  LESSON_CREDIT_SAFETY_COPY,
} from '@iconicedu/shared-types';
import { addWeeks, searchStartOf } from '@/lib/billing/billing-format';

const mockOpenBrowser = jest.fn(async (_url: string) => ({ type: 'dismiss' }));
jest.mock('expo-web-browser', () => ({
  openBrowserAsync: (url: string) => mockOpenBrowser(url),
}));
const mockReplace = jest.fn();
const mockPush = jest.fn();
const mockSubmitClassRequest = jest.fn();
jest.mock('@/lib/api/queries', () => ({
  submitClassRequest: (...args: unknown[]) => mockSubmitClassRequest(...args),
}));
let mockParams: {
  from?: string;
  subject?: string;
  tutor?: string;
  family?: string;
  items?: string;
  classroom?: string;
  hold?: string;
};
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ back: jest.fn(), push: mockPush, replace: mockReplace }),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock(
  'lucide-react-native',
  () => new Proxy({}, { get: (_, name) => name !== '__esModule' && (() => null) }),
);
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: new Proxy({}, { get: () => '#000000' }) }),
}));
jest.mock('@/providers/family-view-provider', () => ({
  useFamilyView: () => ({ account: { org_id: 'org-1' }, isViewingAsChild: false }),
}));

const mockApi = {
  fetchIntroductoryGuarantee: jest.fn(),
  confirmIntroductoryGuarantee: jest.fn(),
  fetchMyBillingFamilies: jest.fn(),
  fetchFamilyBillingSummary: jest.fn(),
  fetchFamilyCreditHistory: jest.fn(),
  quoteFamilyPayAll: jest.fn(),
  startFamilyPayAll: jest.fn(),
  fetchCheckoutState: jest.fn(),
  quoteFamilyItems: jest.fn(),
  startFamilyItemsPayment: jest.fn(),
  fetchBookingOptions: jest.fn(),
  setLearnerGrade: jest.fn(),
  searchBookingSlots: jest.fn(),
  createBookingHold: jest.fn(),
  releaseBookingHold: jest.fn(),
  fetchBookingHold: jest.fn(),
  acceptPayAfter: jest.fn(),
  startFamilyCardSetup: jest.fn(),
  setFamilyAutopay: jest.fn(),
  startBookingCheckout: jest.fn(),
  confirmBookingWithCredit: jest.fn(),
  fetchBookableTutors: jest.fn(),
};
// The class offer card and the Add a child sheet have tests of their own.
jest.mock('@/lib/api/class-offers', () => ({
  fetchFamilyClassOffers: async () => ({ offers: [] }),
}));
jest.mock('@/components/billing/add-child-sheet', () => ({
  AddChildSheet: () => null,
}));
jest.mock('@/lib/api/billing', () => ({
  fetchIntroductoryGuarantee: (...args: unknown[]) =>
    mockApi.fetchIntroductoryGuarantee(...args),
  confirmIntroductoryGuarantee: (...args: unknown[]) =>
    mockApi.confirmIntroductoryGuarantee(...args),
  fetchMyBillingFamilies: (...args: unknown[]) => mockApi.fetchMyBillingFamilies(...args),
  fetchFamilyBillingSummary: (...args: unknown[]) =>
    mockApi.fetchFamilyBillingSummary(...args),
  fetchFamilyCreditHistory: (...args: unknown[]) =>
    mockApi.fetchFamilyCreditHistory(...args),
  quoteFamilyPayAll: (...args: unknown[]) => mockApi.quoteFamilyPayAll(...args),
  startFamilyPayAll: (...args: unknown[]) => mockApi.startFamilyPayAll(...args),
  fetchCheckoutState: (...args: unknown[]) => mockApi.fetchCheckoutState(...args),
  quoteFamilyItems: (...args: unknown[]) => mockApi.quoteFamilyItems(...args),
  startFamilyItemsPayment: (...args: unknown[]) =>
    mockApi.startFamilyItemsPayment(...args),
  fetchBookingOptions: (...args: unknown[]) => mockApi.fetchBookingOptions(...args),
  setLearnerGrade: (...args: unknown[]) => mockApi.setLearnerGrade(...args),
  searchBookingSlots: (...args: unknown[]) => mockApi.searchBookingSlots(...args),
  createBookingHold: (...args: unknown[]) => mockApi.createBookingHold(...args),
  releaseBookingHold: (...args: unknown[]) => mockApi.releaseBookingHold(...args),
  fetchBookingHold: (...args: unknown[]) => mockApi.fetchBookingHold(...args),
  acceptPayAfter: (...args: unknown[]) => mockApi.acceptPayAfter(...args),
  startFamilyCardSetup: (...args: unknown[]) => mockApi.startFamilyCardSetup(...args),
  setFamilyAutopay: (...args: unknown[]) => mockApi.setFamilyAutopay(...args),
  startBookingCheckout: (...args: unknown[]) => mockApi.startBookingCheckout(...args),
  confirmBookingWithCredit: (...args: unknown[]) =>
    mockApi.confirmBookingWithCredit(...args),
  fetchBookableTutors: (...args: unknown[]) => mockApi.fetchBookableTutors(...args),
  fetchFamilyBillingCurrency: async (_orgId: string, familyId: string) => ({
    familyId,
    currency: 'USD',
    academyCurrency: 'USD',
    options: ['USD'],
    blockedBy: [],
    cardRequired: [],
  }),
  setFamilyBillingCurrency: jest.fn(),
}));

const clients: QueryClient[] = [];
function renderWithQuery(element: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(client);
  return render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
}

afterEach(() => {
  while (clients.length) clients.pop()?.clear();
});

const families = {
  families: [{ familyId: 'family-1', displayName: 'Lee', canManageBilling: true }],
  orgSlug: 'iconic-academy',
};

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  mockApi.fetchMyBillingFamilies.mockResolvedValue(families);
  mockApi.fetchBookableTutors.mockResolvedValue({
    status: 'ready',
    tutors: [{ tutorProfileId: 'tutor-1', displayName: 'Sam' }],
  });
});

it('shows credit protections in Billing', async () => {
  mockApi.fetchFamilyBillingSummary.mockResolvedValue({
    classrooms: [
      {
        currency: 'USD',
        paymentOption: 'lesson_credit',
        status: 'active',
        lessonPriceMinor: 4500,
      },
    ],
    accounts: [
      {
        currency: 'USD',
        availableCreditMinor: 5000,
        promoCreditMinor: 4000,
        reservedCreditMinor: 4500,
        totalDueMinor: 0,
        openItems: [],
        documents: [],
        payments: [],
      },
    ],
  });
  renderWithQuery(<BillingScreen />);
  await screen.findByText(BILLING_COPY.paidUp);
  expect(screen.getByText('Enough for about 2 lessons')).toBeTruthy();
  expect(screen.getByText(/can’t be refunded/)).toBeTruthy();
  expect(screen.queryByText(/Credit never expires/)).toBeNull();
  fireEvent.press(screen.getByText('How credit works'));
  expect(screen.getByText(/Credit never expires/)).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Request refund on web' }));
  expect(mockOpenBrowser).toHaveBeenCalledWith(
    expect.stringContaining('/iconic-academy/billing?family=family-1'),
  );
  expect(screen.getByText(/Billing is still experimental/)).toBeTruthy();
});

it('leaves lesson changes and lesson counts to the classroom (ADR-041)', async () => {
  mockApi.fetchFamilyBillingSummary.mockResolvedValue({
    classrooms: [
      {
        enrollmentId: 'enrollment-1',
        classroomId: 'room-1',
        classroomTitle: 'Algebra',
        currency: 'USD',
        paymentOption: 'lesson_credit',
        status: 'active',
      },
    ],
    accounts: [],
  });
  mockApi.fetchIntroductoryGuarantee.mockResolvedValue({ available: false });
  renderWithQuery(<BillingScreen />);
  expect(await screen.findByText(BILLING_COPY.paidUp)).toBeTruthy();
  for (const gone of [/Algebra/, /upcoming lessons/i, /extra lesson/i, /^Lessons$/])
    expect(screen.queryByText(gone)).toBeNull();
});

it('lets new guardians skip booking and finish at Home', () => {
  mockParams = { from: 'signup' };
  renderWithQuery(<BookScreen />);
  fireEvent.press(screen.getByText('Skip for now'));
  expect(mockReplace).toHaveBeenCalledWith('/(app)/(tabs)');
  expect(mockApi.createBookingHold).not.toHaveBeenCalled();
});

it('ends a class after its free lesson only once the guardian confirms', async () => {
  mockApi.fetchFamilyBillingSummary.mockResolvedValue({
    classrooms: [
      { enrollmentId: 'enrollment-1', currency: 'USD', paymentOption: 'lesson_credit' },
    ],
    accounts: [],
  });
  mockApi.fetchIntroductoryGuarantee.mockResolvedValue({
    available: true,
    availableUntil: null,
    refundMinor: 4500,
    currency: 'USD',
  });
  mockApi.confirmIntroductoryGuarantee.mockResolvedValue({
    refundMinor: 4500,
    currency: 'USD',
    refundRequested: true,
  });
  renderWithQuery(<BillingScreen />);
  const end = await screen.findByRole('button', { name: 'End this class' });
  // What needs an answer comes before what is owed (ADR-041).
  const shown = screen
    .getAllByText(/^(End this class|You’re all paid up|History)$/)
    .map((node) => node.props.children);
  expect(shown).toEqual(['End this class', BILLING_COPY.paidUp, 'History']);
  fireEvent.press(end);
  expect(mockApi.confirmIntroductoryGuarantee).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole('button', { name: 'Yes, end this class' }));
  expect(await screen.findByText(/refund request was sent/)).toBeTruthy();
});

it('pays everything owed in the browser and refreshes afterwards', async () => {
  mockApi.fetchFamilyBillingSummary.mockResolvedValue({
    familyId: 'family-1',
    classrooms: [{ paymentOption: 'lesson_credit', currency: 'USD' }],
    onlinePayments: true,
    accounts: [
      {
        currency: 'USD',
        availableCreditMinor: 0,
        promoCreditMinor: 0,
        reservedCreditMinor: 0,
        totalDueMinor: 9000,
        openItems: [
          {
            kind: 'document',
            id: 'doc-1',
            outstandingMinor: 9000,
            dueDate: '2026-12-10',
            description: 'Lessons bill #12',
          },
        ],
        documents: [],
        payments: [],
        savedCard: null,
      },
    ],
  });
  mockApi.quoteFamilyPayAll.mockResolvedValue({ quoteVersion: 'q1', totalMinor: 9000 });
  mockApi.startFamilyPayAll.mockResolvedValue({
    kind: 'redirect',
    url: 'https://checkout.stripe.test/cs_1',
  });

  renderWithQuery(<BillingScreen />);
  expect(await screen.findByText('Lesson credit')).toBeTruthy();
  expect(screen.getByText(BILLING_COPY.toPay('$90.00'))).toBeTruthy();
  fireEvent.press(await screen.findByText('Pay $90.00'));

  await waitFor(() =>
    expect(mockOpenBrowser).toHaveBeenCalledWith('https://checkout.stripe.test/cs_1'),
  );
  expect(mockApi.startFamilyPayAll).toHaveBeenCalledWith('org-1', 'family-1', {
    currency: 'USD',
    quoteVersion: 'q1',
    returnPath: '/iconic-academy/billing',
    ui: 'in_page',
    // Ticked unless the family says otherwise.
    saveCard: true,
    autopayConsentText: AUTOPAY_CONSENT_TEXT,
  });
  await waitFor(() => expect(mockApi.fetchFamilyBillingSummary).toHaveBeenCalledTimes(2));
});

it('pays on IconicEdu’s own page and says when the payment did not go through (ADR-030)', async () => {
  mockApi.fetchFamilyBillingSummary.mockResolvedValue({
    familyId: 'family-1',
    classrooms: [{ paymentOption: 'lesson_credit', currency: 'USD' }],
    onlinePayments: true,
    accounts: [
      {
        currency: 'USD',
        availableCreditMinor: 0,
        promoCreditMinor: 0,
        reservedCreditMinor: 0,
        totalDueMinor: 9000,
        openItems: [
          {
            kind: 'document',
            id: 'doc-1',
            outstandingMinor: 9000,
            dueDate: '2026-12-10',
            description: 'Lessons bill #12',
          },
        ],
        documents: [],
        payments: [],
        savedCard: null,
      },
    ],
  });
  mockApi.quoteFamilyPayAll.mockResolvedValue({ quoteVersion: 'q1', totalMinor: 9000 });
  mockApi.startFamilyPayAll.mockResolvedValue({
    kind: 'in_page',
    sessionId: 'cs_test_1',
    clientSecret: 'cs_test_1_secret_x',
    publishableKey: 'pk_test_platform',
    stripeAccount: 'acct_org',
  });
  mockApi.fetchCheckoutState.mockResolvedValue({
    kind: 'payment',
    state: 'failed',
    bookingOutcome: null,
  });

  renderWithQuery(<BillingScreen />);
  fireEvent.press(await screen.findByText('Pay $90.00'));

  await waitFor(() =>
    expect(mockOpenBrowser).toHaveBeenCalledWith(
      expect.stringMatching(/\/pay#session=cs_test_1&secret=/),
    ),
  );
  expect(mockApi.fetchCheckoutState).toHaveBeenCalledWith('org-1', 'cs_test_1');
  expect(
    await screen.findByText("The payment didn't go through. Nothing was charged."),
  ).toBeTruthy();
});

it('opens on a notice’s family and items and a highlighted classroom with its cost (TASK-022, TASK-025)', async () => {
  mockParams = { family: 'family-2', items: 'doc-2', classroom: 'room-1' };
  mockApi.fetchMyBillingFamilies.mockResolvedValue({
    ...families,
    families: [
      ...families.families,
      { familyId: 'family-2', displayName: 'Park', canManageBilling: true },
    ],
  });
  mockApi.fetchFamilyCreditHistory.mockResolvedValue({ lessons: [], legacyPayments: [] });
  mockApi.fetchFamilyBillingSummary.mockResolvedValue({
    familyId: 'family-2',
    classrooms: [
      {
        enrollmentId: 'enrollment-1',
        classroomId: 'room-1',
        classroomTitle: 'Piano',
        learnerName: 'Leo',
        currency: 'USD',
        paymentOption: 'pay_after',
        status: 'active',
        lessonPriceMinor: 4000,
        openMinor: 16000,
        openDocumentIds: ['doc-1'],
      },
    ],
    onlinePayments: true,
    accounts: [
      {
        currency: 'USD',
        availableCreditMinor: 0,
        promoCreditMinor: 0,
        reservedCreditMinor: 0,
        totalDueMinor: 24000,
        openItems: [
          {
            kind: 'document',
            id: 'doc-1',
            outstandingMinor: 16000,
            dueDate: '2026-12-10',
            description: 'Lessons bill #12',
          },
          {
            kind: 'document',
            id: 'doc-2',
            outstandingMinor: 8000,
            dueDate: '2027-01-01',
            description: 'Top-up #13',
          },
        ],
        documents: [],
        payments: [],
        savedCard: null,
      },
    ],
  });
  mockApi.quoteFamilyItems.mockResolvedValue({ quoteVersion: 'q2', totalMinor: 8000 });
  mockApi.startFamilyItemsPayment.mockResolvedValue({
    kind: 'redirect',
    url: 'https://checkout.stripe.test/cs_2',
  });

  renderWithQuery(<BillingScreen />);
  expect(
    await screen.findByText(
      'Pay after lessons · $40.00 a lesson · $160.00 on open bills',
    ),
  ).toBeTruthy();
  expect(mockApi.fetchFamilyBillingSummary).toHaveBeenCalledWith('org-1', 'family-2');
  expect(screen.getByTestId('billing-classroom-enrollment-1')).toBeTruthy();
  expect(screen.getByText('Pay for this classroom')).toBeTruthy();
  fireEvent.press(screen.getByText('Pay the items from your notice · $80.00'));
  await waitFor(() =>
    expect(mockApi.startFamilyItemsPayment).toHaveBeenCalledWith('org-1', 'family-2', {
      currency: 'USD',
      itemIds: ['doc-2'],
      quoteVersion: 'q2',
      returnPath: '/iconic-academy/billing',
      ui: 'in_page',
      // The terms are on the same card as this button.
      saveCard: true,
      autopayConsentText: AUTOPAY_CONSENT_TEXT,
    }),
  );
});

it('saves a card in the app, then asks for the terms of what it was for', async () => {
  const account = {
    currency: 'USD',
    availableCreditMinor: 0,
    promoCreditMinor: 0,
    reservedCreditMinor: 0,
    totalDueMinor: 0,
    openItems: [],
    documents: [],
    payments: [],
    savedCard: null as unknown,
  };
  const summary = (savedCard: unknown) => ({
    familyId: 'family-1',
    classrooms: [],
    onlinePayments: true,
    accounts: [{ ...account, savedCard }],
  });
  mockApi.fetchFamilyBillingSummary
    .mockResolvedValueOnce(summary(null))
    .mockResolvedValue(
      summary({ id: 'card-1', brand: 'visa', last4: '4242', autopay: false }),
    );
  mockApi.startFamilyCardSetup.mockResolvedValue({
    kind: 'redirect',
    url: 'https://stripe.test/card',
  });
  renderWithQuery(<BillingScreen />);
  fireEvent(await screen.findByLabelText('Autopay for bills'), 'valueChange', true);
  await waitFor(() =>
    expect(mockOpenBrowser).toHaveBeenCalledWith('https://stripe.test/card'),
  );
  expect(mockApi.startFamilyCardSetup).toHaveBeenCalledWith('org-1', 'family-1', {
    currency: 'USD',
    returnPath: '/iconic-academy/billing',
    ui: 'in_page',
  });
  expect(await screen.findByText(/VISA ending 4242/)).toBeTruthy();
  // Saving a card turns nothing on by itself.
  expect(screen.getByText('Turn on autopay')).toBeTruthy();
  expect(mockApi.setFamilyAutopay).not.toHaveBeenCalled();
});

it('shows which payment paid each lesson and earlier payment link payments (TASK-008, TASK-042)', async () => {
  mockApi.fetchMyBillingFamilies.mockResolvedValue(families);
  mockApi.fetchFamilyBillingSummary.mockResolvedValue({
    familyId: 'family-1',
    classrooms: [],
    onlinePayments: false,
    accounts: [],
  });
  mockApi.fetchFamilyCreditHistory.mockResolvedValue({
    familyId: 'family-1',
    currency: 'USD',
    lessons: [
      {
        enrollmentId: 'enrollment-1',
        occurrenceKey: '2027-01-05T17:00:00.000Z',
        lessonDate: '2027-01-05',
        classroomTitle: 'Algebra',
        learnerName: 'Ari',
        paymentOption: 'lesson_credit',
        amountMinor: 4500,
        status: 'paid',
        sources: [
          {
            kind: 'legacy_payment',
            label: 'Earlier payment link',
            reference: 'pi_1',
            paidAt: '2026-12-01T00:00:00.000Z',
            amountMinor: 4500,
          },
        ],
      },
    ],
    legacyPayments: [
      {
        id: 'legacy-1',
        paidOn: '2026-12-01',
        currency: 'USD',
        amountMinor: 18000,
        refundedMinor: 0,
        creditMinor: 9000,
        billAppliedMinor: 0,
        historicalMinor: 9000,
      },
    ],
  });

  renderWithQuery(<BillingScreen />);
  fireEvent.press(await screen.findByRole('tab', { name: 'Lessons paid' }));
  expect(await screen.findByText('Earlier payment link (pi_1): $45.00')).toBeTruthy();
  expect(screen.getByText('Earlier payment link payments')).toBeTruthy();
  expect(
    screen.getByText('$90.00 kept as credit · $90.00 paid earlier lessons'),
  ).toBeTruthy();
  expect(mockApi.fetchFamilyCreditHistory).toHaveBeenCalledWith('org-1', 'family-1');
});

it('books on pay-after terms only once the guardian agrees', async () => {
  mockParams = { from: 'signup' };
  mockApi.fetchBookingOptions.mockResolvedValue({
    currency: 'USD',
    learners: [
      { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
    ],
    subjects: [{ subjectId: 'subject-1', name: 'Maths', paymentOption: 'pay_after' }],
  });
  const lesson = {
    startAt: '2026-12-14T17:00:00Z',
    endAt: '2026-12-14T18:00:00Z',
    billingDate: '2026-12-14',
    priceMinor: 4500,
  };
  mockApi.searchBookingSlots.mockResolvedValue({
    status: 'ready',
    weekStart: '2026-12-14',
    displayTimezone: 'UTC',
    nextTutorCursor: null,
    slots: [
      {
        tutor: { profileId: 'tutor-1', displayName: 'Sam' },
        weekday: 'MO',
        tutorLocalTime: '17:00',
        tutorTimezone: 'UTC',
        displayWeekday: 'MO',
        displayLocalTime: '17:00',
        recurrenceWeekday: 'MO',
        recurrenceLocalTime: '17:00',
        recurrenceTimezone: 'UTC',
        displayTimeVaries: false,
        durationMinutes: 60,
        currency: 'USD',
        paymentOption: 'pay_after',
        firstLessonPriceMinor: 4500,
        lessons: [lesson],
        skippedForClosure: [],
        quoteVersion: 'q'.repeat(64),
      },
    ],
  });
  const hold = {
    holdId: 'hold-1',
    status: 'held',
    expiresAt: '2026-12-14T12:00:00Z',
    paymentOption: 'pay_after',
    currency: 'USD',
    quoteVersion: 'q'.repeat(64),
    lessons: [lesson],
    firstPurchaseOptions: [],
    selectedFirstPurchase: null,
    payAfterEstimate: null,
    payAfterTerms: {
      version: 'terms-3',
      documentVersion: 'doc-1',
      cancellationCutoffHours: 24,
      lateCancellationBillable: true,
      noShowBillable: true,
      completionCutoffDays: 2,
      dueWindowDays: 7,
      gracePeriodDays: 3,
      estimate: {
        firstBillEstimateMinor: 9000,
        firstBillMonth: '2026-12',
        firstBillIssueDate: '2027-01-03',
        firstBillDueDate: '2027-01-10',
      },
    },
    enrollmentId: null,
    classroom: null,
  };
  mockApi.createBookingHold.mockResolvedValue(hold);
  mockApi.acceptPayAfter.mockResolvedValue({
    ...hold,
    status: 'confirmed',
    classroom: { status: 'ready', classroomId: 'space-a', channelId: 'channel-a' },
  });

  renderWithQuery(<BookScreen />);
  fireEvent.press(await screen.findByText('Maths'));
  fireEvent.press(await screen.findByLabelText(/^Mondays at 5:00 PM/));

  const confirm = await screen.findByText('Confirm booking');
  fireEvent.press(confirm);
  expect(mockApi.acceptPayAfter).not.toHaveBeenCalled();

  fireEvent.press(screen.getByText(PAY_AFTER_AGREEMENT));
  fireEvent.press(screen.getByText('Confirm booking'));
  await waitFor(() =>
    expect(mockApi.acceptPayAfter).toHaveBeenCalledWith('org-1', 'hold-1', 'terms-3'),
  );
  expect(await screen.findByText('Booking confirmed')).toBeTruthy();
  fireEvent.press(screen.getByText('Open classroom'));
  expect(mockReplace).toHaveBeenCalledWith({
    pathname: '/(app)/spaces/[channelId]',
    params: { channelId: 'channel-a' },
  });
  expect(mockApi.createBookingHold).toHaveBeenCalledWith(
    'org-1',
    expect.objectContaining({
      learnerProfileId: 'learner-1',
      subjectId: 'subject-1',
      tutorProfileId: 'tutor-1',
      firstLessonAt: lesson.startAt,
      operationKey: expect.stringMatching(/^hold:/),
    }),
  );
});

/** Holds a pay-after time with this card state and opens its review. */
async function holdPayAfter(overrides: Record<string, unknown>) {
  mockApi.fetchBookingOptions.mockResolvedValue({
    currency: 'USD',
    learners: [
      { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
    ],
    subjects: [{ subjectId: 'subject-1', name: 'Maths', paymentOption: 'pay_after' }],
  });
  const lesson = {
    startAt: '2026-12-14T17:00:00Z',
    endAt: '2026-12-14T18:00:00Z',
    billingDate: '2026-12-14',
    priceMinor: 4500,
  };
  mockApi.searchBookingSlots.mockResolvedValue({
    status: 'ready',
    weekStart: '2026-12-14',
    displayTimezone: 'UTC',
    nextTutorCursor: null,
    slots: [
      {
        tutor: { profileId: 'tutor-1', displayName: 'Sam' },
        weekday: 'MO',
        tutorLocalTime: '17:00',
        tutorTimezone: 'UTC',
        displayWeekday: 'MO',
        displayLocalTime: '17:00',
        recurrenceWeekday: 'MO',
        recurrenceLocalTime: '17:00',
        recurrenceTimezone: 'UTC',
        displayTimeVaries: false,
        durationMinutes: 60,
        currency: 'USD',
        paymentOption: 'pay_after',
        firstLessonPriceMinor: 4500,
        lessons: [lesson],
        skippedForClosure: [],
        quoteVersion: 'q'.repeat(64),
      },
    ],
  });
  const hold = {
    holdId: 'hold-1',
    status: 'held',
    expiresAt: '2026-12-14T12:00:00Z',
    paymentOption: 'pay_after',
    currency: 'USD',
    quoteVersion: 'q'.repeat(64),
    lessons: [lesson],
    firstPurchaseOptions: [],
    selectedFirstPurchase: null,
    payAfterEstimate: null,
    payAfterTerms: {
      version: 'terms-3',
      documentVersion: 'doc-1',
      cancellationCutoffHours: 24,
      lateCancellationBillable: true,
      noShowBillable: true,
      completionCutoffDays: 2,
      dueWindowDays: 7,
      gracePeriodDays: 3,
      estimate: {
        firstBillEstimateMinor: 9000,
        firstBillMonth: '2026-12',
        firstBillIssueDate: '2027-01-03',
        firstBillDueDate: '2027-01-10',
      },
    },
    enrollmentId: null,
    classroom: null,
    ...overrides,
  };
  mockApi.createBookingHold.mockResolvedValue(hold);
  mockApi.acceptPayAfter.mockResolvedValue({
    ...hold,
    status: 'confirmed',
    classroom: { status: 'setting_up', classroomId: null },
  });

  renderWithQuery(<BookScreen />);
  fireEvent.press(await screen.findByText('Maths'));
  fireEvent.press(await screen.findByLabelText(/^Mondays at 5:00 PM/));
}

describe('asking for a card on a pay-after booking', () => {
  const noCard = { familyId: 'family-1', savedCard: null, autopay: false };
  const autopayBox = () => screen.getByLabelText(/Pay my bills automatically/);

  it('says trials and today are free, and opens the card page after booking', async () => {
    mockApi.startFamilyCardSetup.mockResolvedValue({
      kind: 'redirect',
      url: 'https://stripe.test/card',
    });
    await holdPayAfter({
      cardOffer: noCard,
      introductoryOffer: {
        type: 'first_recurring_lesson_free',
        lessonStartAt: '2026-12-14T17:00:00Z',
        discountMinor: 4500,
      },
    });
    expect(
      await screen.findByText(
        "You won't be charged today. Your free trial lesson won't be charged.",
      ),
    ).toBeTruthy();
    fireEvent.press(screen.getByText(PAY_AFTER_AGREEMENT));
    expect(autopayBox().props.accessibilityState).toMatchObject({ checked: true });
    fireEvent.press(screen.getByText('Add card and book'));
    await waitFor(() =>
      expect(mockOpenBrowser).toHaveBeenCalledWith('https://stripe.test/card'),
    );
    expect(mockApi.startFamilyCardSetup).toHaveBeenCalledWith('org-1', 'family-1', {
      currency: 'USD',
      returnPath: '/iconic-academy/book?hold=hold-1',
      saveCard: true,
      autopayConsentText: AUTOPAY_CONSENT_TEXT,
      ui: 'in_page',
    });
    expect(await screen.findByText('Booking confirmed')).toBeTruthy();
  });

  it('books without a card, and keeps the booking if the card page fails', async () => {
    mockApi.startFamilyCardSetup.mockRejectedValue(new Error('offline'));
    await holdPayAfter({ cardOffer: noCard });
    fireEvent.press(await screen.findByText(PAY_AFTER_AGREEMENT));
    fireEvent.press(screen.getByText('Book without a card'));
    expect(await screen.findByText('Booking confirmed')).toBeTruthy();
    expect(mockApi.startFamilyCardSetup).not.toHaveBeenCalled();
    screen.unmount();

    await holdPayAfter({ cardOffer: noCard });
    fireEvent.press(await screen.findByText(PAY_AFTER_AGREEMENT));
    fireEvent.press(screen.getByText('Add card and book'));
    expect(await screen.findByText('Booking confirmed')).toBeTruthy();
    expect(screen.getByText(/Your class is booked, but we could not/)).toBeTruthy();
  });

  it('leaves autopay off when the guardian unticks it', async () => {
    await holdPayAfter({
      cardOffer: { ...noCard, savedCard: { brand: 'visa', last4: '4242' } },
    });
    fireEvent.press(await screen.findByText(PAY_AFTER_AGREEMENT));
    fireEvent.press(autopayBox());
    fireEvent.press(screen.getByText('Confirm booking'));
    expect(await screen.findByText('Booking confirmed')).toBeTruthy();
    expect(mockApi.setFamilyAutopay).not.toHaveBeenCalled();
  });

  it('turns autopay on for a saved card without asking for another', async () => {
    mockApi.setFamilyAutopay.mockResolvedValue({});
    await holdPayAfter({
      cardOffer: { ...noCard, savedCard: { brand: 'visa', last4: '4242' } },
    });
    fireEvent.press(await screen.findByText(PAY_AFTER_AGREEMENT));
    expect(screen.queryByText('Book without a card')).toBeNull();
    fireEvent.press(screen.getByText('Confirm booking'));
    expect(await screen.findByText('Booking confirmed')).toBeTruthy();
    expect(mockApi.setFamilyAutopay).toHaveBeenCalledWith('org-1', 'family-1', {
      currency: 'USD',
      enabled: true,
      consentText: AUTOPAY_CONSENT_TEXT,
    });
  });
});

it('books with credit and shows checkout protections', async () => {
  mockApi.fetchBookingOptions.mockResolvedValue({
    currency: 'USD',
    learners: [
      { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
    ],
    subjects: [{ subjectId: 'subject-1', name: 'Maths', paymentOption: 'lesson_credit' }],
  });
  const lesson = {
    startAt: '2026-12-14T17:00:00Z',
    endAt: '2026-12-14T18:00:00Z',
    billingDate: '2026-12-14',
    priceMinor: 4500,
  };
  mockApi.searchBookingSlots.mockResolvedValue({
    status: 'ready',
    weekStart: '2026-12-14',
    displayTimezone: 'UTC',
    nextTutorCursor: null,
    slots: [
      {
        tutor: { profileId: 'tutor-1', displayName: 'Sam' },
        weekday: 'MO',
        tutorLocalTime: '17:00',
        tutorTimezone: 'UTC',
        displayWeekday: 'MO',
        displayLocalTime: '17:00',
        recurrenceWeekday: 'MO',
        recurrenceLocalTime: '17:00',
        recurrenceTimezone: 'UTC',
        displayTimeVaries: false,
        durationMinutes: 60,
        currency: 'USD',
        paymentOption: 'lesson_credit',
        firstLessonPriceMinor: 4500,
        lessons: [lesson],
        skippedForClosure: [],
        quoteVersion: 'q'.repeat(64),
      },
    ],
  });
  const hold = {
    holdId: 'hold-2',
    lessonCreditTerms: { cancellationCutoffHours: 12 },
    status: 'held',
    expiresAt: '2026-12-14T12:00:00Z',
    paymentOption: 'lesson_credit',
    currency: 'USD',
    quoteVersion: 'q'.repeat(64),
    lessons: [lesson],
    firstPurchaseOptions: [
      {
        option: 'rest_of_month',
        lessonCount: 1,
        lessonsMinor: 4500,
        availableCreditAppliedMinor: 4500,
        chargeTodayMinor: 0,
        isDefault: true,
      },
    ],
    selectedFirstPurchase: 'rest_of_month',
    payAfterEstimate: null,
    payAfterTerms: null,
    enrollmentId: null,
    classroom: null,
  };
  mockApi.createBookingHold.mockResolvedValue(hold);
  mockApi.confirmBookingWithCredit.mockResolvedValue({
    ...hold,
    status: 'confirmed',
    enrollmentId: 'enrollment-1',
    classroom: { status: 'ready', classroomId: 'space-b', channelId: 'channel-b' },
  });

  renderWithQuery(<BookScreen />);
  fireEvent.press(await screen.findByText('Maths'));
  fireEvent.press(await screen.findByLabelText(/^Mondays at 5:00 PM/));

  expect(
    await screen.findByText(
      'Nothing to pay today: $45.00 of your credit covers these lessons.',
    ),
  ).toBeTruthy();
  fireEvent.press(screen.getByText(LESSON_CREDIT_SAFETY_COPY.title));
  expect(screen.getByText(/Cancel more than 12 hours/)).toBeTruthy();
  fireEvent.press(screen.getByText('Book using your credit'));

  await waitFor(() =>
    expect(mockApi.confirmBookingWithCredit).toHaveBeenCalledWith('org-1', 'hold-2'),
  );
  expect(mockApi.startBookingCheckout).not.toHaveBeenCalled();
  expect(mockOpenBrowser).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/(app)/spaces/[channelId]',
      params: { channelId: 'channel-b' },
    }),
  );
  expect(mockReplace).toHaveBeenCalledTimes(1);
});

it('searches only the chosen teacher’s times', async () => {
  mockApi.fetchBookingOptions.mockResolvedValue({
    currency: 'USD',
    learners: [
      { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
    ],
    subjects: [{ subjectId: 'subject-1', name: 'Maths', paymentOption: 'pay_after' }],
  });
  mockApi.fetchBookableTutors.mockResolvedValue({
    status: 'ready',
    tutors: [
      { tutorProfileId: 'tutor-1', displayName: 'Sam' },
      { tutorProfileId: 'tutor-2', displayName: 'Kai' },
    ],
  });
  mockApi.searchBookingSlots.mockResolvedValue({
    status: 'ready',
    weekStart: '2026-12-14',
    displayTimezone: 'UTC',
    nextTutorCursor: null,
    slots: [],
  });

  renderWithQuery(<BookScreen />);
  fireEvent.press(await screen.findByText('Maths'));
  fireEvent.press(await screen.findByText('Kai'));

  await waitFor(() =>
    expect(mockApi.searchBookingSlots).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({ subjectId: 'subject-1', tutorProfileId: 'tutor-2' }),
    ),
  );
  expect(mockApi.fetchBookableTutors).toHaveBeenCalledWith('org-1', {
    learnerProfileId: 'learner-1',
    subjectId: 'subject-1',
  });
});

it('starts on the subject chosen in Explore Classes', async () => {
  mockParams = { subject: 'subject-1' };
  mockApi.fetchBookingOptions.mockResolvedValue({
    currency: 'USD',
    learners: [
      { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
    ],
    subjects: [{ subjectId: 'subject-1', name: 'Maths', paymentOption: 'pay_after' }],
  });
  mockApi.fetchBookableTutors.mockResolvedValue({ status: 'ready', tutors: [] });
  mockApi.searchBookingSlots.mockResolvedValue({
    status: 'ready',
    weekStart: '2026-12-14',
    displayTimezone: 'UTC',
    nextTutorCursor: null,
    slots: [],
  });

  renderWithQuery(<BookScreen />);
  // Nothing is left to choose before the times.
  await waitFor(() =>
    expect(mockApi.searchBookingSlots).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({ subjectId: 'subject-1' }),
    ),
  );
});

describe('arriving with a tutor’s invitation code (ADR-032)', () => {
  const lesson = {
    startAt: '2026-12-14T17:00:00Z',
    endAt: '2026-12-14T18:00:00Z',
    billingDate: '2026-12-14',
    priceMinor: 4500,
  };
  const week = {
    status: 'ready',
    weekStart: '2026-12-14',
    displayTimezone: 'UTC',
    nextTutorCursor: null,
    slots: [
      {
        tutor: { profileId: 'tutor-1', displayName: 'Sam' },
        weekday: 'MO',
        tutorLocalTime: '17:00',
        tutorTimezone: 'UTC',
        displayWeekday: 'MO',
        displayLocalTime: '17:00',
        recurrenceWeekday: 'MO',
        recurrenceLocalTime: '17:00',
        recurrenceTimezone: 'UTC',
        displayTimeVaries: false,
        durationMinutes: 60,
        currency: 'USD',
        paymentOption: 'pay_after',
        firstLessonPriceMinor: 4500,
        lessons: [lesson],
        skippedForClosure: [],
        quoteVersion: 'a'.repeat(64),
      },
    ],
  };
  beforeEach(() => {
    mockApi.fetchBookingOptions.mockResolvedValue({
      currency: 'USD',
      learners: [
        { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
      ],
      subjects: [{ subjectId: 'subject-1', name: 'Maths', paymentOption: 'pay_after' }],
    });
    mockApi.fetchBookableTutors.mockResolvedValue({ status: 'ready', tutors: [] });
  });
  afterEach(() => {
    mockParams = {};
  });

  it('searches that tutor’s times and records the code on the hold', async () => {
    mockParams = { tutor: 'abcdefghjkmn' };
    mockApi.searchBookingSlots.mockResolvedValue(week);
    mockApi.createBookingHold.mockReturnValue(new Promise(() => undefined));
    renderWithQuery(<BookScreen />);
    fireEvent.press(await screen.findByText('Maths'));
    fireEvent.press(await screen.findByLabelText(/^Mondays at 5:00 PM/));
    expect(mockApi.searchBookingSlots).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({ tutorCode: 'ABCDEFGHJKMN' }),
    );
    await waitFor(() =>
      expect(mockApi.createBookingHold).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({ tutorProfileId: 'tutor-1', tutorCode: 'ABCDEFGHJKMN' }),
      ),
    );
  });

  it('shows every tutor when the code no longer works', async () => {
    const { ApiError } = jest.requireActual('@/lib/api/http-client');
    mockParams = { tutor: 'ABCDEFGHJKMN' };
    mockApi.searchBookingSlots
      .mockRejectedValueOnce(new ApiError('That tutor code is not valid.', 400))
      .mockResolvedValue(week);
    mockApi.createBookingHold.mockReturnValue(new Promise(() => undefined));
    renderWithQuery(<BookScreen />);
    fireEvent.press(await screen.findByText('Maths'));
    fireEvent.press(await screen.findByLabelText(/^Mondays at 5:00 PM/));
    expect(mockApi.searchBookingSlots).toHaveBeenLastCalledWith(
      'org-1',
      expect.not.objectContaining({ tutorCode: expect.anything() }),
    );
    await waitFor(() => expect(mockApi.createBookingHold).toHaveBeenCalled());
    expect(mockApi.createBookingHold.mock.calls[0][1]).not.toHaveProperty('tutorCode');
  });
});

it('offers the updated time and price when the held time was repriced', async () => {
  const { ApiError } = jest.requireActual('@/lib/api/http-client');
  mockParams = {};
  mockApi.fetchBookingOptions.mockResolvedValue({
    currency: 'USD',
    learners: [
      { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
    ],
    subjects: [{ subjectId: 'subject-1', name: 'Maths', paymentOption: 'pay_after' }],
  });
  const lesson = {
    startAt: '2026-12-14T17:00:00Z',
    endAt: '2026-12-14T18:00:00Z',
    billingDate: '2026-12-14',
    priceMinor: 4500,
  };
  const slot = (priceMinor: number, quoteVersion: string) => ({
    tutor: { profileId: 'tutor-1', displayName: 'Sam' },
    weekday: 'MO',
    tutorLocalTime: '17:00',
    tutorTimezone: 'UTC',
    displayWeekday: 'MO',
    displayLocalTime: '17:00',
    recurrenceWeekday: 'MO',
    recurrenceLocalTime: '17:00',
    recurrenceTimezone: 'UTC',
    displayTimeVaries: false,
    durationMinutes: 60,
    currency: 'USD',
    paymentOption: 'pay_after',
    firstLessonPriceMinor: priceMinor,
    lessons: [{ ...lesson, priceMinor }],
    skippedForClosure: [],
    quoteVersion,
  });
  const search = (priceMinor: number, quoteVersion: string) => ({
    status: 'ready',
    weekStart: '2026-12-14',
    displayTimezone: 'UTC',
    nextTutorCursor: null,
    slots: [slot(priceMinor, quoteVersion)],
  });
  mockApi.searchBookingSlots
    .mockResolvedValueOnce(search(4500, 'a'.repeat(64)))
    .mockResolvedValueOnce(search(5000, 'b'.repeat(64)));
  mockApi.createBookingHold
    .mockRejectedValueOnce(new ApiError('The price changed. Review the new quote.', 409))
    .mockResolvedValueOnce({
      holdId: 'hold-2',
      status: 'held',
      expiresAt: '2026-12-14T12:00:00Z',
      paymentOption: 'pay_after',
      currency: 'USD',
      quoteVersion: 'b'.repeat(64),
      lessons: [lesson],
      firstPurchaseOptions: [],
      selectedFirstPurchase: null,
      payAfterTerms: null,
      enrollmentId: null,
      classroom: null,
    });

  renderWithQuery(<BookScreen />);
  fireEvent.press(await screen.findByText('Maths'));
  fireEvent.press(await screen.findByLabelText(/^Mondays at 5:00 PM/));

  // The family is returned to fresh times for the same learner and subject.
  expect(await screen.findByText('That time is no longer available')).toBeTruthy();
  expect(screen.getByText(/It was \$45\.00 a lesson and is now \$50\.00/)).toBeTruthy();
  expect(mockApi.searchBookingSlots).toHaveBeenLastCalledWith(
    'org-1',
    expect.objectContaining({ learnerProfileId: 'learner-1', subjectId: 'subject-1' }),
  );

  fireEvent.press(screen.getByText('Choose the updated time'));
  await waitFor(() =>
    expect(mockApi.createBookingHold).toHaveBeenLastCalledWith(
      'org-1',
      expect.objectContaining({ quoteVersion: 'b'.repeat(64) }),
    ),
  );
  expect(await screen.findByText('Review and book')).toBeTruthy();
  expect(screen.queryByText('That time is no longer available')).toBeNull();
});

it('says booking is unavailable when the organization does not have it', async () => {
  const { ApiError } = jest.requireActual('@/lib/api/http-client');
  mockApi.fetchMyBillingFamilies.mockRejectedValue(new ApiError('Not found', 404));
  renderWithQuery(<BookScreen />);
  expect(
    await screen.findByText('Booking is not available for your organization yet.'),
  ).toBeTruthy();
  expect(mockApi.fetchBookingOptions).not.toHaveBeenCalled();
});

it('requests a subject no tutor teaches, from booking', async () => {
  mockApi.fetchBookingOptions.mockResolvedValue({
    currency: 'USD',
    learners: [
      { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
    ],
    subjects: [{ subjectId: 'subject-1', name: 'Maths', paymentOption: 'pay_after' }],
    requestableSubjects: [{ subjectId: 'subject-2', name: 'Science' }],
  });
  mockSubmitClassRequest.mockResolvedValue({ success: true, channelId: 'chan-1' });

  renderWithQuery(<BookScreen />);
  fireEvent.press(await screen.findByText('Science'));
  expect(screen.getByTestId('booking-class-request')).toBeTruthy();
  // A request replaces the time search.
  expect(mockApi.searchBookingSlots).not.toHaveBeenCalled();
  fireEvent.changeText(
    screen.getByLabelText('What would you like help with? (optional)'),
    'Science fair',
  );
  fireEvent.press(screen.getByText('Send request'));

  await waitFor(() =>
    expect(mockSubmitClassRequest).toHaveBeenCalledWith({
      requestIntent: 'ongoing-tutoring',
      studentProfileIds: ['learner-1'],
      subjects: ['Science'],
      otherSubject: null,
      learningGoals: 'Science fair',
      specialRequirements: null,
    }),
  );
  expect(await screen.findByText('Request sent')).toBeTruthy();
  fireEvent.press(screen.getByText('Open the conversation'));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/(app)/channel/[channelId]',
    params: { channelId: 'chan-1' },
  });
});

it('takes only requests until the family’s currency is settled (ADR-043 §3)', async () => {
  mockApi.fetchBookingOptions.mockResolvedValue({
    currency: 'USD',
    learners: [
      { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
    ],
    subjects: [],
    requestableSubjects: [{ subjectId: 'subject-1', name: 'Maths' }],
    unavailableCurrency: { currency: 'NZD', regional: false },
  });
  renderWithQuery(<BookScreen />);
  expect(await screen.findByText(/We can’t take payments in NZD yet/)).toBeTruthy();
  expect(screen.queryByText(/No subjects have tutors/)).toBeNull();
  expect(screen.queryByText('Need another subject?')).toBeNull();
  fireEvent.press(screen.getByText('Maths'));
  expect(screen.getByTestId('booking-class-request')).toBeTruthy();
});

describe('who the class is for', () => {
  const options = (learners: Array<{ id: string; name: string }>) => ({
    currency: 'USD',
    learners: learners.map(({ id, name }) => ({
      learnerProfileId: id,
      displayName: name,
      gradeRequired: false,
    })),
    subjects: [],
    requestableSubjects: [{ subjectId: 'subject-2', name: 'Science' }],
  });

  it('settles an only child, and still lets the guardian change it', async () => {
    mockApi.fetchBookingOptions.mockResolvedValue(
      options([{ id: 'learner-1', name: 'Ana' }]),
    );
    renderWithQuery(<BookScreen />);
    expect(await screen.findByText('Ana')).toBeTruthy();
    expect(screen.queryByText('Add a child')).toBeNull();
    fireEvent.press(screen.getByLabelText('Change the learner'));
    expect(screen.getByText('Add a child')).toBeTruthy();
  });

  it('selects none of several children until the guardian chooses', async () => {
    mockApi.fetchBookingOptions.mockResolvedValue(
      options([
        { id: 'learner-1', name: 'Ana' },
        { id: 'learner-2', name: 'Ben' },
      ]),
    );
    mockSubmitClassRequest.mockResolvedValue({ success: true, channelId: 'chan-1' });
    renderWithQuery(<BookScreen />);
    expect(await screen.findByRole('radio', { name: 'Ana' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Ben' })).not.toBeChecked();
    // The subject waits until the guardian says who the class is for.
    expect(screen.queryByText('Science')).toBeNull();
    fireEvent.press(screen.getByText('Ben'));
    fireEvent.press(screen.getByText('Science'));
    fireEvent.press(screen.getByText('Send request'));
    await waitFor(() =>
      expect(mockSubmitClassRequest).toHaveBeenCalledWith(
        expect.objectContaining({ studentProfileIds: ['learner-2'] }),
      ),
    );
  });
});

it('asks which subject before requesting "Something else"', async () => {
  mockApi.fetchBookingOptions.mockResolvedValue({
    currency: 'USD',
    learners: [
      { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
    ],
    subjects: [],
    requestableSubjects: [],
  });
  mockSubmitClassRequest.mockResolvedValue({ success: true, channelId: 'chan-2' });

  renderWithQuery(<BookScreen />);
  fireEvent.press(await screen.findByText('Something else'));
  fireEvent.press(screen.getByText('Send request'));
  expect(mockSubmitClassRequest).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('Which subject?'), 'Chess');
  fireEvent.press(screen.getByText('Send request'));
  await waitFor(() =>
    expect(mockSubmitClassRequest).toHaveBeenCalledWith(
      expect.objectContaining({ subjects: ['Other'], otherSubject: 'Chess' }),
    ),
  );
});

describe('when the next 7 days have no free times', () => {
  const times = {
    tutor: { profileId: 'tutor-1', displayName: 'Sam' },
    weekday: 'MO',
    displayWeekday: 'MO',
    displayLocalTime: '17:00',
    tutorLocalTime: '17:00',
    durationMinutes: 60,
    currency: 'USD',
    firstLessonPriceMinor: 4500,
    quoteVersion: 'a'.repeat(64),
    recurrenceWeekday: 'MO',
    recurrenceLocalTime: '17:00',
    recurrenceTimezone: 'UTC',
    lessons: [{ startAt: '2027-01-04T17:00:00.000Z', endAt: '2027-01-04T18:00:00.000Z' }],
  };
  const week = (
    weekStart: string,
    slots: unknown[] = [],
    cursor: string | null = null,
  ) => ({
    status: 'ready',
    weekStart,
    displayTimezone: 'UTC',
    nextTutorCursor: cursor,
    slots,
  });
  const weeksSearched = () =>
    mockApi.searchBookingSlots.mock.calls.map(
      (call) => (call[1] as { weekStart: string }).weekStart,
    );

  beforeEach(() => {
    mockApi.searchBookingSlots.mockReset();
    mockApi.fetchBookableTutors.mockResolvedValue({ status: 'ready', tutors: [] });
    mockApi.fetchBookingOptions.mockResolvedValue({
      currency: 'USD',
      learners: [
        { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
      ],
      subjects: [
        { subjectId: 'subject-1', name: 'Math', paymentOption: 'pay_after' },
        { subjectId: 'subject-2', name: 'Science', paymentOption: 'pay_after' },
      ],
      requestableSubjects: [],
    });
  });

  it('offers a request at once, and the next opening when it finds one (ADR-042 §7)', async () => {
    const thisWeek = searchStartOf(new Date());
    mockApi.searchBookingSlots.mockImplementation(
      async (_org: string, query: { weekStart: string; afterTutorProfileId?: string }) =>
        // Two weeks out, only tutors on the second page have times.
        query.weekStart !== addWeeks(thisWeek, 2)
          ? week(query.weekStart)
          : query.afterTutorProfileId
            ? week(query.weekStart, [times])
            : week(query.weekStart, [], 'tutor-50'),
    );
    renderWithQuery(<BookScreen />);
    fireEvent.press(await screen.findByText('Math'));

    expect(await screen.findByText('Request this class')).toBeTruthy();
    expect(screen.getByText(/No times are free in these 7 days/)).toBeTruthy();
    expect(screen.queryByText('5:00 PM')).toBeNull();

    fireEvent.press(await screen.findByText(/^Next opening/));
    expect(await screen.findByLabelText(/^Mondays at 5:00 PM/)).toBeTruthy();
    expect(screen.queryByText('Request this class')).toBeNull();

    // Another subject starts from today again.
    mockApi.searchBookingSlots.mockClear();
    fireEvent.press(screen.getByLabelText('Change the subject'));
    fireEvent.press(screen.getByText('Science'));
    expect(await screen.findByText('Request this class')).toBeTruthy();
    expect(weeksSearched()[0]).toBe(thisWeek);
  });

  it('shows the 7 days from today, with only days that have times to choose', async () => {
    mockApi.searchBookingSlots.mockImplementation(
      async (_org: string, query: { weekStart: string }) =>
        week(query.weekStart, [
          times,
          { ...times, firstLessonPriceMinor: 4000 },
          { ...times, displayWeekday: 'TH', displayLocalTime: '09:00' },
        ]),
    );
    renderWithQuery(<BookScreen />);
    fireEvent.press(await screen.findByText('Math'));
    expect(await screen.findByText('Next 7 days')).toBeTruthy();
    const days = screen.getAllByRole('button', { name: /, (no times|\d+ times?)$/ });
    expect(days).toHaveLength(7);
    expect(screen.getAllByRole('button', { name: /, no times$/ })).toHaveLength(5);

    const open = screen.getAllByRole('button', { name: /, 1 time$/ });
    const seen: string[] = [];
    for (const day of open) {
      fireEvent.press(day);
      seen.push(
        ...screen
          .getAllByRole('button', { name: /a lesson$/ })
          .map((chip) => chip.props.accessibilityLabel as string),
      );
    }
    // Two tutors at one time are one choice, at the lower price.
    expect(seen.sort()).toEqual([
      'Mondays at 5:00 PM, 60 minutes, from $40.00 a lesson',
      'Thursdays at 9:00 AM, 60 minutes, $45.00 a lesson',
    ]);
  });

  it('shows placeholders while times, another week and the next opening load', async () => {
    const answers: Array<(value: unknown) => void> = [];
    mockApi.searchBookingSlots.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const today = searchStartOf(new Date());
    const answer = (value: unknown) => act(async () => answers.pop()!(value));
    renderWithQuery(<BookScreen />);
    fireEvent.press(await screen.findByText('Math'));
    expect(await screen.findByLabelText('Loading times')).toBeTruthy();

    // An empty week shows at once, and says it is still looking further.
    await answer(week(today));
    expect(screen.queryByLabelText('Loading times')).toBeNull();
    expect(screen.getByLabelText('Finding the next opening')).toBeTruthy();
    expect(screen.getByText('Request this class')).toBeTruthy();
    await answer(week(addWeeks(today, 1), [times]));
    expect(screen.queryByLabelText('Finding the next opening')).toBeNull();

    // Moving to that week replaces the old days until its times are in.
    fireEvent.press(screen.getByText(/^Next opening/));
    expect(await screen.findByLabelText('Loading times')).toBeTruthy();
    expect(screen.queryByText('Request this class')).toBeNull();
    await answer(week(addWeeks(today, 1), [times]));
    expect(screen.getByLabelText(/^Mondays at 5:00 PM/)).toBeTruthy();
    expect(screen.queryByLabelText('Loading times')).toBeNull();
  });

  it('drops the look ahead when the family chooses another subject', async () => {
    let finish: (value: unknown) => void = () => undefined;
    mockApi.searchBookingSlots
      .mockResolvedValueOnce(week(searchStartOf(new Date())))
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    renderWithQuery(<BookScreen />);
    fireEvent.press(await screen.findByText('Math'));
    expect(await screen.findByText('Request this class')).toBeTruthy();
    mockApi.searchBookingSlots.mockReturnValue(new Promise(() => undefined));
    fireEvent.press(screen.getByLabelText('Change the subject'));
    fireEvent.press(screen.getByText('Science'));
    await act(async () => finish(week(addWeeks(searchStartOf(new Date()), 1), [times])));
    expect(screen.queryByText(/^Next opening/)).toBeNull();
    expect(mockApi.searchBookingSlots).toHaveBeenCalledTimes(3);
  });
});

it('offers a request when a subject has no free times', async () => {
  mockApi.fetchBookingOptions.mockResolvedValue({
    currency: 'USD',
    learners: [
      { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
    ],
    subjects: [{ subjectId: 'subject-1', name: 'Math', paymentOption: 'pay_after' }],
    requestableSubjects: [],
  });
  mockApi.fetchBookableTutors.mockResolvedValue({ status: 'ready', tutors: [] });
  mockApi.searchBookingSlots.mockResolvedValue({
    status: 'ready',
    weekStart: '2026-12-14',
    displayTimezone: 'UTC',
    nextTutorCursor: null,
    slots: [],
  });
  mockSubmitClassRequest.mockResolvedValue({ success: true, channelId: 'chan-3' });

  renderWithQuery(<BookScreen />);
  fireEvent.press(await screen.findByText('Math'));
  fireEvent.press(await screen.findByText('Request this class'));
  expect(screen.getByText(/No Math tutor has an opening/)).toBeTruthy();
  fireEvent.press(screen.getByText('Send request'));
  await waitFor(() =>
    expect(mockSubmitClassRequest).toHaveBeenCalledWith(
      expect.objectContaining({ subjects: ['Math'], otherSubject: null }),
    ),
  );
});

it('opens on a booking a tutor’s class offer became', async () => {
  mockParams = { hold: 'hold-offer' };
  mockApi.fetchBookingOptions.mockResolvedValue({
    currency: 'USD',
    learners: [
      { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
    ],
    subjects: [{ subjectId: 'subject-1', name: 'Maths', paymentOption: 'pay_after' }],
  });
  mockApi.fetchBookingHold.mockResolvedValue({
    holdId: 'hold-offer',
    status: 'held',
    expiresAt: '2026-12-14T12:00:00Z',
    paymentOption: 'pay_after',
    currency: 'USD',
    quoteVersion: 'q'.repeat(64),
    lessons: [
      {
        startAt: '2026-12-14T17:00:00Z',
        endAt: '2026-12-14T18:00:00Z',
        billingDate: '2026-12-14',
        priceMinor: 4500,
      },
    ],
    firstPurchaseOptions: [],
    selectedFirstPurchase: null,
    payAfterEstimate: null,
    payAfterTerms: null,
    enrollmentId: null,
    classroom: null,
  });

  renderWithQuery(<BookScreen />);
  expect(await screen.findByText('Review and book')).toBeTruthy();
  expect(mockApi.fetchBookingHold).toHaveBeenCalledWith('org-1', 'hold-offer');
  expect(mockApi.createBookingHold).not.toHaveBeenCalled();
});

describe('paying ahead', () => {
  const lesson = {
    startAt: '2026-12-14T17:00:00Z',
    endAt: '2026-12-14T18:00:00Z',
    billingDate: '2026-12-14',
    priceMinor: 4500,
  };
  const purchase = (option: string, lessonCount: number) => ({
    option,
    lessonCount,
    lessonsMinor: 4500 * lessonCount,
    availableCreditAppliedMinor: 0,
    chargeTodayMinor: 4500 * lessonCount,
    isDefault: option === 'rest_of_month',
  });
  const held = (selectedFirstPurchase: string, holdId = 'hold-1') => ({
    holdId,
    status: 'held',
    expiresAt: '2026-12-14T12:00:00Z',
    paymentOption: 'lesson_credit',
    currency: 'USD',
    quoteVersion: 'q'.repeat(64),
    lessons: [lesson],
    firstPurchaseOptions: [purchase('first_lesson', 1), purchase('rest_of_month', 3)],
    selectedFirstPurchase,
    payAfterEstimate: null,
    payAfterTerms: null,
    enrollmentId: null,
    classroom: null,
  });

  async function holdTime() {
    mockParams = {};
    mockApi.fetchBookingOptions.mockResolvedValue({
      currency: 'USD',
      learners: [
        { learnerProfileId: 'learner-1', displayName: 'Ana', gradeRequired: false },
      ],
      subjects: [
        { subjectId: 'subject-1', name: 'Maths', paymentOption: 'lesson_credit' },
      ],
    });
    mockApi.fetchBookableTutors.mockResolvedValue({ status: 'ready', tutors: [] });
    mockApi.releaseBookingHold.mockResolvedValue({});
    mockApi.searchBookingSlots.mockResolvedValue({
      status: 'ready',
      weekStart: '2026-12-14',
      displayTimezone: 'UTC',
      nextTutorCursor: null,
      slots: [
        {
          tutor: { profileId: 'tutor-1', displayName: 'Sam' },
          weekday: 'MO',
          tutorLocalTime: '17:00',
          tutorTimezone: 'UTC',
          displayWeekday: 'MO',
          displayLocalTime: '17:00',
          recurrenceWeekday: 'MO',
          recurrenceLocalTime: '17:00',
          recurrenceTimezone: 'UTC',
          displayTimeVaries: false,
          durationMinutes: 60,
          currency: 'USD',
          paymentOption: 'lesson_credit',
          firstLessonPriceMinor: 4500,
          lessons: [lesson],
          skippedForClosure: [],
          quoteVersion: 'q'.repeat(64),
        },
      ],
    });
    mockApi.createBookingHold.mockResolvedValueOnce(held('rest_of_month'));
    renderWithQuery(<BookScreen />);
    fireEvent.press(await screen.findByText('Maths'));
    fireEvent.press(await screen.findByLabelText(/^Mondays at 5:00 PM/));
    await screen.findByText('Review and book');
  }

  it('holds the time again when the family pays for fewer lessons', async () => {
    await holdTime();
    expect(screen.getByRole('radio', { name: /^Rest of this month/ })).toBeChecked();
    mockApi.createBookingHold.mockResolvedValueOnce(held('first_lesson', 'hold-2'));
    fireEvent.press(screen.getByRole('radio', { name: /^First lesson/ }));
    await waitFor(() =>
      expect(mockApi.createBookingHold).toHaveBeenLastCalledWith(
        'org-1',
        expect.objectContaining({ firstPurchase: 'first_lesson' }),
      ),
    );
    expect(mockApi.releaseBookingHold).toHaveBeenCalledWith('org-1', 'hold-1');
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: /^First lesson/ })).toBeChecked(),
    );
  });

  it('lets the time go and looks for fresh ones on Change', async () => {
    await holdTime();
    mockApi.searchBookingSlots.mockClear();
    fireEvent.press(screen.getByLabelText('Change the time'));
    expect(await screen.findByLabelText(/^Mondays at 5:00 PM/)).toBeTruthy();
    expect(mockApi.releaseBookingHold).toHaveBeenCalledWith('org-1', 'hold-1');
    expect(mockApi.searchBookingSlots).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['settled', 'Confirming your payment…', false],
    ['failed', "The payment didn't go through. Nothing was charged.", true],
  ])('after a %s payment says so', async (state, message, canPayAgain) => {
    await holdTime();
    mockApi.startBookingCheckout.mockResolvedValue({
      kind: 'in_page',
      sessionId: 'cs_1',
      clientSecret: 'secret',
      publishableKey: 'pk_test',
    });
    mockApi.fetchCheckoutState.mockResolvedValue({
      kind: 'booking',
      state,
      bookingOutcome: null,
    });
    mockApi.fetchBookingHold.mockResolvedValue(held('rest_of_month'));
    fireEvent.press(screen.getByText('Continue to payment'));
    expect(await screen.findByText(message)).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByText('Continue to payment') !== null).toBe(canPayAgain),
    );
  });

  it('asks a family not to pay twice while it is not known whether they paid', async () => {
    await holdTime();
    mockApi.startBookingCheckout.mockResolvedValue({
      kind: 'redirect',
      url: 'https://stripe.test/pay',
    });
    mockApi.fetchBookingHold.mockResolvedValue(held('rest_of_month'));
    fireEvent.press(screen.getByText('Continue to payment'));
    expect(await screen.findByText('Checking for your payment')).toBeTruthy();
  });
});
