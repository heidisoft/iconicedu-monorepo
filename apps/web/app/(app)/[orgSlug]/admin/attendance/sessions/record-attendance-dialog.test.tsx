import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AdminSessionCompletionVM,
  SessionAttendanceBillingVM,
  SessionAttendanceDecisionVM,
} from '@iconicedu/shared-types';
import { CompletedSessionsTable } from './completed-sessions-table';

const refresh = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ post }),
}));

const START = '2026-09-01T12:00:00.000Z';
const row: AdminSessionCompletionVM = {
  id: 'one',
  orgId: 'org',
  scheduleId: 'schedule',
  occurrenceKey: START,
  sessionEndAt: '2026-09-01T13:00:00.000Z',
  completedAt: '2026-09-01T13:10:00.000Z',
  studentNames: ['Mia'],
  completionMethod: 'pending',
  guardians: [],
  confirmedBy: [],
  participants: [
    { profileId: 't', displayName: 'Tutor', role: 'educator', status: 'pending' },
  ],
};
const student = (id: string, learnerName: string, noShowBillable = true) => ({
  enrollmentId: id,
  learnerName,
  billingStartDate: '2026-08-01',
  noShowBillable,
});
const decision = (
  enrollmentId: string,
  value: SessionAttendanceDecisionVM['decision'],
): SessionAttendanceDecisionVM => ({
  enrollmentId,
  scheduleId: 'schedule',
  occurrenceKey: START,
  decision: value,
  verifiedMinutes: value === 'delivered' ? 45 : null,
  reason: 'Tutor told us',
  recordedAt: '2026-09-02T10:00:00.000Z',
});

function show(
  billing: Partial<SessionAttendanceBillingVM>,
  over: Partial<AdminSessionCompletionVM> = {},
) {
  render(
    <CompletedSessionsTable
      rows={[{ ...row, ...over }]}
      schedules={[]}
      orgId="org"
      allowVerifiedDurationOverride
      billing={{
        studentsBySchedule: { schedule: [student('a', 'Mia')] },
        decisions: [],
        ...billing,
      }}
    />,
  );
}
const open = async (name = 'Record attendance') => {
  await userEvent.click(screen.getByRole('button', { name }));
  return screen.findByRole('dialog');
};
const save = (dialog: HTMLElement) =>
  userEvent.click(within(dialog).getByRole('button', { name: 'Record attendance' }));

beforeEach(() => {
  vi.clearAllMocks();
  post.mockResolvedValue({ undoable: false });
});

describe('recording attendance for a billed session', () => {
  it('records a full lesson in two clicks, with no reason', async () => {
    show({});
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    await save(await open());
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/booking/org/admin/attendance', {
        scheduleId: 'schedule',
        occurrenceKey: START,
        outcome: 'completed',
        absentEnrollmentIds: undefined,
        verifiedMinutes: 60,
        reason: undefined,
      }),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('says whether a no-show is charged, and needs a reason', async () => {
    show({ studentsBySchedule: { schedule: [student('a', 'Mia', false)] } });
    const dialog = await open();
    const option = within(dialog).getByRole('radio', {
      name: 'The student did not attend',
    });
    expect(option).toHaveAccessibleDescription('The family isn’t charged.');
    await userEvent.click(option);
    await save(dialog);
    expect(post).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Waited 20 minutes');
    await save(dialog);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/booking/org/admin/attendance',
        expect.objectContaining({
          outcome: 'no_show',
          verifiedMinutes: undefined,
          reason: 'Waited 20 minutes',
        }),
      ),
    );
  });

  it('records who missed a group lesson', async () => {
    show({
      studentsBySchedule: { schedule: [student('a', 'Mia'), student('b', 'Leo')] },
    });
    const dialog = await open();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Leo' }));
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Leo was ill');
    await save(dialog);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/booking/org/admin/attendance',
        expect.objectContaining({ outcome: 'completed', absentEnrollmentIds: ['b'] }),
      ),
    );
  });

  it('shows what was recorded and corrects it from there', async () => {
    show({
      studentsBySchedule: { schedule: [student('a', 'Mia'), student('b', 'Leo')] },
      decisions: [decision('a', 'delivered'), decision('b', 'student_absent')],
    });
    expect(screen.getByText('Lesson took place: Mia')).toBeInTheDocument();
    expect(screen.getByText('Student did not attend: Leo')).toBeInTheDocument();
    const dialog = await open('Change');
    expect(within(dialog).getByLabelText('Minutes taught')).toHaveValue(45);
    expect(within(dialog).getByRole('checkbox', { name: /Leo/ })).not.toBeChecked();
  });

  it('reopens a session reported after staff decided', () => {
    const reported = (disputedAt: string) => ({
      participants: [
        {
          ...row.participants![0]!,
          status: 'disputed' as const,
          disputeDetails: {
            category: 'other' as const,
            reason: null,
            rescheduleRequested: false,
            disputedAt,
          },
        },
      ],
    });
    const billing = { decisions: [decision('a', 'teacher_absent')] };
    show(billing, reported('2026-09-02T09:00:00.000Z'));
    expect(screen.queryByText(/Problem reported/)).toBeNull();
    show(billing, reported('2026-09-02T11:00:00.000Z'));
    expect(screen.getByText(/Problem reported/)).toBeInTheDocument();
  });

  it('keeps the dialog open with the reason it failed', async () => {
    post.mockRejectedValueOnce(new Error('Session not found'));
    show({});
    const dialog = await open();
    await save(dialog);
    expect(await within(dialog).findByText('Session not found')).toBeInTheDocument();
  });

  it('keeps plain confirmations for sessions nobody is billed for', () => {
    show({ studentsBySchedule: {} });
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record attendance' })).toBeNull();
  });
});
