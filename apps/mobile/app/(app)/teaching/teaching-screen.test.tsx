import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TeachingScreen, { parseRateToMinor } from './index';
import { emptyLessonTallyCounts } from '@iconicedu/shared-types';

let mockParams: { tab?: string } = {};
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('lucide-react-native', () => ({
  ChevronLeft: () => null,
  ChevronRight: () => null,
}));
const mockTally = jest.fn(async (_org: string, period: { from: string; to: string }) => ({
  ...period,
  classrooms: [] as unknown[],
  total: emptyLessonTallyCounts(),
}));
const mockInvite = {
  fetchMyTutorInvite: jest.fn(),
  issueMyTutorInvite: jest.fn(),
  revokeMyTutorInvite: jest.fn(),
};
jest.mock('@/lib/api/tutor-invites', () => ({
  fetchMyTutorInvite: (...args: unknown[]) => mockInvite.fetchMyTutorInvite(...args),
  issueMyTutorInvite: (...args: unknown[]) => mockInvite.issueMyTutorInvite(...args),
  revokeMyTutorInvite: (...args: unknown[]) => mockInvite.revokeMyTutorInvite(...args),
}));
jest.mock('@/lib/api/lesson-tally', () => ({
  fetchMyLessonTally: (...args: unknown[]) => mockTally(...args),
}));

function tallyRow(overrides: Record<string, unknown>) {
  const counts = emptyLessonTallyCounts();
  counts.planned.regular = 4;
  counts.cancelled.tutor = 1;
  return {
    enrollmentId: 'enrollment-1',
    classroomId: 'classroom-1',
    role: 'family',
    familyId: 'family-1',
    title: 'Algebra with Sam',
    subject: 'Algebra',
    learnerName: 'Sam',
    tutorName: 'Ada',
    timezone: 'UTC',
    counts,
    lessons: [
      {
        scheduleId: 's',
        occurrenceKey: '2026-12-08T15:00:00.000Z',
        startAt: '2026-12-08T15:00:00.000Z',
        endAt: '2026-12-08T16:00:00.000Z',
        buckets: ['cancelled.tutor'],
      },
    ],
    ...overrides,
  };
}

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: new Proxy({}, { get: () => '#000000' }) }),
}));
jest.mock('@/providers/family-view-provider', () => ({
  useFamilyView: () => ({ account: { org_id: 'org-1' }, isViewingAsChild: false }),
}));

const mockApi = {
  fetchTutorCalendar: jest.fn(),
  saveTutorAvailability: jest.fn(),
  fetchTutorAwayPeriods: jest.fn(),
  previewTutorAway: jest.fn(),
  createTutorAway: jest.fn(),
  updateTutorAway: jest.fn(),
  removeTutorAway: jest.fn(),
  fetchOwnTutorRates: jest.fn(),
  submitOwnTutorRate: jest.fn(),
  submitOwnClassroomRate: jest.fn(),
  previewOwnClassroomRate: jest.fn(),
  fetchOwnCancellationTerms: jest.fn(),
  submitOwnCancellationTerms: jest.fn(),
};
jest.mock('@/lib/api/tutor-booking', () =>
  Object.fromEntries(
    [
      'fetchTutorCalendar',
      'saveTutorAvailability',
      'fetchTutorAwayPeriods',
      'previewTutorAway',
      'createTutorAway',
      'updateTutorAway',
      'removeTutorAway',
      'fetchOwnTutorRates',
      'submitOwnTutorRate',
      'submitOwnClassroomRate',
      'previewOwnClassroomRate',
      'fetchOwnCancellationTerms',
      'submitOwnCancellationTerms',
    ].map((name) => [
      name,
      (...args: unknown[]) => mockApi[name as keyof typeof mockApi](...args),
    ]),
  ),
);

const clients: QueryClient[] = [];
function renderScreen() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <TeachingScreen />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  while (clients.length) clients.pop()?.clear();
});

const EMPTY = { Mon: [], Tue: [], Wed: [], Thu: [], Fri: [], Sat: [], Sun: [] };

beforeEach(() => {
  jest.clearAllMocks();
  mockApi.fetchTutorCalendar.mockResolvedValue({
    timezone: 'UTC',
    weekStart: '2026-12-07',
    availability: { ...EMPTY, Mon: [9] },
    busy: [
      {
        kind: 'lesson',
        startAt: '2026-12-07T10:00:00.000Z',
        endAt: '2026-12-07T11:00:00.000Z',
        title: 'Algebra with Maya',
        awayPeriodId: null,
      },
    ],
    busyHours: [{ date: '2026-12-07', day: 'Mon', hour: 10, kinds: ['lesson'] }],
  });
});

it('counts only the classrooms the tutor teaches under Lessons', async () => {
  mockTally.mockImplementationOnce(
    async (_org: string, period: { from: string; to: string }) => ({
      ...period,
      total: emptyLessonTallyCounts(),
      classrooms: [
        tallyRow({ role: 'tutor' }),
        tallyRow({ enrollmentId: 'enrollment-2', role: 'family', title: 'My own child' }),
      ],
    }),
  );
  renderScreen();
  fireEvent.press(screen.getByRole('tab', { name: 'Lessons' }));
  expect(await screen.findByText('Algebra with Sam')).toBeTruthy();
  expect(screen.queryByText('My own child')).toBeNull();
  fireEvent.press(screen.getByLabelText('1 Cancelled by the tutor'));
  expect(screen.getByText(/8 Dec|Dec 8/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Previous month'));
  await waitFor(() => expect(mockTally).toHaveBeenCalledTimes(2));
  expect(mockTally.mock.calls[1][1].to).toBe(mockTally.mock.calls[0][1].from);
});

it('marks busy hours over the availability and saves the grid through the API', async () => {
  mockApi.saveTutorAvailability.mockResolvedValue({
    availability: { ...EMPTY, Mon: [9, 11] },
  });
  renderScreen();

  expect(await screen.findByLabelText('10:00 (busy: Class)')).toBeTruthy();
  expect(screen.getByText(/Algebra with Maya/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('11:00'));
  fireEvent.press(screen.getByLabelText('Save availability'));
  await waitFor(() =>
    expect(mockApi.saveTutorAvailability).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({ Mon: [9, 11] }),
    ),
  );
  expect(await screen.findByText('Availability saved.')).toBeTruthy();
});

it('previews an away time and blocks saving while a family holds the time', async () => {
  mockApi.fetchTutorAwayPeriods.mockResolvedValue({ timezone: 'UTC', periods: [] });
  mockApi.previewTutorAway.mockResolvedValue({
    startAt: '2027-01-04T00:00:00.000Z',
    endAt: '2027-01-05T00:00:00.000Z',
    timezone: 'UTC',
    affectedLessons: [],
    activeHolds: [
      { startAt: '2027-01-04T10:00:00.000Z', endAt: '2027-01-04T11:00:00.000Z' },
    ],
    canSave: false,
  });
  renderScreen();
  fireEvent.press(screen.getByLabelText('Away times'));
  expect(await screen.findByText('No upcoming away times.')).toBeTruthy();

  fireEvent.changeText(screen.getByLabelText('First day'), '2027-01-04');
  fireEvent.press(screen.getByLabelText('Check this time'));

  expect(await screen.findByText(/A family is holding a time/)).toBeTruthy();
  expect(mockApi.previewTutorAway).toHaveBeenCalledWith('org-1', {
    allDay: true,
    startDate: '2027-01-04',
    endDate: '2027-01-04',
    reason: null,
  });
  fireEvent.press(screen.getByLabelText('Add away time'));
  expect(mockApi.createTutorAway).not.toHaveBeenCalled();
});

it('shows a pending rate and sends a new one within the bounds for approval', async () => {
  mockApi.fetchOwnTutorRates.mockResolvedValue({
    currency: 'USD',
    asOf: '2026-12-07',
    bounds: null,
    subjects: [
      {
        subjectId: 'math',
        subject: 'Math',
        defaultRate: { amountMinor: 4000, effectiveFrom: '2026-01-01' },
        currentRate: null,
        upcomingRate: null,
        pendingRate: { amountMinor: 4500, effectiveFrom: '2027-01-01' },
        rateBounds: {
          effectiveFrom: '2026-01-01',
          minimumMinor: 3000,
          maximumMinor: 6000,
          allowTutorSubmission: true,
          requireStaffApproval: true,
        },
      },
    ],
  });
  mockApi.submitOwnTutorRate.mockResolvedValue({ id: 'rate-2' });
  renderScreen();
  fireEvent.press(screen.getByLabelText('Rates'));

  expect(await screen.findByText(/Awaiting approval/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Change Math rate'));
  fireEvent.changeText(screen.getByLabelText('New Math rate (USD)'), '75');
  fireEvent.changeText(screen.getByLabelText('Takes effect on'), '2099-01-01');
  fireEvent.press(screen.getByLabelText('Send for approval'));
  expect(await screen.findByText(/Choose a rate from/)).toBeTruthy();
  expect(mockApi.submitOwnTutorRate).not.toHaveBeenCalled();

  fireEvent.changeText(screen.getByLabelText('New Math rate (USD)'), '50');
  fireEvent.press(screen.getByLabelText('Send for approval'));
  await waitFor(() =>
    expect(mockApi.submitOwnTutorRate).toHaveBeenCalledWith('org-1', {
      subjectId: 'math',
      currency: 'USD',
      amount: 5000,
      effectiveFrom: '2099-01-01',
      reason: 'Tutor rate update',
    }),
  );
  expect(await screen.findByText(/Sent for approval/)).toBeTruthy();
});

it('shows the tutor where the pay they asked for at sign-up stands', async () => {
  mockApi.fetchOwnTutorRates.mockResolvedValue({
    currency: 'LKR',
    asOf: '2026-12-07',
    bounds: null,
    subjects: [],
    payRequest: {
      id: 'request-1',
      tutorProfileId: 'tutor-1',
      tutorDisplayName: 'Nimal',
      currency: 'LKR',
      hourlyRateMinor: 200_000,
      note: null,
      status: 'approved',
      createdAt: '2026-12-01T00:00:00.000Z',
      decidedAt: '2026-12-02T00:00:00.000Z',
      decisionReason: null,
      approvedCurrency: 'LKR',
      approvedHourlyRateMinor: 180_000,
      approvedEffectiveMonth: '2027-01',
      billingCurrency: 'USD',
    },
  });
  renderScreen();
  fireEvent.press(screen.getByLabelText('Rates'));
  const line = await screen.findByLabelText('Your pay request');
  expect(line.props.children).toMatch(
    /^Your pay of .*1,800.* an hour was approved from January 2027 \(you asked for .*2,000.* an hour\)\./,
  );
});

it('opens on Rates from a notice, with each subject’s own rules and the decline reason', async () => {
  mockParams = { tab: 'rates' };
  const rates = { defaultRate: null, currentRate: null, upcomingRate: null };
  const rateBounds = {
    effectiveFrom: '2026-01-01',
    minimumMinor: 3000,
    maximumMinor: 6000,
    requireStaffApproval: true,
  };
  mockApi.fetchOwnTutorRates.mockResolvedValue({
    currency: 'USD',
    asOf: '2026-12-07',
    bounds: null,
    subjects: [
      {
        subjectId: 'math',
        subject: 'Math',
        ...rates,
        pendingRate: null,
        rateBounds: { ...rateBounds, allowTutorSubmission: false },
      },
      {
        subjectId: 'art',
        subject: 'Art',
        ...rates,
        pendingRate: null,
        declinedRate: {
          amountMinor: 8000,
          effectiveFrom: '2027-01-01',
          reason: 'Above our range',
        },
        rateBounds: { ...rateBounds, allowTutorSubmission: true },
      },
    ],
  });
  renderScreen();
  expect(await screen.findByLabelText('Change Art rate')).toBeTruthy();
  expect(screen.queryByLabelText('Change Math rate')).toBeNull();
  expect(screen.getByText(/Declined: .*Above our range/)).toBeTruthy();
  mockParams = {};
});

it('previews a classroom rate before the tutor sends it (#369)', async () => {
  mockParams = { tab: 'rates' };
  const none = {
    currentRate: null,
    upcomingRate: null,
    pendingRate: null,
    declinedRate: null,
  };
  const rateBounds = {
    effectiveFrom: '2026-01-01',
    minimumMinor: 3000,
    maximumMinor: 6000,
    allowTutorSubmission: true,
    requireStaffApproval: true,
  };
  mockApi.fetchOwnTutorRates.mockResolvedValue({
    currency: 'USD',
    asOf: '2026-12-07',
    bounds: null,
    subjects: [
      {
        ...none,
        subjectId: 'math',
        subject: 'Math',
        defaultRate: { amountMinor: 4200, effectiveFrom: '2026-01-01' },
        rateBounds,
      },
    ],
    classrooms: [
      {
        ...none,
        classroomId: 'class-a',
        classroom: 'Algebra with Maya',
        learnerDisplayName: 'Maya',
        subjectId: 'math',
        subject: 'Math',
        inBilling: true,
        academyRate: null,
        rateBounds,
      },
    ],
  });
  const change = {
    effectiveFrom: '2099-01-31',
    noticeDays: 30,
    tutorPayBeforeMinor: 4200,
    tutorPayAfterMinor: 5500,
    firstLessonAt: '2099-02-03T17:00:00.000Z',
    billingTimezone: 'UTC',
    blockedBy: null,
  };
  const preview = {
    currency: 'USD',
    requestedFrom: '2099-01-01',
    requiresApproval: true,
    change,
  };
  mockApi.previewOwnClassroomRate
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({ ...preview, change: { ...change, blockedBy: '2099-01-20' } })
    .mockRejectedValueOnce(new Error('offline'));
  mockApi.submitOwnClassroomRate.mockResolvedValue({ id: 'rate-3', approved: false });
  renderScreen();
  expect(
    await screen.findByText(/\$42\.00 per lesson \(your subject rate\)/),
  ).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Change Algebra with Maya rate'));
  const amount = screen.getByLabelText('New Algebra with Maya rate (USD)');
  fireEvent.changeText(screen.getByLabelText('Takes effect on'), '2099-01-01');
  // Below the allowed range, so it is never asked about.
  fireEvent.changeText(amount, '5');
  fireEvent.changeText(amount, '55');
  expect(
    await screen.findByText(
      /You earn \$42\.00 → \$55\.00 per lesson\..*it starts 2099-01-31.*Feb 3, 2099/,
    ),
  ).toBeTruthy();
  const input = { currency: 'USD', amount: 5500, effectiveFrom: '2099-01-01' };
  expect(mockApi.previewOwnClassroomRate.mock.calls).toEqual([
    ['org-1', 'class-a', input],
  ]);

  fireEvent.changeText(amount, '56');
  expect(await screen.findByText(/another rate .* starts on 2099-01-20/)).toBeTruthy();
  fireEvent.changeText(amount, '57');
  expect(await screen.findByText(/You can still send it/)).toBeTruthy();

  fireEvent.press(screen.getByLabelText('Send for approval'));
  expect(await screen.findByText(/Sent for approval/)).toBeTruthy();
  expect(mockApi.submitOwnClassroomRate).toHaveBeenCalledWith('org-1', 'class-a', {
    ...input,
    amount: 5700,
    reason: 'Tutor classroom rate update',
  });
  mockParams = {};
});

it('parses rates typed in major units', () => {
  expect(parseRateToMinor('45')).toBe(4500);
  expect(parseRateToMinor('45.5')).toBe(4550);
  expect(parseRateToMinor('45.555')).toBeNull();
  expect(parseRateToMinor('abc')).toBeNull();
});

it('sends the tutor’s cancellation terms to the academy (ADR-020)', async () => {
  mockApi.fetchOwnCancellationTerms.mockResolvedValue({
    approved: null,
    pending: null,
    declined: null,
  });
  mockApi.submitOwnCancellationTerms.mockResolvedValue({
    approved: null,
    pending: { lateCancelAllowancePerMonth: 1, lateMovesCount: true, submittedAt: 'now' },
    declined: null,
  });
  renderScreen();
  fireEvent.press(screen.getByLabelText('Cancellations'));
  const allowance = await screen.findByLabelText(/Late cancellations forgiven/);
  fireEvent.changeText(allowance, '11');
  fireEvent.press(screen.getByLabelText('Send for approval'));
  expect(await screen.findByText('Enter a whole number from 0 to 10.')).toBeTruthy();
  expect(mockApi.submitOwnCancellationTerms).not.toHaveBeenCalled();

  fireEvent.changeText(allowance, '1');
  fireEvent(screen.getByLabelText(/Count late moves/), 'valueChange', true);
  fireEvent.press(screen.getByLabelText('Send for approval'));
  expect(await screen.findByText('Sent to the academy for approval.')).toBeTruthy();
  expect(mockApi.submitOwnCancellationTerms).toHaveBeenCalledWith('org-1', {
    lateCancelAllowancePerMonth: 1,
    lateMovesCount: true,
  });
  expect(screen.getByText(/Waiting for the academy: One late cancellation/)).toBeTruthy();
});

it('creates and shares the tutor’s invitation link (ADR-032)', async () => {
  const { Share } = jest.requireActual<typeof import('react-native')>('react-native');
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
  const link = {
    codeId: 'code-1',
    code: 'ABCDEFGHJKMN',
    issuedAt: '2026-12-20T10:00:00Z',
  };
  mockInvite.fetchMyTutorInvite.mockResolvedValueOnce({
    allowed: true,
    link: null,
    familiesBooked: 0,
  });
  mockInvite.issueMyTutorInvite.mockResolvedValueOnce({
    allowed: true,
    link,
    familiesBooked: 1,
  });
  mockParams = { tab: 'invite' };
  renderScreen();
  fireEvent.press(await screen.findByLabelText('Create link'));
  expect(await screen.findByText(/\/t\/ABCDEFGHJKMN$/)).toBeTruthy();
  expect(screen.getByText('1 family booked through your link.')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Share link'));
  expect(share).toHaveBeenCalledWith(
    expect.objectContaining({ url: expect.stringMatching(/\/t\/ABCDEFGHJKMN$/) }),
  );
  share.mockRestore();
  mockParams = {};
});

it('tells a tutor when the academy hasn’t turned invitations on', async () => {
  mockInvite.fetchMyTutorInvite.mockResolvedValueOnce({
    allowed: false,
    link: null,
    familiesBooked: 0,
  });
  mockParams = { tab: 'invite' };
  renderScreen();
  expect(await screen.findByText(/hasn’t turned on invitations for you/)).toBeTruthy();
  expect(screen.queryByLabelText('Create link')).toBeNull();
  mockParams = {};
});
