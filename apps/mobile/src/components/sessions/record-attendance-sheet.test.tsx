import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import type { SessionBilling } from '@iconicedu/shared-types';
import { lightColors } from '@/lib/theme';
import type { CompletedSessionRow } from '@/lib/sessions/completed-sessions';

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: require('@/lib/theme').lightColors }),
}));

import { RecordAttendanceSheet } from './record-attendance-sheet';

const student = (enrollmentId: string, learnerName: string) => ({
  enrollmentId,
  learnerName,
  billingStartDate: '2026-12-01',
  noShowBillable: true,
});

function show(billing: Partial<SessionBilling> = {}, onRecord = jest.fn(async () => {})) {
  const row = {
    id: 'r1',
    title: 'Algebra',
    startsAt: '2026-12-08T15:00:00.000Z',
    staff: {
      session: { scheduleId: 's1', occurrenceKey: '2026-12-08T15:00:00.000Z' },
      billing: {
        students: [student('e1', 'Ava')],
        decisions: [],
        proposal: null,
        canDecide: false,
        ...billing,
      },
      scheduledMinutes: 60,
      settled: false,
    },
  } as unknown as CompletedSessionRow;
  const screen = render(
    <RecordAttendanceSheet
      row={row}
      colors={lightColors}
      onClose={jest.fn()}
      onRecord={onRecord}
    />,
  );
  const press = (label: string) =>
    act(async () => {
      fireEvent.press(screen.getByLabelText(label));
    });
  const sent = () => (onRecord.mock.calls[0] as unknown[] | undefined)?.[1];
  return { screen, press, sent };
}

it('records a full lesson without a reason', async () => {
  const { press, sent } = show();
  await press('Record attendance');
  expect(sent()).toEqual({
    scheduleId: 's1',
    occurrenceKey: '2026-12-08T15:00:00.000Z',
    outcome: 'completed',
    absentEnrollmentIds: undefined,
    verifiedMinutes: 60,
    reason: undefined,
  });
});

it('sends an absence for approval, with a reason', async () => {
  const { screen, press, sent } = show();
  await press('The student did not attend');
  expect(screen.getByText(/This needs approval/)).toBeTruthy();
  await press('Send for approval');
  expect(screen.getByText('Give a reason, in a few words.')).toBeTruthy();
  expect(sent()).toBeUndefined();

  fireEvent.changeText(screen.getByLabelText('Reason'), ' The tutor waited ');
  await press('Send for approval');
  expect(sent()).toMatchObject({
    outcome: 'no_show',
    verifiedMinutes: undefined,
    reason: 'The tutor waited',
  });
});

it('opens Review with the answer filled in', async () => {
  const { screen, press, sent } = show({
    canDecide: true,
    proposal: {
      scheduleId: 's1',
      occurrenceKey: '2026-12-08T15:00:00.000Z',
      outcome: 'completed',
      absentEnrollmentIds: [],
      verifiedMinutes: 30,
      reason: 'Ended early',
      recordedByName: 'Sam',
      recordedAt: '2026-12-08T17:00:00.000Z',
    },
  });
  expect(screen.getByText(/Sam recorded this\. Nobody is charged/)).toBeTruthy();
  expect(screen.getByLabelText('Minutes taught').props.value).toBe('30');
  await press('Record attendance');
  expect(sent()).toMatchObject({ verifiedMinutes: 30, reason: 'Ended early' });
});

it('takes who missed a group class, but not everybody', async () => {
  const { screen, press, sent } = show({
    canDecide: true,
    students: [student('e1', 'Ava'), student('e2', 'Ben')],
  });
  fireEvent.changeText(screen.getByLabelText('Reason'), 'Ill today');
  await press('Ava');
  await press('Ben');
  await press('Record attendance');
  expect(screen.getByText(/Nobody is ticked/)).toBeTruthy();
  await press('Ava. Missed it, still charged');
  await press('Record attendance');
  expect(sent()).toMatchObject({ outcome: 'completed', absentEnrollmentIds: ['e2'] });
});

it('keeps the answer and says why it could not be saved', async () => {
  const { screen, press } = show(
    {},
    jest.fn(async () => {
      throw new Error('This session changed. Reload it.');
    }),
  );
  await press('Record attendance');
  expect(screen.getByText('This session changed. Reload it.')).toBeTruthy();
  expect(screen.getByLabelText('Record attendance')).toBeEnabled();
});
