import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  LATE_CANCEL_ALLOWANCE_COPY,
  LESSON_CHANGE_COPY,
  type ClassScheduleVM,
} from '@iconicedu/shared-types';
import { lessonMoment } from '@/lib/billing/lesson-times';
import { ClassroomSessionsTab } from './classroom-sessions-tab';

jest.mock('@/providers/theme-provider', () => {
  const { lightColors } = require('@/lib/theme');
  return { useTheme: () => ({ colors: lightColors, isDark: false }) };
});
let mockViewingAsChild = false;
jest.mock('@/providers/family-view-provider', () => ({
  useFamilyView: () => ({ isViewingAsChild: mockViewingAsChild }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/lib/api/queries', () => ({ fetchSpaceChannelMetaByChannelId: jest.fn() }));
jest.mock('@/hooks/use-join-live-session', () => ({
  useJoinLiveSession: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock(
  'lucide-react-native',
  () =>
    new Proxy(
      {},
      { get: (_target, name) => (name === '__esModule' ? true : () => null) },
    ),
);
jest.mock('@/components/sheets/native-sheet', () => ({
  NativeSheet: function MockSheet({
    visible,
    children,
    onDidDismiss,
  }: {
    visible: boolean;
    children: React.ReactNode;
    onDidDismiss?: () => void;
  }) {
    const { useEffect, useRef } = require('react');
    const shown = useRef(false);
    useEffect(() => {
      if (shown.current && !visible) onDidDismiss?.();
      shown.current = visible;
    }, [visible, onDidDismiss]);
    return visible ? children : null;
  },
}));
let mockPickTime: ((date: Date) => void) | undefined;
jest.mock('@/components/messages/schedule-date-time-picker', () => ({
  ScheduleDateTimePicker: ({
    visible,
    onConfirm,
  }: {
    visible: boolean;
    onConfirm: (date: Date) => void;
  }) => {
    mockPickTime = visible ? onConfirm : undefined;
    return null;
  },
}));

const mockApi: Record<string, jest.Mock> = {
  fetchMyBillingFamilies: jest.fn(),
  fetchFamilyBillingSummary: jest.fn(),
  fetchFamilyMakeUps: jest.fn(),
  fetchMyLessons: jest.fn(),
  previewFamilyLessonSkip: jest.fn(),
  confirmFamilyLessonSkip: jest.fn(),
  previewFamilyMove: jest.fn(),
  fetchFamilyRescheduleOptions: jest.fn(),
  confirmFamilyReschedule: jest.fn(),
  fetchTutorRescheduleOptions: jest.fn(),
  checkTutorReschedule: jest.fn(),
  cancelTutorLesson: jest.fn(),
  rescheduleTutorLesson: jest.fn(),
};
jest.mock(
  '@/lib/api/billing',
  () =>
    new Proxy(
      {},
      {
        get: (_target, name) =>
          name === '__esModule'
            ? true
            : (...args: unknown[]) => mockApi[String(name)]!(...args),
      },
    ),
);

// Tomorrow, so the session is upcoming and in the month that opens first.
const occurrenceKey = new Date(Date.now() + 86_400_000).toISOString();
const endAt = new Date(Date.parse(occurrenceKey) + 3_600_000).toISOString();
const newTime = new Date(Date.parse(occurrenceKey) + 2 * 86_400_000).toISOString();
const ENROLLMENT = ['org-1', 'family-1', 'enrollment-1'] as const;

const schedule = {
  ids: { id: 'schedule-1', orgId: 'org-1' },
  title: 'Algebra',
  startAt: occurrenceKey,
  endAt,
  timezone: 'UTC',
  status: 'scheduled',
  visibility: 'class-members',
  participants: [],
  source: { kind: 'class_session', channelId: 'channel-1' },
} as unknown as ClassScheduleVM;

const lesson = {
  role: 'family',
  enrollmentId: 'enrollment-1',
  familyId: 'family-1',
  classroomId: 'room-1',
  classroomChannelId: 'channel-1',
  classroomTitle: 'Algebra',
  learnerName: 'Ari',
  scheduleId: 'schedule-1',
  occurrenceKey,
  startAt: occurrenceKey,
  endAt,
  moved: false,
  canReschedule: true,
  canCancel: true,
};

const skipPreview = {
  billable: false,
  coveredByAllowance: false,
  makeUpBy: null,
  estimatedCreditReturnMinor: 4000,
  currency: 'USD',
};

const clients: QueryClient[] = [];
function renderTab(schedules = [schedule]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(client);
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <ClassroomSessionsTab orgId="org-1" channelId="channel-1" schedules={schedules} />
    </QueryClientProvider>,
  );
  return invalidate;
}

const press = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole('button', { name }));

/** Opens the session's ⋯ menu and chooses from it. */
const choose = async (name: string) => {
  await press(/^Change /);
  await press(name);
};

beforeEach(() => {
  mockViewingAsChild = false;
  Object.values(mockApi).forEach((mock) => mock.mockReset());
  mockApi.fetchMyBillingFamilies.mockResolvedValue({
    families: [{ familyId: 'family-1', displayName: 'Lee', canManageBilling: true }],
    orgSlug: 'academy',
  });
  mockApi.fetchFamilyBillingSummary.mockResolvedValue({
    classrooms: [
      {
        enrollmentId: 'enrollment-1',
        classroomTitle: 'Algebra',
        learnerName: 'Ari',
        status: 'active',
        channelIds: ['channel-1'],
      },
    ],
  });
  mockApi.fetchFamilyMakeUps.mockResolvedValue([]);
  mockApi.fetchMyLessons.mockResolvedValue({ lessons: [lesson], until: newTime });
  mockApi.previewFamilyLessonSkip.mockResolvedValue(skipPreview);
  mockApi.confirmFamilyLessonSkip.mockResolvedValue({
    billingStatus: 'settled',
    creditReturnedMinor: 4500,
  });
  mockApi.previewFamilyMove.mockResolvedValue({ allowed: true, usesAllowance: false });
  mockApi.fetchFamilyRescheduleOptions.mockResolvedValue([
    { startAt: newTime, endAt: newTime },
  ]);
  mockApi.confirmFamilyReschedule.mockResolvedValue({});
});

afterEach(() => {
  while (clients.length) clients.pop()?.clear();
});

it('cancels a session with the reason the parent gave', async () => {
  const invalidate = renderTab();
  await choose('Cancel lesson');
  expect(await screen.findByText('Estimated credit returned: $40.00.')).toBeTruthy();
  expect(screen.getByText(LESSON_CHANGE_COPY.familyReasonNote)).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Reason (optional)'), '  Away that week ');
  expect(mockApi.confirmFamilyLessonSkip).not.toHaveBeenCalled();
  await press('Cancel lesson');

  expect(
    await screen.findByText('Lesson cancelled. $45.00 returned to your credit.'),
  ).toBeTruthy();
  expect(mockApi.confirmFamilyLessonSkip).toHaveBeenCalledWith(...ENROLLMENT, {
    occurrenceKey,
    operationKey: expect.stringMatching(/^skip:/),
    expectedBillable: false,
    expectedUsesAllowance: false,
    reason: 'Away that week',
  });
  for (const queryKey of [
    ['space-sessions'],
    ['my-lessons', 'org-1'],
    ['org-sessions', 'org-1'],
    ['family-billing-summary', 'org-1'],
  ])
    expect(invalidate).toHaveBeenCalledWith({ queryKey });
});

it('cancels without a reason, after saying the lesson is still charged', async () => {
  mockApi.previewFamilyLessonSkip.mockResolvedValue({ ...skipPreview, billable: true });
  mockApi.confirmFamilyLessonSkip.mockResolvedValue({ billingStatus: 'settled' });
  renderTab();
  await choose('Cancel lesson');
  expect(await screen.findByText('This lesson will still be charged.')).toBeTruthy();
  await press('Cancel lesson');
  expect(await screen.findByText('Lesson cancelled.')).toBeTruthy();
  const [, , , input] = mockApi.confirmFamilyLessonSkip.mock.calls[0]!;
  expect(input).toMatchObject({ expectedBillable: true });
  expect(input).not.toHaveProperty('reason');
});

it('keeps the reason and says what went wrong when cancelling fails', async () => {
  mockApi.confirmFamilyLessonSkip.mockRejectedValue(new Error('The terms changed.'));
  renderTab();
  await choose('Cancel lesson');
  fireEvent.changeText(await screen.findByLabelText('Reason (optional)'), 'Unwell');
  await press('Cancel lesson');
  expect(await screen.findByText('The terms changed.')).toBeTruthy();
  expect(screen.getByDisplayValue('Unwell')).toBeTruthy();
});

it('moves a session only once the new time is confirmed', async () => {
  renderTab();
  await choose('Reschedule');
  await press(lessonMoment(newTime));
  expect(mockApi.confirmFamilyReschedule).not.toHaveBeenCalled();
  await press('Confirm new time');
  expect(
    await screen.findByText(`Lesson moved to ${lessonMoment(newTime)}.`),
  ).toBeTruthy();
  expect(mockApi.confirmFamilyReschedule).toHaveBeenCalledWith(...ENROLLMENT, {
    occurrenceKey,
    startAt: newTime,
    operationKey: expect.stringMatching(/^reschedule:/),
    expectedUsesAllowance: false,
  });
});

it('says when a late move is no longer possible (ADR-020)', async () => {
  mockApi.previewFamilyMove.mockResolvedValue({ allowed: false, usesAllowance: false });
  renderTab();
  await choose('Reschedule');
  expect(await screen.findByText(LATE_CANCEL_ALLOWANCE_COPY.moveRefused)).toBeTruthy();
  expect(screen.queryByRole('button', { name: lessonMoment(newTime) })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Confirm new time' })).toBeNull();
});

it('offers another time or a free cancellation after the tutor moved the lesson', async () => {
  mockApi.fetchMyLessons.mockResolvedValue({
    lessons: [{ ...lesson, moved: true, freeAfterTutorMove: true }],
  });
  renderTab();
  expect(await screen.findByText(LESSON_CHANGE_COPY.familyTutorMoved(true))).toBeTruthy();
  await press(/^Change /);
  expect(screen.getByRole('button', { name: 'Pick another time' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Cancel free' })).toBeTruthy();
});

it('offers a make-up and an extra lesson even with no upcoming sessions (#370)', async () => {
  mockApi.fetchFamilyMakeUps.mockResolvedValue([
    { occurrenceKey, startAt: occurrenceKey, endAt, makeUpBy: '2027-01-24' },
  ]);
  renderTab([]);
  expect(await screen.findByText(/choose a time until Jan 24/)).toBeTruthy();
  expect(screen.getByText('Book an extra lesson')).toBeTruthy();
  expect(screen.getByText('No upcoming sessions')).toBeTruthy();
  await press('Choose a make-up time');
  await press(lessonMoment(newTime));
  await press('Confirm new time');
  await waitFor(() => expect(mockApi.confirmFamilyReschedule).toHaveBeenCalled());
  expect(mockApi.previewFamilyMove).not.toHaveBeenCalled();
});

it('offers nothing to a guardian who does not manage billing (#366)', async () => {
  mockApi.fetchMyBillingFamilies.mockResolvedValue({
    families: [{ familyId: 'family-1', displayName: 'Lee', canManageBilling: false }],
    orgSlug: 'academy',
  });
  mockApi.fetchMyLessons.mockResolvedValue({ lessons: [], until: newTime });
  renderTab();
  await waitFor(() => expect(mockApi.fetchMyLessons).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: /^Change / })).toBeNull();
  expect(screen.queryByText('Book an extra lesson')).toBeNull();
});

it('finds the lesson in any of the classroom’s channels', async () => {
  mockApi.fetchMyLessons.mockResolvedValue({
    lessons: [{ ...lesson, classroomChannelId: 'another-channel' }],
  });
  renderTab();
  expect(await screen.findByRole('button', { name: /^Change / })).toBeTruthy();
});

it('leaves out what the academy changes, and the whole menu when that is everything', async () => {
  mockApi.fetchMyLessons.mockResolvedValue({
    lessons: [{ ...lesson, canReschedule: false, academyHandles: ['move'] }],
  });
  renderTab();
  await press(/^Change /);
  expect(screen.queryByRole('button', { name: 'Reschedule' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Cancel lesson' })).toBeTruthy();
  screen.unmount();

  mockApi.fetchMyLessons.mockClear();
  mockApi.fetchMyLessons.mockResolvedValue({
    lessons: [
      {
        ...lesson,
        canReschedule: false,
        canCancel: false,
        academyHandles: ['move', 'cancel'],
      },
    ],
  });
  renderTab();
  await waitFor(() => expect(mockApi.fetchMyLessons).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: /^Change / })).toBeNull();
});

it('says when a lesson was already moved once', async () => {
  mockApi.fetchMyLessons.mockResolvedValue({
    lessons: [{ ...lesson, moved: true, canReschedule: false }],
  });
  renderTab();
  await press(/^Change /);
  expect(screen.getByText(LESSON_CHANGE_COPY.movedOnce)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Reschedule' })).toBeDisabled();
});

describe('for the tutor (ADR-042 §6)', () => {
  beforeEach(() => {
    mockApi.fetchMyBillingFamilies.mockResolvedValue({ families: [], orgSlug: null });
    mockApi.fetchMyLessons.mockResolvedValue({ lessons: [{ ...lesson, role: 'tutor' }] });
    mockApi.fetchTutorRescheduleOptions.mockResolvedValue([
      { startAt: newTime, endAt: newTime },
    ]);
    mockApi.cancelTutorLesson.mockResolvedValue({});
    mockApi.rescheduleTutorLesson.mockResolvedValue({});
  });

  it('cancels only with a reason', async () => {
    renderTab();
    await choose('Cancel lesson');
    expect(await screen.findByText(LESSON_CHANGE_COPY.tutorCancelTerms)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel lesson' })).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText('Reason for the family'), 'Unwell');
    await press('Cancel lesson');
    expect(
      await screen.findByText('Lesson cancelled. The family has been told.'),
    ).toBeTruthy();
    expect(mockApi.cancelTutorLesson).toHaveBeenCalledWith('org-1', 'enrollment-1', {
      occurrenceKey,
      reason: 'Unwell',
      operationKey: expect.any(String),
    });
    expect(mockApi.previewFamilyLessonSkip).not.toHaveBeenCalled();
  });

  it('moves a lesson to a time they pick outside their hours, once told', async () => {
    mockApi.checkTutorReschedule.mockResolvedValue({
      refusal: null,
      outsideAvailability: true,
    });
    renderTab();
    await choose('Reschedule');
    await press('Pick another time');
    fireEvent.changeText(screen.getByLabelText('Reason for the family'), 'A conference');
    expect(screen.getByRole('button', { name: 'Confirm new time' })).toBeDisabled();
    await act(async () => mockPickTime?.(new Date(newTime)));
    expect(await screen.findByText(LESSON_CHANGE_COPY.tutorOutsideHours)).toBeTruthy();
    await press('Confirm new time');
    await waitFor(() =>
      expect(mockApi.rescheduleTutorLesson).toHaveBeenCalledWith(
        'org-1',
        'enrollment-1',
        {
          occurrenceKey,
          startAt: newTime,
          reason: 'A conference',
          operationKey: expect.any(String),
          expectedOutsideAvailability: true,
        },
      ),
    );
  });

  it('says why a picked time cannot be used', async () => {
    mockApi.checkTutorReschedule.mockResolvedValue({
      refusal: 'The student has another lesson then.',
      outsideAvailability: false,
    });
    renderTab();
    await choose('Reschedule');
    await press('Pick another time');
    await act(async () => mockPickTime?.(new Date(newTime)));
    expect(await screen.findByText('The student has another lesson then.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirm new time' })).toBeDisabled();
  });
});

it('offers nothing in the child view', () => {
  mockViewingAsChild = true;
  renderTab();
  expect(mockApi.fetchMyBillingFamilies).not.toHaveBeenCalled();
  expect(screen.queryByText('Book an extra lesson')).toBeNull();
});
