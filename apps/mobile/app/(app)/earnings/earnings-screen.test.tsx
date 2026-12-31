import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TutorEarningsVM } from '@iconicedu/shared-types';
import { monthLabel } from '@/components/earnings/earnings-period';
import TutorEarningsScreen from './index';

const mockParams: { month?: string } = {};
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => mockParams,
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
const mockFetch = jest.fn();
jest.mock('@/lib/api/tutor-earnings', () => ({
  fetchMyTutorEarnings: (...args: unknown[]) => mockFetch(...args),
}));

const lesson = {
  key: 'l1',
  kind: 'lesson' as const,
  startAt: '2026-12-02T17:00:00.000Z',
  date: '2026-12-02',
  learnerName: 'Maya',
  subjectName: 'Algebra',
  classroomTitle: null,
  minutes: 60,
  status: 'earned' as const,
  statusReason: null,
  payMinor: 4000,
  payTiming: 'on_delivery' as const,
  familyPayment: null,
  payable: true,
  familyPriceMinor: null,
  locked: false,
};

const earnings: TutorEarningsVM = {
  tutorProfileId: 't1',
  periods: [
    {
      month: '2026-12',
      currency: 'USD',
      totals: {
        earnedMinor: 8000,
        pendingMinor: 0,
        scheduledMinor: 0,
        payableMinor: 4000,
        waitingMinor: 4000,
        adjustmentsMinor: 0,
        notPaidCount: 0,
      },
      payable: [lesson],
      waitingForFamilyPayment: [
        {
          ...lesson,
          key: 'l2',
          learnerName: 'Theo',
          payTiming: 'on_collection',
          familyPayment: 'pending',
          payable: false,
        },
      ],
      other: [],
      adjustments: [],
    },
  ],
  coverUpsOwed: [
    {
      id: 'c1',
      startAt: '2026-12-02T17:00:00.000Z',
      learnerName: 'Maya',
      missingMinutes: 15,
      deadline: '2027-01-01',
      status: 'owed',
      scheduledFor: null,
      overdue: true,
    },
  ],
  payouts: [],
};

function renderScreen() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TutorEarningsScreen />
    </QueryClientProvider>,
  );
}

describe('Tutor Earnings screen', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    delete mockParams.month;
  });

  it('shows payable and waiting groups and overdue cover-ups', async () => {
    mockFetch.mockResolvedValue(earnings);
    renderScreen();
    expect(await screen.findByText('December 2026')).toBeTruthy();
    expect(screen.getByText(/Billing is still experimental/)).toBeTruthy();
    expect(mockFetch).toHaveBeenCalledWith('org-1', undefined);
    expect(screen.getAllByText('Payable').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Waiting for family payment').length).toBe(2);
    expect(screen.getByText(/family payment pending/)).toBeTruthy();
    expect(screen.getByText(/15 minutes for Maya/)).toBeTruthy();
    expect(screen.getByText('Overdue')).toBeTruthy();
    expect(screen.queryByText(/family price/)).toBeNull();
  });

  it('loads the month a statement notice links to', async () => {
    mockParams.month = '2026-11';
    mockFetch.mockResolvedValue({ ...earnings, periods: [], coverUpsOwed: [] });
    renderScreen();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith('org-1', '2026-11'));
    expect(await screen.findByText('No lessons in this period yet.')).toBeTruthy();
  });

  it('shows an LKR-paid tutor their pay in LKR, and never the family price (ADR-026)', async () => {
    mockFetch.mockResolvedValue({
      ...earnings,
      coverUpsOwed: [],
      periods: [
        {
          ...earnings.periods[0]!,
          currency: 'LKR',
          payable: [
            {
              ...lesson,
              payMinor: 200_000,
              familyPriceMinor: 1500,
              familyPriceCurrency: 'USD',
            },
          ],
          waitingForFamilyPayment: [],
        },
      ],
    });
    renderScreen();
    expect(await screen.findByText(/LKR\s?2,000\.00/)).toBeTruthy();
    expect(screen.queryByText(/family price/)).toBeNull();
  });

  it('says how each unpaid lesson stands, and folds a long list', async () => {
    const other = Array.from({ length: 7 }, (_, index) => ({
      ...lesson,
      key: `o${index}`,
      learnerName: `Learner ${index}`,
      status: 'scheduled' as const,
    }));
    mockFetch.mockResolvedValue({
      ...earnings,
      coverUpsOwed: [],
      periods: [
        {
          ...earnings.periods[0]!,
          payable: [],
          waitingForFamilyPayment: [],
          other: [
            {
              ...other[0]!,
              kind: 'late_cancel',
              status: 'not_paid',
              statusReason: 'Learner absent',
            },
            ...other.slice(1),
          ],
        },
      ],
    });
    renderScreen();
    expect(await screen.findByText('Not paid')).toBeTruthy();
    expect(screen.getByText('Late cancellation')).toBeTruthy();
    expect(screen.getByText('Learner absent')).toBeTruthy();
    expect(screen.queryByText('Learner 6')).toBeNull();
    fireEvent.press(screen.getByText('Show all 7'));
    expect(screen.getByText('Learner 6')).toBeTruthy();
  });

  it('marks a payout staff cancelled, so it doesn’t read as paid', async () => {
    const payout = {
      id: 'p1',
      tutorProfileId: 't1',
      tutorName: null,
      currency: 'USD',
      amountMinor: 5000,
      paidOn: '2026-12-01',
      method: 'bank_transfer' as const,
      reference: 'REF-1',
      periodMonth: '2026-11',
      note: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      voided: null,
      replacesPayoutId: null,
      replacedByPayoutId: null,
    };
    mockFetch.mockResolvedValue({
      ...earnings,
      periods: [],
      payouts: [
        payout,
        {
          ...payout,
          id: 'p2',
          amountMinor: 7000,
          voided: { at: '2026-12-02T00:00:00.000Z', reason: 'Wrong tutor' },
        },
      ],
    });
    renderScreen();
    expect(await screen.findByText('$50.00')).toBeTruthy();
    expect(screen.getAllByText('Cancelled')).toHaveLength(1);
    expect(screen.getByText('$70.00')).toHaveStyle({
      textDecorationLine: 'line-through',
    });
    // Why is between staff.
    expect(screen.queryByText(/Wrong tutor/)).toBeNull();
  });

  it('labels months', () => {
    expect(monthLabel('2027-01')).toBe('January 2027');
  });
});
