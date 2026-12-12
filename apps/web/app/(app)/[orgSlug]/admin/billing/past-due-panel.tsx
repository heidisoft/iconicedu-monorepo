'use client';

import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { FilterDropdown } from '@iconicedu/web/components/admin/admin-filter-bar';
import { AdminTableCard } from '@iconicedu/web/components/admin/admin-table-card';

import { useCallback, useEffect, useState } from 'react';
import type { PastDueDecision, PastDueOverviewVM } from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { AdminField } from '@iconicedu/web/components/admin/admin-form';
import {
  operationKey,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { ActionStatus, useStaffAction } from './use-staff-action';
import { useBillingActions } from './billing-actions';

const DECISION_LABELS: Record<PastDueDecision, string> = {
  pause: 'Pause lessons',
  release: 'Release (lessons continue)',
  move_to_credit: 'Move to lesson credit',
};

const DECISION_DONE: Record<PastDueDecision, string> = {
  pause: 'Lessons paused. The family has been told, and reserved credit is released.',
  release: 'Released. Paused lessons from today are back on the schedule.',
  move_to_credit: 'Decision recorded.',
};

/**
 * TASK-017 and TASK-023: classrooms whose family has a top-up or bill past
 * due, where staff record a decision (pause, release, or move to lesson credit
 * from the next 1st) with a reason; and pay-after bookings from past-due
 * families waiting for approval. Every action is audited by the API.
 */
export function PastDuePanel({ ops }: { ops: BillingOperationsApi }) {
  const [type, setType] = useState('all');
  const [overview, setOverview] = useState<PastDueOverviewVM>();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [resumeOn, setResumeOn] = useState<Record<string, string>>({});
  const { busy, error, notice, run } = useStaffAction();
  // Deciding needs day-to-day billing; with view alone the lists are read-only.
  const { operate: canDecide } = useBillingActions();

  const load = useCallback(async () => {
    const result = await run(() => ops.pastDue(), {
      fallback: 'Could not load past-due classrooms.',
      keepMessages: true,
    });
    if (result) setOverview(result);
  }, [ops, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const reasonFor = (key: string) => reasons[key]?.trim() ?? '';

  async function decide(enrollmentId: string, decision: PastDueDecision) {
    const reason = reasonFor(enrollmentId);
    // Pause and release change the classroom's schedule (TASK-017); moving to
    // lesson credit is a payment option switch from the next 1st.
    const result = await run(
      () =>
        decision === 'move_to_credit'
          ? ops.decidePastDue(enrollmentId, {
              decision,
              reason,
              operationKey: operationKey('past-due'),
            })
          : ops.enforcePastDue(enrollmentId, {
              decision,
              reason,
              operationKey: operationKey('past-due'),
              ...(decision === 'pause' ? { resumeOn: resumeOn[enrollmentId] } : {}),
            }),
      { fallback: 'Could not record the decision.', done: DECISION_DONE[decision] },
    );
    if (result) await load();
  }

  async function approve(holdId: string) {
    const result = await run(() => ops.approvePastDueBooking(holdId, reasonFor(holdId)), {
      fallback: 'Could not approve the booking.',
      done: (outcome) =>
        outcome.confirmed
          ? 'Approved and booked.'
          : 'Approved. The time is no longer held, so the family books again.',
    });
    if (result) await load();
  }

  async function decline(holdId: string) {
    const result = await run(() => ops.declinePastDueBooking(holdId, reasonFor(holdId)), {
      fallback: 'Could not decline the booking.',
      done: 'Declined. The time is released and the family has been told.',
    });
    if (result) await load();
  }

  const reasonInput = (key: string, label: string) => (
    <AdminField id={`reason-${key}`} label={<>{label}</>}>
      <Input
        id={`reason-${key}`}
        value={reasons[key] ?? ''}
        maxLength={1000}
        onChange={(event) => setReasons({ ...reasons, [key]: event.target.value })}
      />
    </AdminField>
  );

  return (
    <section className="flex flex-col gap-4" aria-label="Past due">
      <ActionStatus error={error} notice={notice} />
      <AdminTableCard
        loading={busy}
        loadingLabel="Loading past-due items"
        toolbar={
          <FilterDropdown
            group={{
              label: 'Type',
              value: type,
              options: [
                { value: 'all', label: 'All types' },
                { value: 'classrooms', label: 'Past-due classrooms' },
                { value: 'approvals', label: 'Bookings awaiting approval' },
              ],
              onChange: setType,
            }}
          />
        }
      >
        <Table className={ADMIN_TABLE_CLASS} aria-label="Past due">
          <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
            <TableRow>
              <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Type</TableHead>
              <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Details</TableHead>
              <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {overview &&
              (type === 'classrooms' || overview.approvals.length === 0) &&
              (type === 'approvals' || overview.classrooms.length === 0) && (
                <TableRow>
                  <TableCell
                    colSpan={3}
                    className="py-10 text-center text-muted-foreground"
                  >
                    No past-due items match.
                  </TableCell>
                </TableRow>
              )}
            {type !== 'classrooms' &&
              overview?.approvals.map((request) => (
                <TableRow key={request.holdId}>
                  <TableCell>Booking awaiting approval</TableCell>
                  <TableCell>
                    <p className="font-medium">
                      {request.familyName ?? 'Family'}
                      {request.learnerName ? ` · ${request.learnerName}` : ''}
                    </p>
                    <p className="text-muted-foreground">
                      Pay after lessons, asked {request.requestedAt.slice(0, 10)} with{' '}
                      {formatMinor(request.pastDueMinor, request.currency)} past due. Held
                      until {new Date(request.expiresAt).toLocaleString()}.
                    </p>
                  </TableCell>
                  <TableCell className="space-y-2">
                    {canDecide && reasonInput(request.holdId, 'Reason for your decision')}
                    {canDecide && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          disabled={busy || reasonFor(request.holdId).length < 3}
                          onClick={() => void approve(request.holdId)}
                        >
                          Approve booking
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy || reasonFor(request.holdId).length < 3}
                          onClick={() => void decline(request.holdId)}
                        >
                          Decline booking
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            {type !== 'approvals' &&
              overview?.classrooms.map((row) => (
                <TableRow key={row.enrollmentId}>
                  <TableCell>Past-due classroom</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {row.familyName ?? 'Family'} · {row.learnerName ?? 'Learner'} ·{' '}
                        {row.classroomTitle ?? 'Classroom'}
                      </span>
                      <Badge variant={row.pastGrace ? 'destructive' : 'secondary'}>
                        {row.pastGrace ? 'Past grace' : 'In grace'}
                      </Badge>
                      {row.status === 'paused' ? (
                        <Badge variant="outline">Paused</Badge>
                      ) : null}
                    </div>
                    <p className="text-muted-foreground">
                      {formatMinor(row.pastDueMinor, row.currency)} past due since{' '}
                      {row.oldestDueDate} ·{' '}
                      {row.paymentOption === 'lesson_credit'
                        ? 'Lesson credit'
                        : 'Pay after lessons'}
                    </p>
                    {row.lastDecision ? (
                      <p className="text-muted-foreground">
                        Last decision: {DECISION_LABELS[row.lastDecision.decision]} on{' '}
                        {row.lastDecision.decidedAt.slice(0, 10)} (
                        {row.lastDecision.reason})
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="space-y-2">
                    {canDecide && reasonInput(row.enrollmentId, 'Reason')}
                    {canDecide && row.status !== 'paused' ? (
                      <AdminField
                        id={`resume-${row.enrollmentId}`}
                        label="Lessons resume on (for a pause)"
                      >
                        <Input
                          id={`resume-${row.enrollmentId}`}
                          type="date"
                          value={resumeOn[row.enrollmentId] ?? ''}
                          onChange={(event) =>
                            setResumeOn({
                              ...resumeOn,
                              [row.enrollmentId]: event.target.value,
                            })
                          }
                        />
                      </AdminField>
                    ) : null}
                    {canDecide && (
                      <div className="flex flex-wrap gap-2">
                        {(Object.keys(DECISION_LABELS) as PastDueDecision[])
                          .filter(
                            (decision) =>
                              !(
                                decision === 'move_to_credit' &&
                                row.paymentOption === 'lesson_credit'
                              ) &&
                              !(decision === 'pause' && row.status === 'paused') &&
                              !(decision === 'release' && row.status !== 'paused'),
                          )
                          .map((decision) => (
                            <Button
                              key={decision}
                              size="sm"
                              variant="outline"
                              disabled={
                                busy ||
                                reasonFor(row.enrollmentId).length < 3 ||
                                (decision === 'pause' && !resumeOn[row.enrollmentId])
                              }
                              onClick={() => void decide(row.enrollmentId, decision)}
                            >
                              {DECISION_LABELS[decision]}
                            </Button>
                          ))}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </AdminTableCard>
    </section>
  );
}
