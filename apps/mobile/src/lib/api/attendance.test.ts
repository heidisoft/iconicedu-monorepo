import {
  confirmSessionForEveryone,
  fetchSessionAttendanceBilling,
  recordSessionAttendance,
  reportSessionProblem,
  undoSessionAttendance,
  undoSessionConfirmation,
} from './attendance';
import { apiGet, apiPost } from '@/lib/api/http-client';

jest.mock('@/lib/api/http-client', () => ({ apiGet: jest.fn(), apiPost: jest.fn() }));

const session = { orgId: 'o1', scheduleId: 's1', occurrenceKey: '2026-12-08T15:00:00Z' };

it('reads and records attendance through the API', () => {
  fetchSessionAttendanceBilling('o1');
  expect(apiGet).toHaveBeenCalledWith('/booking/o1/admin/attendance/billing');

  const input = { scheduleId: 's1', occurrenceKey: 'k', outcome: 'no_show' as const };
  recordSessionAttendance('o1', input);
  expect(apiPost).toHaveBeenLastCalledWith('/booking/o1/admin/attendance', input);

  undoSessionAttendance('o1', 'd1');
  expect(apiPost).toHaveBeenLastCalledWith('/booking/o1/admin/attendance/undo', {
    decisionId: 'd1',
  });
});

it('confirms, undoes and reports sessions nobody is billed for', () => {
  confirmSessionForEveryone(session);
  expect(apiPost).toHaveBeenLastCalledWith(
    '/session-completions/admin/confirm-occurrence',
    session,
  );
  undoSessionConfirmation(session);
  expect(apiPost).toHaveBeenLastCalledWith(
    '/session-completions/admin/undo-occurrence',
    session,
  );
  reportSessionProblem({ ...session, disputeCategory: 'other' });
  expect(apiPost).toHaveBeenLastCalledWith(
    '/session-completions/admin/dispute-occurrence',
    { ...session, disputeCategory: 'other' },
  );
});
