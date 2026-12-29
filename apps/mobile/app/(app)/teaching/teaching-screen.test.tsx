import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TeachingScreen from './index';

const mockPush = jest.fn();
let mockParams: { tab?: string } = {};
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ back: jest.fn(), push: mockPush, replace: jest.fn() }),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock(
  'lucide-react-native',
  () => new Proxy({}, { get: (_, name) => name !== '__esModule' && (() => null) }),
);
jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: object) => <View {...props} />,
    DateTimePickerAndroid: { open: jest.fn() },
  };
});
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
  fetchOwnPriceTable: jest.fn(),
  fetchOwnPriceTableClasses: jest.fn(),
  fetchOwnPayRequest: jest.fn(),
  fetchOwnPayOptions: jest.fn(),
  submitOwnPayRequest: jest.fn(),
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
      'fetchOwnPriceTable',
      'fetchOwnPriceTableClasses',
      'fetchOwnPayRequest',
      'fetchOwnPayOptions',
      'submitOwnPayRequest',
      'fetchOwnCancellationTerms',
      'submitOwnCancellationTerms',
    ].map((name) => [
      name,
      (...args: unknown[]) => mockApi[name as keyof typeof mockApi](...args),
    ]),
  ),
);

const clients: QueryClient[] = [];
function renderScreen(tab?: string) {
  mockParams = tab ? { tab } : {};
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

it('opens on a menu of its pages, without Lessons', () => {
  renderScreen();
  expect(screen.getByText('Schedule')).toBeTruthy();
  expect(screen.queryByText('Lessons')).toBeNull();
  expect(mockApi.fetchTutorCalendar).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Away times'));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/(app)/teaching',
    params: { tab: 'away' },
  });
});

it('shows the menu for a page that no longer exists', () => {
  renderScreen('lessons');
  expect(screen.getByLabelText('Availability')).toBeTruthy();
});

it('marks busy hours over the availability and saves the grid through the API', async () => {
  mockApi.saveTutorAvailability.mockResolvedValue({
    availability: { ...EMPTY, Mon: [9, 11] },
  });
  renderScreen('availability');

  expect(await screen.findByLabelText('10:00 (busy: Class)')).toBeTruthy();
  expect(screen.getByText('Algebra with Maya')).toBeTruthy();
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

it('keeps unsaved hours while another week is shown, and when it can’t load', async () => {
  renderScreen('availability');
  const save = () => screen.getByLabelText('Save availability');
  await screen.findByLabelText('11:00');
  expect(save().props.accessibilityState.disabled).toBe(true);
  fireEvent.press(screen.getByLabelText('11:00'));
  expect(save().props.accessibilityState.disabled).toBe(false);

  mockApi.fetchTutorCalendar.mockRejectedValueOnce(new Error('offline'));
  fireEvent.press(screen.getByLabelText('Next week'));
  expect(await screen.findByText('Could not load your calendar.')).toBeTruthy();
  expect(screen.getByLabelText('11:00').props.accessibilityState.selected).toBe(true);

  // The same week is asked for again.
  mockApi.fetchTutorCalendar.mockResolvedValueOnce({
    timezone: 'UTC',
    weekStart: '2026-12-14',
    availability: { ...EMPTY, Mon: [9] },
    busy: [],
    busyHours: [],
  });
  fireEvent.press(screen.getByLabelText('Next week'));
  expect(await screen.findByText('Nothing booked this week.')).toBeTruthy();
  expect(mockApi.fetchTutorCalendar).toHaveBeenLastCalledWith('org-1', '2026-12-14');
  expect(screen.getByLabelText('11:00').props.accessibilityState.selected).toBe(true);

  fireEvent.press(screen.getByLabelText('Discard'));
  expect(screen.getByLabelText('11:00').props.accessibilityState.selected).toBe(false);
  expect(save().props.accessibilityState.disabled).toBe(true);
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
  renderScreen('away');
  expect(await screen.findByText('No upcoming away times.')).toBeTruthy();

  const pick = (label: string, date: Date) =>
    act(() => screen.getByLabelText(label).props.onChange({ type: 'set' }, date));
  pick('First day', new Date(2999, 0, 4, 12));
  fireEvent.press(screen.getByLabelText('Check this time'));

  expect(await screen.findByText(/A family is holding a time/)).toBeTruthy();
  expect(mockApi.previewTutorAway).toHaveBeenCalledWith('org-1', {
    allDay: true,
    startDate: '2999-01-04',
    // The last day follows the first.
    endDate: '2999-01-04',
    reason: null,
  });
  fireEvent.press(screen.getByLabelText('Add away time'));
  expect(mockApi.createTutorAway).not.toHaveBeenCalled();

  // A different time has to be checked again.
  fireEvent(screen.getByLabelText('All day'), 'valueChange', false);
  expect(screen.queryByLabelText('Add away time')).toBeNull();
  pick('Start time', new Date(2000, 0, 1, 8, 30));
  mockApi.previewTutorAway.mockResolvedValue({
    startAt: '2999-01-04T08:30:00.000Z',
    endAt: '2999-01-04T17:00:00.000Z',
    timezone: 'UTC',
    affectedLessons: [],
    activeHolds: [],
    canSave: true,
  });
  mockApi.createTutorAway.mockResolvedValue(undefined);
  fireEvent.press(screen.getByLabelText('Check this time'));
  fireEvent.press(await screen.findByLabelText('Add away time'));
  expect(await screen.findByText('Away time added.')).toBeTruthy();
  expect(mockApi.createTutorAway).toHaveBeenCalledWith('org-1', {
    allDay: false,
    startDate: '2999-01-04',
    endDate: '2999-01-04',
    startTime: '08:30',
    endTime: '17:00',
    reason: null,
  });
});

it('edits an away time that has already begun without moving its first day', async () => {
  const period = {
    id: 'away-1',
    allDay: true,
    startDate: '2020-01-01',
    endDate: '2999-01-04',
    startTime: null,
    endTime: null,
    reason: 'Travel',
  };
  mockApi.fetchTutorAwayPeriods.mockResolvedValue({ timezone: 'UTC', periods: [period] });
  mockApi.previewTutorAway.mockResolvedValue({
    startAt: '2020-01-01T00:00:00.000Z',
    endAt: '2999-01-05T00:00:00.000Z',
    timezone: 'UTC',
    affectedLessons: [],
    activeHolds: [],
    canSave: true,
  });
  mockApi.updateTutorAway.mockResolvedValue(undefined);
  renderScreen('away');
  fireEvent.press(await screen.findByLabelText('Edit'));
  fireEvent.press(screen.getByLabelText('Check this time'));
  fireEvent.press(await screen.findByLabelText('Save changes'));
  expect(await screen.findByText('Away time updated.')).toBeTruthy();
  expect(mockApi.updateTutorAway).toHaveBeenCalledWith('org-1', 'away-1', {
    allDay: true,
    startDate: '2020-01-01',
    endDate: '2999-01-04',
    reason: 'Travel',
  });
});

const priceTable = {
  asOf: '2026-12-28',
  payCurrency: 'USD',
  academyCurrency: 'USD',
  familyCurrency: 'USD',
  familyCurrencies: [],
  showsFamilyPrices: false,
  gradeIds: ['grade_6'],
  subjects: [
    {
      subjectId: 'math',
      subject: 'Math',
      range: { minimumMinor: 3000, maximumMinor: 6000 },
      rows: [
        {
          gradeId: null,
          tutorPay: {
            current: { amountMinor: 4000, effectiveFrom: '2026-01-01' },
            upcoming: null,
          },
          tutorHourly: { amountMinor: 4000, source: 'tutor' },
        },
      ],
    },
  ],
};
const payRequest = {
  id: 'request-1',
  tutorProfileId: 'tutor-1',
  tutorDisplayName: 'Nimal',
  currency: 'USD',
  hourlyRateMinor: 4500,
  lines: [],
  needsReview: false,
  note: null,
  status: 'pending',
  createdAt: '2026-12-01T00:00:00.000Z',
  decidedAt: null,
  decisionReason: null,
  approvedCurrency: null,
  approvedHourlyRateMinor: null,
  approvedEffectiveMonth: null,
  billingCurrency: 'USD',
};

describe('Rates (ADR-043 §2)', () => {
  beforeEach(() => {
    mockApi.fetchOwnPriceTable.mockResolvedValue(priceTable);
    mockApi.fetchOwnPriceTableClasses.mockResolvedValue([]);
    mockApi.fetchOwnPayRequest.mockResolvedValue(null);
    mockApi.fetchOwnPayOptions.mockResolvedValue({ ranges: [], canAsk: true });
    mockApi.submitOwnPayRequest.mockResolvedValue(payRequest);
  });

  it('asks for a grade’s rate inside the academy’s range', async () => {
    renderScreen('rates');
    fireEvent.press(await screen.findByLabelText('Ask for a new Math rate'));
    fireEvent.press(screen.getByLabelText('Grades'));
    fireEvent.press(screen.getByLabelText('Grade 6'));
    fireEvent.changeText(screen.getByLabelText('Your rate (USD)'), '75');
    fireEvent.press(screen.getByLabelText('Send to the academy'));
    expect(screen.getByText(/Math pays \$30\.00 to \$60\.00 an hour/)).toBeTruthy();
    expect(mockApi.submitOwnPayRequest).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByLabelText('Your rate (USD)'), '50');
    fireEvent.press(screen.getByLabelText('Send to the academy'));
    expect(await screen.findByText(/Sent to the academy/)).toBeTruthy();
    expect(mockApi.submitOwnPayRequest).toHaveBeenCalledWith('org-1', {
      currency: 'USD',
      lines: [{ subjectId: 'math', gradeIds: ['grade_6'], hourlyRateMinor: 5000 }],
    });
  });

  it('shows where the pay asked for stands, and hides asking when the academy sets rates', async () => {
    mockApi.fetchOwnPayRequest.mockResolvedValue({
      ...payRequest,
      status: 'declined',
      decisionReason: 'Above the range for Math',
    });
    mockApi.fetchOwnPayOptions.mockResolvedValue({ ranges: [], canAsk: false });
    renderScreen('rates');
    expect(
      await screen.findByText(
        /Your request to be paid \$45\.00 an hour was declined: Above the range for Math\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Ask for a new Math rate')).toBeNull();
    expect(screen.getByText(/The academy sets tutors’ rates/)).toBeTruthy();
  });

  it('lists what each class pays', async () => {
    mockApi.fetchOwnPriceTableClasses.mockResolvedValue([
      {
        classroomId: 'class-a',
        classroom: 'Algebra with Maya',
        subjectId: 'math',
        gradeIds: ['grade_6'],
        tutorHourlyMinor: 5500,
      },
    ]);
    renderScreen('rates');
    expect(await screen.findByText('Algebra with Maya')).toBeTruthy();
    expect(screen.getByText('Math · Grade 6')).toBeTruthy();
    expect(screen.getByText('$55.00 an hour')).toBeTruthy();
  });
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
  renderScreen('cancellations');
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
  expect(screen.getByText('Waiting for the academy')).toBeTruthy();
  expect(screen.getByText(/^One late cancellation/)).toBeTruthy();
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
  renderScreen('invite');
  fireEvent.press(await screen.findByLabelText('Create link'));
  expect(await screen.findByText(/\/t\/ABCDEFGHJKMN$/)).toBeTruthy();
  expect(screen.getByText('1 family booked through your link.')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Share link'));
  expect(share).toHaveBeenCalledWith(
    expect.objectContaining({ url: expect.stringMatching(/\/t\/ABCDEFGHJKMN$/) }),
  );
  share.mockRestore();
});

it('tells a tutor when the academy hasn’t turned invitations on', async () => {
  mockInvite.fetchMyTutorInvite.mockResolvedValueOnce({
    allowed: false,
    link: null,
    familiesBooked: 0,
  });
  renderScreen('invite');
  expect(await screen.findByText(/hasn’t turned on invitations for you/)).toBeTruthy();
  expect(screen.queryByLabelText('Create link')).toBeNull();
});
