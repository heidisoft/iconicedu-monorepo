'use client';

import { AdminListPagination } from '@iconicedu/web/components/admin/admin-list-pagination';
import { ADMIN_TABLE_CLASS } from '@iconicedu/web/components/admin/admin-table';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Check,
  Clock,
  CircleAlert,
  Flag,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';
import { toUtcFromLocal } from '@iconicedu/utils';
import {
  getCompletionParticipants,
  isOlderSession,
} from './session-attendance-analytics';
import type {
  AdminSessionCompletionParticipantVM,
  AdminSessionCompletionVM,
  ClassSessionCompletionDisputeCategory,
  RecordSessionAttendancePayload,
  SessionAttendanceBillingVM,
} from '@iconicedu/shared-types';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  toast,
} from '@iconicedu/ui-web';
import {
  AdminField,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import {
  formatAttendanceDate,
  formatAttendanceDateTime,
  formatAttendanceDuration,
  formatAttendanceTimeOfDay,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/attendance/sessions/live-session-attendance.utils';
import {
  RecordAttendanceDialog,
  RecordedAttendance,
  hasOpenReport,
  sessionBillingOf,
} from './record-attendance-dialog';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { billingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import type { ScheduleOptionRow } from '@iconicedu/web/lib/api/schedules';

const PAGE_SIZE = 10;

const DISPUTE_CATEGORIES: {
  key: ClassSessionCompletionDisputeCategory;
  label: string;
}[] = [
  { key: 'did_not_happen', label: 'Session did not happen' },
  { key: 'teacher_absent', label: 'Teacher absent' },
  { key: 'student_absent', label: 'Student absent' },
  { key: 'technical_issue', label: 'Technical issue' },
  { key: 'other', label: 'Other' },
];

const DISPUTE_CATEGORY_LABELS = new Map(
  DISPUTE_CATEGORIES.map((option) => [option.key, option.label]),
);

const REPORTER_ROLE_LABELS: Record<string, string> = {
  educator: 'Tutor',
  guardian: 'Parent',
  child: 'Student',
  staff: 'Staff',
  observer: 'Observer',
};

// Scheduled length of the occurrence: end minus its start (occurrenceKey). Returns
// null when either bound is unparseable or non-positive — some backfilled rows
// carry no distinct end time, so end === start.
function getSessionDurationSeconds(row: AdminSessionCompletionVM) {
  const start = new Date(row.occurrenceKey).getTime();
  const end = new Date(row.sessionEndAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return null;
  }
  return (end - start) / 1000;
}

function getScheduledMinutes(row: AdminSessionCompletionVM) {
  const seconds = getSessionDurationSeconds(row);
  return seconds != null ? Math.round(seconds / 60) : 0;
}

// Every student across the given classrooms, deduplicated by profile —
// picking one first narrows the classroom list to just their classes, rather
// than making the admin hunt for the right classroom by name.
export function listScheduleStudentOptions(schedules: ScheduleOptionRow[]) {
  const byProfileId = new Map<string, string>();
  schedules.forEach((schedule) => {
    (schedule.participants ?? [])
      .filter((participant) => participant.role === 'child')
      .forEach((participant) => {
        byProfileId.set(
          participant.profile_id,
          participant.display_name?.trim() || 'Unnamed student',
        );
      });
  });
  return [...byProfileId.entries()]
    .map(([profileId, displayName]) => ({ profileId, displayName }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

// Classrooms the given student is a participant on; empty until a student is
// chosen, rather than falling back to showing every classroom.
export function filterSchedulesByStudent(
  schedules: ScheduleOptionRow[],
  studentProfileId: string,
) {
  if (!studentProfileId) return [];
  return schedules.filter((schedule) =>
    (schedule.participants ?? []).some(
      (participant) =>
        participant.role === 'child' && participant.profile_id === studentProfileId,
    ),
  );
}

// Lets an admin backfill a session that has no completion-check trail at all
// (e.g. the dispatcher never ran for it) — creates a full 'pending' row per
// tutor/parent/student on the chosen classroom's own roster, same as a normal
// live-dispatched session, so the real participants confirm/dispute it
// themselves rather than the admin asserting an outcome on their behalf.
function CreateSessionDialog({
  orgId,
  schedules,
}: {
  orgId: string;
  schedules: ScheduleOptionRow[];
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [studentProfileId, setStudentProfileId] = React.useState('');
  const [scheduleId, setScheduleId] = React.useState('');
  const formRef = React.useRef<HTMLFormElement | null>(null);

  const activeSchedules = schedules.filter((schedule) => schedule.status !== 'cancelled');
  const students = React.useMemo(
    () => listScheduleStudentOptions(activeSchedules),
    [activeSchedules],
  );
  const classroomOptions = React.useMemo(
    () => filterSchedulesByStudent(activeSchedules, studentProfileId),
    [activeSchedules, studentProfileId],
  );

  const handleStudentChange = (value: string) => {
    setStudentProfileId(value);
    setScheduleId('');
  };

  const handleOpenChange = (next: boolean) => {
    if (isSubmitting) return;
    setOpen(next);
    if (!next) {
      formRef.current?.reset();
      setStudentProfileId('');
      setScheduleId('');
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const date = String(formData.get('date') ?? '');
    const startTime = String(formData.get('startTime') ?? '');
    const endTime = String(formData.get('endTime') ?? '');
    const schedule = schedules.find((candidate) => candidate.id === scheduleId);

    if (!schedule) {
      toast.error('Choose a classroom');
      return;
    }

    const timezone = schedule.timezone ?? 'UTC';
    const occurrenceKey = toUtcFromLocal(date, startTime, timezone);
    const sessionEndAt = toUtcFromLocal(date, endTime, timezone);
    if (!occurrenceKey || !sessionEndAt) {
      toast.error('Enter a valid date, start time, and end time');
      return;
    }
    if (Date.parse(sessionEndAt) <= Date.parse(occurrenceKey)) {
      toast.error('End time must be after the start time');
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch('/api/admin/session-completions/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId,
          scheduleId: schedule.id,
          occurrenceKey,
          sessionEndAt,
        }),
      });
      const result = await response.json();
      if (!result?.success) {
        throw new Error(result?.message ?? 'Unable to create session.');
      }
      if (!result.createdCount) {
        toast.error('That session already has records for every participant.');
      } else {
        toast.success(
          result.skippedCount
            ? `Created ${result.createdCount} record(s); ${result.skippedCount} already existed`
            : `Created ${result.createdCount} record(s), awaiting confirmation`,
        );
        handleOpenChange(false);
        router.refresh();
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to create session.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" type="button">
          <Plus className="mr-1.5 size-3.5" />
          Add session
        </Button>
      </DialogTrigger>
      <DialogContent className="space-y-4 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a session manually</DialogTitle>
          <DialogDescription>
            Use this when a session happened but never got a completion record — e.g. the
            automatic check never ran for it. Creates a pending record for every tutor,
            parent, and student on the classroom&apos;s roster so they can confirm it
            themselves.
          </DialogDescription>
        </DialogHeader>
        <form
          ref={formRef}
          onSubmit={(event) => void handleSubmit(event)}
          className="space-y-4"
        >
          <AdminField id="create-session-student" label="Student">
            <Select
              value={studentProfileId}
              onValueChange={handleStudentChange}
              disabled={isSubmitting}
            >
              <SelectTrigger id="create-session-student" className="w-full">
                <SelectValue placeholder="Select a student" />
              </SelectTrigger>
              <SelectContent>
                {students.map((student) => (
                  <SelectItem key={student.profileId} value={student.profileId}>
                    {student.displayName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </AdminField>
          <AdminField id="create-session-classroom" label="Classroom">
            <Select
              value={scheduleId}
              onValueChange={setScheduleId}
              disabled={isSubmitting || !studentProfileId}
            >
              <SelectTrigger id="create-session-classroom" className="w-full">
                <SelectValue
                  placeholder={
                    studentProfileId ? 'Select a classroom' : 'Choose a student first'
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {classroomOptions.map((schedule) => (
                  <SelectItem key={schedule.id} value={schedule.id}>
                    {schedule.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </AdminField>
          <AdminField id="create-session-date" label="Session date" required>
            <Input
              id="create-session-date"
              name="date"
              type="date"
              required
              disabled={isSubmitting}
            />
          </AdminField>
          <div className="grid grid-cols-2 gap-3">
            <AdminField id="create-session-start" label="Start time" required>
              <Input
                id="create-session-start"
                name="startTime"
                type="time"
                required
                disabled={isSubmitting}
              />
            </AdminField>
            <AdminField id="create-session-end" label="End time" required>
              <Input
                id="create-session-end"
                name="endTime"
                type="time"
                required
                disabled={isSubmitting}
              />
            </AdminField>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={isSubmitting}>
                Cancel
              </Button>
            </DialogClose>
            <AdminSubmitButton
              pending={isSubmitting}
              pendingLabel="Creating…"
              disabled={!scheduleId}
            >
              Create session
            </AdminSubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Lets staff confirm a session with the actual verified duration instead of
// implicitly assuming the full scheduled length — e.g. a teacher who only ran
// 30 of a scheduled 60 minutes. Pre-filled with the scheduled duration so the
// common (full-length) case is still just one extra click; a note is only
// required once staff change the minutes to something else. Also doubles as
// dispute resolution: confirming a session a parent already reported as
// incomplete settles the dispute too (see adminConfirm in
// session-completions.service.ts), so this dialog is offered even when the
// occurrence has an open dispute.
function ConfirmSessionDialog({
  row,
  resolvesDispute,
  onSubmitted,
}: {
  row: AdminSessionCompletionVM;
  resolvesDispute: boolean;
  onSubmitted: () => void;
}) {
  const scheduledMinutes = getScheduledMinutes(row);
  const [open, setOpen] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [verifiedMinutes, setVerifiedMinutes] = React.useState(String(scheduledMinutes));
  const [note, setNote] = React.useState('');

  const handleOpenChange = (next: boolean) => {
    if (isSubmitting) return;
    setOpen(next);
    if (!next) {
      setVerifiedMinutes(String(scheduledMinutes));
      setNote('');
    }
  };

  const parsedMinutes = Number(verifiedMinutes);
  const isOverride = Number.isFinite(parsedMinutes) && parsedMinutes !== scheduledMinutes;

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!Number.isFinite(parsedMinutes) || parsedMinutes < 0) {
      toast.error('Enter a valid number of minutes');
      return;
    }
    if (isOverride && !note.trim()) {
      toast.error('Add a note explaining the change in duration');
      return;
    }
    setIsSubmitting(true);
    try {
      const response = await fetch('/api/admin/session-completions/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: row.orgId,
          scheduleId: row.scheduleId,
          occurrenceKey: row.occurrenceKey,
          verifiedMinutes: parsedMinutes,
          verificationNote: note.trim() || undefined,
        }),
      });
      const result = await response.json();
      if (!result?.success) {
        throw new Error(result?.message ?? 'Unable to confirm session.');
      }
      handleOpenChange(false);
      onSubmitted();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to confirm session.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" type="button">
          {resolvesDispute ? 'Confirm anyway' : 'Confirm'}
        </Button>
      </DialogTrigger>
      <DialogContent className="space-y-4 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Confirm this session</DialogTitle>
          <DialogDescription>
            {resolvesDispute
              ? 'This session was reported as a problem. Confirming settles the dispute — record how many minutes actually ran.'
              : 'Settles every open submission for this session as confirmed. Adjust the minutes if the session ran short.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
          <AdminField
            id="confirm-session-minutes"
            label="Verified minutes"
            description={<>Scheduled for {scheduledMinutes} minutes.</>}
          >
            <Input
              id="confirm-session-minutes"
              type="number"
              min={0}
              value={verifiedMinutes}
              onChange={(event) => setVerifiedMinutes(event.target.value)}
              disabled={isSubmitting}
            />
          </AdminField>
          <AdminField id="confirm-session-note" label="Note" required={isOverride}>
            <Textarea
              id="confirm-session-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              disabled={isSubmitting}
              maxLength={500}
              placeholder="Why the verified duration differs from the schedule…"
            />
          </AdminField>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={isSubmitting}>
                Cancel
              </Button>
            </DialogClose>
            <AdminSubmitButton pending={isSubmitting} pendingLabel="Confirming…">
              Confirm session
            </AdminSubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Lets staff report that a session had a problem (most commonly, neither the
// tutor nor the student showed up) directly from the admin table, instead of
// waiting for a participant to flag their own row. Settles every still-open
// row for the occurrence at once, same as staff confirm — the session simply
// won't need a participant confirm/dispute anymore once staff has acted on it.
function DisputeSessionDialog({
  row,
  onSubmitted,
}: {
  row: AdminSessionCompletionVM;
  onSubmitted: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [category, setCategory] =
    React.useState<ClassSessionCompletionDisputeCategory>('did_not_happen');
  const [reason, setReason] = React.useState('');

  const handleOpenChange = (next: boolean) => {
    if (isSubmitting) return;
    setOpen(next);
    if (!next) {
      setCategory('did_not_happen');
      setReason('');
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSubmitting(true);
    try {
      const response = await fetch('/api/admin/session-completions/dispute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: row.orgId,
          scheduleId: row.scheduleId,
          occurrenceKey: row.occurrenceKey,
          disputeCategory: category,
          disputeReason: reason.trim() || undefined,
        }),
      });
      const result = await response.json();
      if (!result?.success) {
        throw new Error(result?.message ?? 'Unable to report session.');
      }
      toast.success('Session reported');
      handleOpenChange(false);
      onSubmitted();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to report session.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" type="button">
          <AlertTriangle className="mr-1.5 size-3.5" />
          Report a problem
        </Button>
      </DialogTrigger>
      <DialogContent className="space-y-4 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Report a problem with this session</DialogTitle>
          <DialogDescription>
            Use this when a session has a problem nobody has flagged yet — e.g. neither
            the tutor nor the student showed up. This settles every open submission for
            the session as disputed.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
          <AdminField id="dispute-session-category" label="Reason">
            <Select
              value={category}
              onValueChange={(value) =>
                setCategory(value as ClassSessionCompletionDisputeCategory)
              }
              disabled={isSubmitting}
            >
              <SelectTrigger id="dispute-session-category" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DISPUTE_CATEGORIES.map((option) => (
                  <SelectItem key={option.key} value={option.key}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </AdminField>
          <AdminField id="dispute-session-reason" label="Notes">
            <Textarea
              id="dispute-session-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={isSubmitting}
              maxLength={500}
              placeholder="Any extra context for this report…"
            />
          </AdminField>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={isSubmitting}>
                Cancel
              </Button>
            </DialogClose>
            <AdminSubmitButton
              pending={isSubmitting}
              pendingLabel="Reporting…"
              variant="destructive"
            >
              Report session
            </AdminSubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CompletedSessionsTable({
  rows,
  schedules,
  orgId,
  allowVerifiedDurationOverride = false,
  showDisputeDetails = false,
  showCompletionReports = false,
  billing,
}: {
  rows: AdminSessionCompletionVM[];
  schedules: ScheduleOptionRow[];
  orgId: string;
  allowVerifiedDurationOverride?: boolean;
  showDisputeDetails?: boolean;
  /** `enable-session-completion-reports`: participant "wrongly marked complete" reports. */
  showCompletionReports?: boolean;
  /** Who is billed for the sessions, and whether this person decides what is charged. */
  billing?: SessionAttendanceBillingVM | null;
}) {
  const router = useRouter();
  const [page, setPage] = React.useState(1);
  const [confirmingId, setConfirmingId] = React.useState<string | null>(null);

  // Filters upstream replace `rows` with a new array, so reset back to page 1
  // whenever the underlying result set changes rather than stranding the user
  // on a page that may no longer exist.
  React.useEffect(() => {
    setPage(1);
  }, [rows]);

  // Mirrors UNDO_WINDOW_MS in the API's SessionCompletionsService — the server
  // is the real enforcement point, this just stops offering an action that
  // would fail once the window has definitely closed.
  const UNDO_WINDOW_MS = 60_000;

  const handleUndoStaffConfirm = async (row: AdminSessionCompletionVM) => {
    const response = await fetch('/api/admin/session-completions/undo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgId: row.orgId,
        scheduleId: row.scheduleId,
        occurrenceKey: row.occurrenceKey,
      }),
    });
    const result = await response.json();
    if (!result?.success) {
      throw new Error(result?.message ?? 'Unable to undo confirmation.');
    }
    router.refresh();
  };

  // Once staff confirms, every participant row for the occurrence flips to
  // 'confirmed' server-side, so this stops offering the action and the
  // teacher/parent's own confirm prompt stops resurfacing for it too. A brief
  // "Undo" action on the success toast lets an admin reverse a mis-click before
  // that state settles elsewhere (participant ratings, notifications, etc).
  const handleConfirmed = (row: AdminSessionCompletionVM) => {
    router.refresh();
    toast.success('Session confirmed', {
      duration: UNDO_WINDOW_MS,
      action: {
        label: 'Undo',
        onClick: () =>
          toast.promise(handleUndoStaffConfirm(row), {
            loading: 'Undoing confirmation…',
            success: 'Confirmation undone',
            error: (error) =>
              error instanceof Error ? error.message : 'Unable to undo confirmation.',
          }),
      },
    });
  };

  const handleRecordAttendance = async (
    row: AdminSessionCompletionVM,
    input: RecordSessionAttendancePayload,
  ) => {
    const api = billingOperationsApi(
      createApiClient(createSupabaseBrowserClient()),
      orgId,
    );
    const { undoable, waitingForBilling, undoId } =
      await api.recordSessionAttendance(input);
    if (undoable) {
      handleConfirmed(row);
      return;
    }
    router.refresh();
    toast.success(
      waitingForBilling
        ? 'Sent for approval. The family isn’t charged until then.'
        : 'Attendance recorded. Billing follows it in about a minute.',
      undoId
        ? {
            duration: UNDO_WINDOW_MS,
            action: {
              label: 'Undo',
              onClick: () =>
                toast.promise(
                  api.undoSessionAttendance(undoId).then(() => router.refresh()),
                  {
                    loading: 'Undoing…',
                    success: 'Undone. Nothing was charged or returned.',
                    error: (error) =>
                      error instanceof Error ? error.message : 'Unable to undo this.',
                  },
                ),
            },
          }
        : undefined,
    );
  };

  // Legacy path for when allowVerifiedDurationOverride is off: confirms with no
  // verifiedMinutes/verificationNote (the server then defaults to the full
  // scheduled duration), same as before ConfirmSessionDialog existed. Kept
  // alongside the dialog so the flag can gate the new fields without disabling
  // staff confirmation entirely. adminConfirm resolves 'disputed' rows the
  // same way it resolves 'pending'/'auto_confirmed' ones, so this also
  // doubles as the flag-off dispute-resolution action ("Confirm anyway").
  const handleStaffConfirm = async (row: AdminSessionCompletionVM) => {
    if (confirmingId) return;
    setConfirmingId(row.id);
    try {
      const response = await fetch('/api/admin/session-completions/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: row.orgId,
          scheduleId: row.scheduleId,
          occurrenceKey: row.occurrenceKey,
        }),
      });
      const result = await response.json();
      if (!result?.success) {
        throw new Error(result?.message ?? 'Unable to confirm session.');
      }
      handleConfirmed(row);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to confirm session.');
    } finally {
      setConfirmingId(null);
    }
  };

  // Removes a wrong entry rather than resolving a real one: either one
  // participant's submission (person given) or the whole occurrence's rows
  // (person omitted), for cleaning up bad data (e.g. an erroneous backfill).
  const [pendingDelete, setPendingDelete] = React.useState<{
    row: AdminSessionCompletionVM;
    person: AdminSessionCompletionParticipantVM | null;
  } | null>(null);
  const [deletingKey, setDeletingKey] = React.useState<string | null>(null);

  const handleDeleteSubmission = async () => {
    if (!pendingDelete || deletingKey) return;
    const { row, person } = pendingDelete;
    const key = `${row.id}|${person?.profileId ?? 'all'}`;
    setDeletingKey(key);
    try {
      const response = await fetch('/api/admin/session-completions/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: row.orgId,
          scheduleId: row.scheduleId,
          occurrenceKey: row.occurrenceKey,
          profileId: person?.profileId,
        }),
      });
      const result = await response.json();
      if (!result?.success) {
        throw new Error(result?.message ?? 'Unable to delete submission.');
      }
      toast.success(person ? 'Submission deleted' : 'Session entry deleted');
      setPendingDelete(null);
      router.refresh();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Unable to delete submission.',
      );
    } finally {
      setDeletingKey(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  return (
    <div className="w-full min-w-0 overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center justify-end border-b px-4 py-3">
        <CreateSessionDialog orgId={orgId} schedules={schedules} />
      </div>
      <Table className={ADMIN_TABLE_CLASS}>
        <TableHeader>
          <TableRow>
            <TableHead>Session</TableHead>
            <TableHead>Session time</TableHead>
            <TableHead>Confirmed by</TableHead>
            <TableHead>Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={4} className="h-32 text-center text-muted-foreground">
                No completed sessions match the selected filters.
              </TableCell>
            </TableRow>
          )}
          {pageRows.map((row) => {
            const participants = getCompletionParticipants(row);
            const hasDispute = participants.some(
              (person) => person.status === 'disputed',
            );
            const needsConfirmation = participants.some(
              (person) => person.status !== 'confirmed',
            );
            const billed = sessionBillingOf(row, billing);
            const openReport = hasOpenReport(row, billed?.decisions ?? []);
            const canDecide = billing?.canDecide ?? false;
            // Older sessions are probably billed already, so only approvers change them.
            const tooOld =
              billing?.canDecide === false && isOlderSession(row.sessionEndAt);
            // An approver's decision is final for everyone else, until a new report.
            const decided = Boolean(billed?.decisions.length) && !openReport;
            // Even after a new report, what a decision rests on is an approver's to delete.
            const canDelete = !tooOld && (canDecide || !billed?.decisions.length);
            return (
              <TableRow key={row.id}>
                <TableCell className="font-medium">
                  <p>{row.sessionTitle ?? 'Scheduled session'}</p>
                  <p className="text-xs font-normal text-muted-foreground">
                    {row.studentNames.join(', ') || '—'}
                  </p>
                </TableCell>
                <TableCell>
                  <p>{formatAttendanceDate(row.occurrenceKey)}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatAttendanceTimeOfDay(row.occurrenceKey)} –{' '}
                    {formatAttendanceTimeOfDay(row.sessionEndAt)} (
                    {formatAttendanceDuration(getSessionDurationSeconds(row))})
                  </p>
                  {row.verifiedMinutes != null &&
                    row.verifiedMinutes !== getScheduledMinutes(row) && (
                      <p
                        className="text-xs text-warning"
                        title={row.verificationNote ?? ''}
                      >
                        Verified: {row.verifiedMinutes} min
                      </p>
                    )}
                </TableCell>
                <TableCell>
                  <ul className="space-y-2">
                    {participants.map((person) => {
                      const confirmed = person.status === 'confirmed';
                      const disputed = person.status === 'disputed';
                      const Icon = confirmed ? Check : disputed ? CircleAlert : Clock;
                      const status = confirmed
                        ? 'Confirmed'
                        : disputed
                          ? 'Disputed'
                          : person.status === 'auto_confirmed'
                            ? 'Auto-confirmed; awaiting personal confirmation'
                            : 'Pending';
                      return (
                        <li
                          key={`${person.role}|${person.profileId}`}
                          className="flex items-start gap-2"
                        >
                          <Icon
                            aria-hidden="true"
                            className={`mt-0.5 size-4 shrink-0 ${confirmed ? 'text-primary' : 'text-muted-foreground'}`}
                          />
                          <div className="min-w-0 flex-1">
                            <p>
                              {person.displayName}{' '}
                              <span className="text-xs text-muted-foreground">
                                ({person.role === 'educator' ? 'Tutor' : 'Parent'}) ·{' '}
                                {status}
                              </span>
                            </p>
                            {person.rating != null && (
                              <p className="text-xs text-muted-foreground">
                                Rating: {person.rating.toFixed(1)} / 5
                              </p>
                            )}
                            {confirmed && person.confirmedByStaff && (
                              <p className="text-xs text-muted-foreground">
                                Confirmed by staff: {person.confirmedByStaff.displayName}{' '}
                                ·{' '}
                                {formatAttendanceDateTime(
                                  person.confirmedByStaff.confirmedAt,
                                )}
                              </p>
                            )}
                            {disputed && showDisputeDetails && person.disputeDetails && (
                              <HoverCard>
                                <HoverCardTrigger asChild>
                                  <p className="max-w-[16rem] cursor-default truncate text-xs text-muted-foreground">
                                    {DISPUTE_CATEGORY_LABELS.get(
                                      person.disputeDetails.category,
                                    ) ?? person.disputeDetails.category}
                                    {person.disputeDetails.reason
                                      ? `: ${person.disputeDetails.reason}`
                                      : ''}
                                    {person.disputeDetails.rescheduleRequested &&
                                      ' · Reschedule requested'}
                                  </p>
                                </HoverCardTrigger>
                                <HoverCardContent className="w-72 text-xs">
                                  <p className="font-medium text-foreground">
                                    {DISPUTE_CATEGORY_LABELS.get(
                                      person.disputeDetails.category,
                                    ) ?? person.disputeDetails.category}
                                  </p>
                                  {person.disputeDetails.reason && (
                                    <p className="mt-1 whitespace-normal text-muted-foreground">
                                      {person.disputeDetails.reason}
                                    </p>
                                  )}
                                  {person.disputeDetails.rescheduleRequested && (
                                    <p className="mt-1 text-muted-foreground">
                                      Reschedule requested
                                    </p>
                                  )}
                                </HoverCardContent>
                              </HoverCard>
                            )}
                          </div>
                          {canDelete && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 w-6 shrink-0 p-0 text-muted-foreground hover:text-destructive"
                              aria-label={`Delete ${person.displayName}'s submission`}
                              title="Delete this submission"
                              onClick={() => setPendingDelete({ row, person })}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {participants.length === 0 && '—'}
                  {showCompletionReports && (row.reports?.length ?? 0) > 0 && (
                    <ul
                      className="mt-3 space-y-1 border-t pt-2"
                      aria-label="Reported as wrongly marked complete"
                    >
                      {row.reports!.map((report) => (
                        <li
                          key={`report|${report.profileId}`}
                          className="flex items-start gap-2 text-xs text-warning"
                        >
                          <Flag aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                          <span>
                            {report.displayName} (
                            {REPORTER_ROLE_LABELS[report.role] ?? report.role}) reported
                            this as wrongly marked complete ·{' '}
                            {DISPUTE_CATEGORY_LABELS.get(report.category) ??
                              report.category}
                            {report.reason ? `: ${report.reason}` : ''} ·{' '}
                            {formatAttendanceDateTime(report.reportedAt)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </TableCell>
                <TableCell>
                  {billed ? (
                    <div className="mb-2 space-y-1">
                      <RecordedAttendance {...billed} />
                      {billed.proposal ? null : openReport ? (
                        <p className="max-w-[16rem] whitespace-normal text-xs text-warning">
                          Problem reported. Not charged until{' '}
                          {canDecide ? 'you record what happened' : 'staff settle it'}.
                        </p>
                      ) : !billed.decisions.length && !needsConfirmation ? (
                        <p className="text-xs text-muted-foreground">Confirmed</p>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    {tooOld ? (
                      <span className="max-w-[16rem] whitespace-normal text-xs text-muted-foreground">
                        Only staff who approve attendance can change a session older than
                        three months.
                      </span>
                    ) : billed && decided && !canDecide ? null : billed ? (
                      <>
                        <RecordAttendanceDialog
                          row={row}
                          billing={billed}
                          scheduledMinutes={getScheduledMinutes(row)}
                          settled={
                            !openReport &&
                            !billed.proposal &&
                            (billed.decisions.length > 0 || !needsConfirmation)
                          }
                          onRecord={(input) => handleRecordAttendance(row, input)}
                        />
                        {needsConfirmation &&
                          !hasDispute &&
                          !billed.proposal &&
                          !billed.decisions.length && (
                            <DisputeSessionDialog
                              row={row}
                              onSubmitted={() => router.refresh()}
                            />
                          )}
                      </>
                    ) : needsConfirmation ? (
                      allowVerifiedDurationOverride ? (
                        <>
                          {hasDispute && (
                            <span className="text-xs text-muted-foreground">
                              Dispute reported
                            </span>
                          )}
                          <ConfirmSessionDialog
                            row={row}
                            resolvesDispute={hasDispute}
                            onSubmitted={() => handleConfirmed(row)}
                          />
                          {!hasDispute && (
                            <DisputeSessionDialog
                              row={row}
                              onSubmitted={() => router.refresh()}
                            />
                          )}
                        </>
                      ) : hasDispute ? (
                        <>
                          <span className="text-xs text-muted-foreground">
                            Dispute reported
                          </span>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={confirmingId === row.id}
                            onClick={() => void handleStaffConfirm(row)}
                          >
                            {confirmingId === row.id ? (
                              <Loader2
                                className="size-4 animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              'Confirm anyway'
                            )}
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={confirmingId === row.id}
                            onClick={() => void handleStaffConfirm(row)}
                          >
                            {confirmingId === row.id ? (
                              <Loader2
                                className="size-4 animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              'Confirm'
                            )}
                          </Button>
                          <DisputeSessionDialog
                            row={row}
                            onSubmitted={() => router.refresh()}
                          />
                        </>
                      )
                    ) : (
                      <span className="text-xs text-muted-foreground">Confirmed</span>
                    )}
                    {canDelete && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                        aria-label="Delete this session entry"
                        title="Delete this session entry (wrong submission)"
                        onClick={() => setPendingDelete({ row, person: null })}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <AdminListPagination
        pageIndex={currentPage}
        pageCount={totalPages}
        total={rows.length}
        pageSize={PAGE_SIZE}
        onPageChange={setPage}
      />

      <AlertDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open && !deletingKey) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingDelete?.person
                ? `Delete ${pendingDelete.person.displayName}'s submission?`
                : 'Delete this session entry?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete?.person
                ? "This permanently removes this person's confirmation/rating for this session. Use this only to clean up a wrong or erroneous entry."
                : 'This permanently removes every submission for this session occurrence. Use this only to clean up a wrong or erroneous entry.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={Boolean(deletingKey)}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={Boolean(deletingKey)}
              onClick={() => void handleDeleteSubmission()}
            >
              {deletingKey ? (
                <>
                  <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />
                  Deleting…
                </>
              ) : (
                'Delete'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
