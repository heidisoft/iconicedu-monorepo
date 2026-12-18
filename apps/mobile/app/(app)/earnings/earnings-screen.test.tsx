import React from 'react';
import { render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TutorEarningsVM } from '@iconicedu/shared-types';
import TutorEarningsScreen, { monthLabel } from './index';

const mockParams: { month?: string } = {};
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('lucide-react-native', () => ({ ChevronLeft: () => null }));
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
  showsFamilyPrice: false,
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
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
    expect(mockFetch).toHaveBeenCalledWith('org-1', undefined);
    expect(screen.getAllByText('Payable').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Waiting for family payment').length).toBe(2);
    expect(screen.getByText(/family payment pending/)).toBeTruthy();
    expect(screen.getByText(/15 minutes for Maya/)).toBeTruthy();
    expect(screen.getByText(/\(overdue\)/)).toBeTruthy();
    expect(screen.queryByText(/family price/)).toBeNull();
  });

  it('loads the month a statement notice links to', async () => {
    mockParams.month = '2026-11';
    mockFetch.mockResolvedValue({ ...earnings, periods: [], coverUpsOwed: [] });
    renderScreen();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith('org-1', '2026-11'));
    expect(await screen.findByText('No lessons in this period yet.')).toBeTruthy();
  });

  it('shows an LKR-paid tutor their pay in LKR and the family price in USD (ADR-026)', async () => {
    mockFetch.mockResolvedValue({
      ...earnings,
      showsFamilyPrice: true,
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
    expect(
      screen.getByText(/family price (US)?\$15\.00|family price USD\s?15\.00/),
    ).toBeTruthy();
  });

  it('labels months', () => {
    expect(monthLabel('2027-01')).toBe('January 2027');
  });
});
