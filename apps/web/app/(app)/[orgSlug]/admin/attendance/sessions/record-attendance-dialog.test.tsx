import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

const proposal = {
  scheduleId: 'schedule',
  occurrenceKey: START,
  outcome: 'completed' as const,
  absentEnrollmentIds: [],
  verifiedMinutes: 40,
  reason: 'Left early',
  recordedByName: 'Ada',
  recordedAt: '2026-09-02T12:00:00.000Z',
};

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
        proposals: [],
        canDecide: true,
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
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-05T00:00:00Z') });
  vi.clearAllMocks();
  post.mockResolvedValue({ undoable: false });
});
afterEach(() => vi.useRealTimers());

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

  it('offers to undo a decision for a minute', async () => {
    const { toast } = await import('sonner');
    const shown = vi.spyOn(toast, 'success');
    post.mockResolvedValue({ undoable: false, waitingForBilling: false, undoId: 'd1' });
    show({
      proposals: [{ ...proposal, outcome: 'tutor_absent', verifiedMinutes: null }],
    });
    await save(await open('Review'));
    await waitFor(() => expect(shown).toHaveBeenCalled());
    const options = shown.mock.calls[0]![1] as {
      duration: number;
      action: { onClick: () => void };
    };
    expect(options.duration).toBe(60_000);
    refresh.mockClear();
    options.action.onClick();
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(post).toHaveBeenLastCalledWith('/booking/org/admin/attendance/undo', {
      decisionId: 'd1',
    });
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

describe('attendance staff who do not decide charges (ADR-044)', () => {
  it('use the same form and send an absence for approval', async () => {
    post.mockResolvedValue({ undoable: false, waitingForBilling: true });
    show({ canDecide: false });
    const dialog = await open();
    expect(
      within(dialog).getByRole('button', { name: 'Record attendance' }),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('radio', { name: 'The student did not attend' }),
    );
    expect(within(dialog).getByText(/This needs approval/)).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Never joined');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Send for approval' }),
    );
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/booking/org/admin/attendance',
        expect.objectContaining({ outcome: 'no_show', reason: 'Never joined' }),
      ),
    );
  });

  it('give approvers their answer filled in', async () => {
    show({ proposals: [proposal] });
    expect(screen.getByText('Waiting for approval')).toBeTruthy();
    expect(screen.getByText('Lesson took place for 40 minutes')).toBeTruthy();
    const dialog = await open('Review');
    expect(within(dialog).getByLabelText('Minutes taught')).toHaveValue(40);
    expect(within(dialog).getByLabelText(/^Reason/)).toHaveValue('Left early');
    await save(dialog);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/booking/org/admin/attendance',
        expect.objectContaining({ verifiedMinutes: 40, reason: 'Left early' }),
      ),
    );
  });

  it('see the final decision, with nothing left to press', () => {
    show({ canDecide: false, decisions: [decision('a', 'teacher_absent')] });
    expect(screen.getByText('Tutor did not attend')).toBeTruthy();
    for (const name of ['Record attendance', 'Change', 'Confirm', 'Report a problem'])
      expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
    cleanup();
    show({ decisions: [decision('a', 'teacher_absent')] });
    expect(screen.getAllByRole('button', { name: /^Delete/ })).toHaveLength(2);
    cleanup();
    show({ canDecide: false });
    expect(screen.getAllByRole('button', { name: /^Delete/ })).toHaveLength(2);
  });

  it('leave sessions older than three months to approvers', async () => {
    vi.setSystemTime(new Date('2027-03-01T00:00:00Z'));
    show({ canDecide: false });
    expect(screen.getByText(/Only staff who approve attendance/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record attendance' })).toBeNull();
    cleanup();
    show({});
    expect(within(await open()).getByText(/may already be billed/)).toBeTruthy();
  });
});
