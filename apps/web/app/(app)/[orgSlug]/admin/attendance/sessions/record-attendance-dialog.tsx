'use client';

import * as React from 'react';
import type {
  AdminSessionCompletionVM,
  AttendanceCorrection,
  RecordSessionAttendancePayload,
  SessionAttendanceBillingVM,
  SessionAttendanceDecisionVM,
  SessionAttendanceProposalVM,
  SessionBilledStudentVM,
} from '@iconicedu/shared-types';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Textarea,
} from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import {
  getCompletionParticipants,
  isOlderSession,
} from './session-attendance-analytics';

const DAY_MS = 86_400_000;

const DECISION_LABEL: Record<SessionAttendanceDecisionVM['decision'], string> = {
  delivered: 'Lesson took place',
  student_absent: 'Student did not attend',
  teacher_absent: 'Tutor did not attend',
  did_not_happen: 'Lesson did not happen',
  not_billable: 'Not charged',
};

export type SessionBilling = {
  students: SessionBilledStudentVM[];
  decisions: SessionAttendanceDecisionVM[];
  /** What attendance staff said, still waiting for approval. */
  proposal: SessionAttendanceProposalVM | null;
  /** Whether this person decides charges, or hands absences and short lessons over. */
  canDecide: boolean;
};

const OUTCOME_LABEL: Record<AttendanceCorrection, string> = {
  completed: 'Lesson took place',
  no_show: 'Student did not attend',
  tutor_absent: 'Tutor did not attend',
  did_not_happen: 'Lesson did not happen',
};

/** The session's billed students and what staff decided; null when nobody is billed for it. */
export function sessionBillingOf(
  row: AdminSessionCompletionVM,
  billing: SessionAttendanceBillingVM | null | undefined,
): SessionBilling | null {
  const start = Date.parse(row.occurrenceKey);
  // A day's margin: billing starts on a date in the class's own time zone.
  const students = (billing?.studentsBySchedule[row.scheduleId] ?? []).filter(
    (student) => Date.parse(student.billingStartDate) - DAY_MS <= start,
  );
  if (!students.length) return null;
  const ids = new Set(students.map((student) => student.enrollmentId));
  return {
    students,
    decisions: billing!.decisions.filter(
      (item) =>
        item.scheduleId === row.scheduleId &&
        Date.parse(item.occurrenceKey) === start &&
        ids.has(item.enrollmentId),
    ),
    proposal:
      billing!.proposals.find(
        (item) =>
          item.scheduleId === row.scheduleId && Date.parse(item.occurrenceKey) === start,
      ) ?? null,
    canDecide: billing!.canDecide,
  };
}

/** Whether somebody reported a problem that staff have not settled since. */
export function hasOpenReport(
  row: AdminSessionCompletionVM,
  decisions: SessionAttendanceDecisionVM[],
) {
  const decidedAt = Math.max(0, ...decisions.map((item) => Date.parse(item.recordedAt)));
  return getCompletionParticipants(row).some(
    (person) =>
      person.status === 'disputed' &&
      (!decidedAt ||
        (person.disputeDetails != null &&
          Date.parse(person.disputeDetails.disputedAt) >= decidedAt)),
  );
}

/** What staff recorded about a session, in a line per different outcome. */
export function RecordedAttendance({ students, decisions, proposal }: SessionBilling) {
  if (proposal) return <WaitingAttendance proposal={proposal} students={students} />;
  if (!decisions.length) return null;
  const names = new Map(students.map((item) => [item.enrollmentId, item.learnerName]));
  const byDecision = new Map<string, SessionAttendanceDecisionVM[]>();
  for (const item of decisions)
    byDecision.set(item.decision, [...(byDecision.get(item.decision) ?? []), item]);
  return (
    <div className="space-y-0.5 text-xs">
      {[...byDecision.values()].map((items) => (
        <p key={items[0]!.decision} className="font-medium">
          {DECISION_LABEL[items[0]!.decision]}
          {students.length > 1
            ? `: ${items.map((item) => names.get(item.enrollmentId)).join(', ')}`
            : ''}
        </p>
      ))}
      <p className="max-w-[16rem] whitespace-normal text-muted-foreground">
        {decisions[0]!.reason}
      </p>
    </div>
  );
}

/** What attendance staff recorded, in words. */
function proposalSummary(
  { outcome, verifiedMinutes, absentEnrollmentIds }: SessionAttendanceProposalVM,
  students: SessionBilledStudentVM[],
) {
  const missed = students
    .filter((student) => absentEnrollmentIds.includes(student.enrollmentId))
    .map((student) => student.learnerName);
  return [
    verifiedMinutes === null
      ? OUTCOME_LABEL[outcome]
      : `Lesson took place for ${verifiedMinutes} minutes`,
    ...(missed.length ? [`${missed.join(', ')} missed it`] : []),
  ].join(' · ');
}

function WaitingAttendance({
  proposal,
  students,
}: {
  proposal: SessionAttendanceProposalVM;
  students: SessionBilledStudentVM[];
}) {
  return (
    <div className="max-w-[16rem] space-y-0.5 whitespace-normal text-xs">
      <p className="font-medium text-warning">Waiting for approval</p>
      <p className="font-medium">{proposalSummary(proposal, students)}</p>
      <p className="text-muted-foreground">
        {proposal.recordedByName ? `${proposal.recordedByName}: ` : ''}
        {proposal.reason}
      </p>
    </div>
  );
}

function noShowEffect(students: SessionBilledStudentVM[]) {
  const charged = students.filter((student) => student.noShowBillable).length;
  if (charged === students.length) return 'The family is charged for the full lesson.';
  if (!charged) return 'The family isn’t charged.';
  return 'Some families are charged, by the rules of their booking.';
}

/**
 * Staff say what happened at a session whose families are billed: it settles the
 * session and decides the charge in one step. In a group class they tick who attended.
 * Staff who don't decide charges use the same form; an absence or a short lesson then
 * waits for an approver, who finds it filled in (ADR-044).
 */
export function RecordAttendanceDialog({
  row,
  billing,
  scheduledMinutes,
  settled,
  onRecord,
}: {
  row: AdminSessionCompletionVM;
  billing: SessionBilling;
  scheduledMinutes: number;
  /** Already confirmed or recorded, so this corrects it and needs a reason. */
  settled: boolean;
  /** Rejects with the message to show when it could not be saved. */
  onRecord: (input: RecordSessionAttendancePayload) => Promise<void>;
}) {
  const fid = React.useId();
  const { students, proposal, canDecide } = billing;
  const group = students.length > 1;
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  const [outcome, setOutcome] = React.useState<AttendanceCorrection>('completed');
  const [absent, setAbsent] = React.useState<string[]>([]);
  const [minutes, setMinutes] = React.useState('');
  const [reason, setReason] = React.useState('');

  const handleOpenChange = (next: boolean) => {
    if (saving) return;
    if (next) {
      // Starts from what is recorded now, so a correction changes only what is wrong.
      const recorded = billing.decisions;
      const missed = recorded.filter((item) => item.decision === 'student_absent');
      const delivered = recorded.find((item) => item.decision === 'delivered');
      const first = recorded[0]?.decision;
      setOutcome(
        delivered || !first
          ? 'completed'
          : first === 'teacher_absent'
            ? 'tutor_absent'
            : first === 'student_absent'
              ? 'no_show'
              : 'did_not_happen',
      );
      setAbsent(delivered ? missed.map((item) => item.enrollmentId) : []);
      setMinutes(
        String(delivered?.verifiedMinutes ?? row.verifiedMinutes ?? scheduledMinutes),
      );
      setReason('');
      if (proposal) {
        setOutcome(proposal.outcome);
        setAbsent(proposal.absentEnrollmentIds);
        setMinutes(String(proposal.verifiedMinutes ?? scheduledMinutes));
        setReason(proposal.reason);
      }
      setError('');
    }
    setOpen(next);
  };

  const completed = outcome === 'completed';
  const parsedMinutes = Number(minutes);
  const fullLesson = completed && !absent.length && parsedMinutes === scheduledMinutes;
  const reasonRequired = settled || !fullLesson;
  const handsOver = !canDecide && !fullLesson;
  const effectOf = (decided: string) =>
    canDecide ? decided : 'Whoever approves it decides whether the family is charged.';

  const options: Array<{ value: AttendanceCorrection; label: string; effect: string }> = [
    {
      value: 'completed',
      label: 'The lesson took place',
      effect: canDecide
        ? 'The family is charged for it.'
        : 'The family is charged for a full lesson.',
    },
    {
      value: 'no_show',
      label: group ? 'No students attended' : 'The student did not attend',
      effect: effectOf(noShowEffect(students)),
    },
    {
      value: 'tutor_absent',
      label: 'The tutor did not attend',
      effect: effectOf('The family isn’t charged.'),
    },
    {
      value: 'did_not_happen',
      label: 'The lesson did not happen',
      effect: effectOf('The family isn’t charged.'),
    },
  ];

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (completed && absent.length === students.length) {
      setError('Nobody is ticked. Choose “No students attended” instead.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onRecord({
        scheduleId: row.scheduleId,
        occurrenceKey: row.occurrenceKey,
        outcome,
        absentEnrollmentIds: completed && absent.length ? absent : undefined,
        verifiedMinutes: completed ? parsedMinutes : undefined,
        reason: reason.trim() || undefined,
      });
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not record attendance.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" type="button">
          {proposal && canDecide
            ? 'Review'
            : settled || proposal
              ? 'Change'
              : 'Record attendance'}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] space-y-4 overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>What happened at this lesson?</DialogTitle>
          <DialogDescription>
            {row.sessionTitle ?? 'Scheduled session'} ·{' '}
            {new Date(row.occurrenceKey).toLocaleString(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
          </DialogDescription>
        </DialogHeader>
        {proposal && canDecide ? (
          <p className="rounded-xl border border-warning/40 bg-warning/5 p-3 text-sm">
            {proposal.recordedByName ?? 'A staff member'} recorded this. Nobody is charged
            until you save it, as it is or changed.
          </p>
        ) : null}
        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
          <RadioGroup
            value={outcome}
            onValueChange={(value) => setOutcome(value as AttendanceCorrection)}
            disabled={saving}
            aria-label="What happened"
            className="gap-2"
          >
            {options.map((option) => (
              <Label
                key={option.value}
                htmlFor={`${fid}-${option.value}`}
                className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
              >
                <RadioGroupItem
                  id={`${fid}-${option.value}`}
                  value={option.value}
                  aria-describedby={`${fid}-${option.value}-effect`}
                  aria-label={option.label}
                  className="mt-0.5"
                />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">{option.label}</span>
                  <span
                    id={`${fid}-${option.value}-effect`}
                    className="block text-xs font-normal text-muted-foreground"
                  >
                    {option.effect}
                  </span>
                </span>
              </Label>
            ))}
          </RadioGroup>

          {completed && group ? (
            <fieldset className="space-y-2" disabled={saving}>
              <legend className="text-sm font-medium">Who attended</legend>
              {students.map((student) => (
                <label
                  key={student.enrollmentId}
                  className="flex items-start gap-2 text-sm"
                >
                  <AdminNativeCheckbox
                    checked={!absent.includes(student.enrollmentId)}
                    onChange={(event) =>
                      setAbsent((current) =>
                        event.target.checked
                          ? current.filter((id) => id !== student.enrollmentId)
                          : [...current, student.enrollmentId],
                      )
                    }
                  />
                  <span>
                    {student.learnerName}
                    {absent.includes(student.enrollmentId) ? (
                      <span className="text-muted-foreground">
                        {!canDecide
                          ? ' · missed it'
                          : student.noShowBillable
                            ? ' · missed it, still charged'
                            : ' · missed it, not charged'}
                      </span>
                    ) : null}
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {completed ? (
            <AdminField
              id={`${fid}-minutes`}
              label="Minutes taught"
              description={<>Scheduled for {scheduledMinutes} minutes.</>}
            >
              <Input
                id={`${fid}-minutes`}
                type="number"
                min={1}
                max={600}
                required
                value={minutes}
                onChange={(event) => setMinutes(event.target.value)}
                disabled={saving}
              />
            </AdminField>
          ) : null}

          <AdminField id={`${fid}-reason`} label="Reason" required={reasonRequired}>
            <Textarea
              id={`${fid}-reason`}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={saving}
              required={reasonRequired}
              minLength={3}
              maxLength={500}
              placeholder="What you were told or saw"
            />
          </AdminField>
          {handsOver ? (
            <p className="text-sm text-muted-foreground">
              This needs approval. The family isn’t charged until then.
            </p>
          ) : null}
          {isOlderSession(row.sessionEndAt) ? (
            <p className="text-sm text-warning">
              This lesson may already be billed or paid to the tutor. A change to a billed
              lesson goes on the family’s next bill, and the tutor’s pay is corrected too.
            </p>
          ) : null}
          <AdminFormStatus error={error} />
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={saving}>
                Cancel
              </Button>
            </DialogClose>
            <AdminSubmitButton pending={saving} pendingLabel="Recording…">
              {handsOver ? 'Send for approval' : 'Record attendance'}
            </AdminSubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
