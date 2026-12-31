import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ATTENDANCE_UNDO_MS,
  type ClassSessionCompletionDisputeCategory,
  type RecordSessionAttendancePayload,
} from '@iconicedu/shared-types';
import {
  confirmSessionForEveryone,
  recordSessionAttendance,
  reportSessionProblem,
  undoSessionAttendance,
  undoSessionConfirmation,
} from '@/lib/api/attendance';
import type { StaffSession } from '@/lib/sessions/completed-sessions';
import { useToast } from '@/providers/toast-provider';

export type AttendanceUndo = {
  message: string;
  run: () => Promise<unknown>;
  undone: string;
};

const messageOf = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : fallback;

/**
 * What staff do about a session, and the minute they have to undo it. `record` and
 * `report` reject when they fail, for their sheets to show why.
 */
export function useStaffAttendance() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [undo, setUndo] = useState<AttendanceUndo | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const offerUndo = useCallback((next: AttendanceUndo | null) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = next ? setTimeout(() => setUndo(null), ATTENDANCE_UNDO_MS) : null;
    setUndo(next);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: ['session-completions'] }),
    [queryClient],
  );

  const offerConfirmationUndo = useCallback(
    ({ session: { orgId, scheduleId, occurrenceKey } }: StaffSession) =>
      offerUndo({
        message: 'Session confirmed.',
        run: () => undoSessionConfirmation({ orgId, scheduleId, occurrenceKey }),
        undone: 'Confirmation undone',
      }),
    [offerUndo],
  );

  const record = useCallback(
    async (staff: StaffSession, input: RecordSessionAttendancePayload) => {
      const { orgId } = staff.session;
      const { undoable, waitingForBilling, undoId } = await recordSessionAttendance(
        orgId,
        input,
      );
      refresh();
      if (undoable) return offerConfirmationUndo(staff);
      const message = waitingForBilling
        ? 'Sent for approval. The family isn’t charged until then.'
        : 'Attendance recorded. Billing follows it in about a minute.';
      if (!undoId) {
        // An earlier session's Undo must not look like it belongs to this one.
        offerUndo(null);
        toast.success(message);
        return;
      }
      offerUndo({
        message,
        run: () => undoSessionAttendance(orgId, undoId),
        undone: 'Undone. Nothing was charged or returned.',
      });
    },
    [offerConfirmationUndo, offerUndo, refresh, toast],
  );

  const confirm = useCallback(
    async (staff: StaffSession) => {
      const { id, orgId, scheduleId, occurrenceKey } = staff.session;
      setConfirmingId(id);
      try {
        await confirmSessionForEveryone({ orgId, scheduleId, occurrenceKey });
        refresh();
        offerConfirmationUndo(staff);
      } catch (cause) {
        toast.error(messageOf(cause, 'Unable to confirm session.'));
      } finally {
        setConfirmingId(null);
      }
    },
    [offerConfirmationUndo, refresh, toast],
  );

  const report = useCallback(
    async (
      { session: { orgId, scheduleId, occurrenceKey } }: StaffSession,
      disputeCategory: ClassSessionCompletionDisputeCategory,
      reason: string | null,
    ) => {
      await reportSessionProblem({
        orgId,
        scheduleId,
        occurrenceKey,
        disputeCategory,
        disputeReason: reason ?? undefined,
      });
      refresh();
      toast.success('Session reported');
    },
    [refresh, toast],
  );

  const runUndo = useCallback(async () => {
    if (!undo || undoing) return;
    setUndoing(true);
    try {
      await undo.run();
      toast.success(undo.undone);
    } catch (cause) {
      toast.error(messageOf(cause, 'Unable to undo this.'));
    } finally {
      offerUndo(null);
      setUndoing(false);
      refresh();
    }
  }, [offerUndo, refresh, toast, undo, undoing]);

  return { undo, undoing, runUndo, confirmingId, record, confirm, report };
}
