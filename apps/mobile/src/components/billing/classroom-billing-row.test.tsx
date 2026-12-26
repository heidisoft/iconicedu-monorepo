import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClassroomBillingRow } from './classroom-billing-row';

const mockApi = {
  fetchMyBillingFamilies: jest.fn(),
  fetchFamilyBillingSummary: jest.fn(),
};
jest.mock('@/lib/api/billing', () => ({
  fetchMyBillingFamilies: (...args: unknown[]) => mockApi.fetchMyBillingFamilies(...args),
  fetchFamilyBillingSummary: (...args: unknown[]) =>
    mockApi.fetchFamilyBillingSummary(...args),
}));

const colors = { text: '#000', textMuted: '#666', border: '#ddd' };

function renderRow(onOpen = jest.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <ClassroomBillingRow
        orgId="org-1"
        channelId="channel-1"
        colors={colors}
        onOpen={onOpen}
      />
    </QueryClientProvider>,
  );
  return onOpen;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockApi.fetchMyBillingFamilies.mockResolvedValue({
    families: [
      { familyId: 'family-0', displayName: 'Other', canManageBilling: false },
      { familyId: 'family-1', displayName: 'Lee', canManageBilling: true },
    ],
    orgSlug: 'iconic',
  });
});

it('shows what the classroom costs and opens Billing on it (TASK-022)', async () => {
  mockApi.fetchFamilyBillingSummary.mockResolvedValue({
    familyId: 'family-1',
    accounts: [],
    onlinePayments: true,
    classrooms: [
      {
        enrollmentId: 'enrollment-1',
        classroomId: 'room-1',
        classroomTitle: 'Algebra',
        learnerName: 'Maya',
        currency: 'USD',
        paymentOption: 'lesson_credit',
        status: 'active',
        lessonPriceMinor: 4500,
        reservedCreditMinor: 9000,
        channelIds: ['channel-1'],
      },
    ],
  });
  const onOpen = renderRow();
  expect(
    await screen.findByText('Lesson credit · $45.00 a lesson · $90.00 set aside'),
  ).toBeTruthy();
  // Only families this guardian manages billing for are read.
  expect(mockApi.fetchFamilyBillingSummary).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByLabelText('Billing for this classroom'));
  expect(onOpen).toHaveBeenCalledWith({ family: 'family-1', classroom: 'room-1' });
});

it('renders nothing for a classroom that is not booked through billing', async () => {
  mockApi.fetchFamilyBillingSummary.mockResolvedValue({
    familyId: 'family-1',
    accounts: [],
    onlinePayments: true,
    classrooms: [],
  });
  renderRow();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(screen.queryByLabelText('Billing for this classroom')).toBeNull();
});
