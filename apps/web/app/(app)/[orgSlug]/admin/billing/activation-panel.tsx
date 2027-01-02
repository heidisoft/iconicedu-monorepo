'use client';

import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import {
  AdminEmptyState,
  AdminTableCard,
} from '@iconicedu/web/components/admin/admin-table-card';
import { AdminTableRowsSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';

import { useCallback, useEffect, useState } from 'react';
import type {
  ActivatedClassroomVM,
  AddEarlierLessonsPayload,
  ClassroomActivationDryRunVM,
  ClassroomActivationPreviewVM,
  PreviewPastLessonsPayload,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { RefreshCw } from 'lucide-react';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { useBillingLookups } from '@iconicedu/web/components/admin/lookup-select';
import { ACTIVATION_ISSUE_LABELS } from '@iconicedu/shared-types';
import {
  ActivateForm,
  EarlierLessonsForm,
  type ActivationDates,
} from './activation-forms';
import { ActionStatus, useStaffAction } from './use-staff-action';

/** Staff choose the payer in the dialog; every other issue must be fixed first. */
function canActivate(classroom: ClassroomActivationPreviewVM) {
  return (
    classroom.billingFamilyIds.length > 0 &&
    classroom.issues.every((issue) => issue === 'multiple_billing_families')
  );
}

/** A group class is listed student by student, so its name includes the student. */
function activationName({ title, group, learnerName }: ClassroomActivationPreviewVM) {
  return group && learnerName ? `${title} (${learnerName})` : title;
}

const lessonCount = (count: number) => `${count} ${count === 1 ? 'lesson' : 'lessons'}`;

const COLUMNS = 5;

/** Family price and tutor pay for one lesson, or a dash when no price is set. */
function Price({ minor, currency }: { minor?: number; currency: string | null }) {
  return minor !== undefined && currency ? (
    <span className="tabular-nums">{formatMinor(minor, currency)}</span>
  ) : (
    <span className="text-muted-foreground">—</span>
  );
}

/** TASK-041: move existing classrooms onto monthly billing, with a dry run first. */
export function ActivationPanel({ ops }: { ops: BillingOperationsApi }) {
  const [dryRun, setDryRun] = useState<ClassroomActivationDryRunVM>();
  const [loading, setLoading] = useState(true);
  const [activating, setActivating] = useState<ClassroomActivationPreviewVM>();
  const [addingTo, setAddingTo] = useState<ActivatedClassroomVM>();
  const [lastDates, setLastDates] = useState<ActivationDates>();
  const { busy, error, notice, run, clear } = useStaffAction();
  const lookups = useBillingLookups(ops);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await run(() => ops.activationDryRun(), {
      fallback: 'Could not load classrooms awaiting activation.',
      keepMessages: true,
    });
    if (result) setDryRun(result);
    setLoading(false);
  }, [ops, run]);

  useEffect(() => {
    void load();
  }, [load]);

  async function activate(
    learningSpaceId: string,
    input: Parameters<BillingOperationsApi['activateClassroom']>[1],
  ) {
    const result = await run(() => ops.activateClassroom(learningSpaceId, input), {
      fallback: 'Could not start monthly billing for this classroom.',
      done: (outcome) =>
        outcome.regularBillingFrom
          ? `${lessonCount(outcome.pastLessons)} since ${outcome.billingStartDate} will be charged within minutes. Regular billing starts ${outcome.regularBillingFrom}.`
          : `Monthly billing starts ${outcome.billingStartDate}.`,
    });
    if (result) {
      setLastDates({
        billingStartDate: result.billingStartDate,
        regularBillingFrom: result.regularBillingFrom ?? '',
      });
      setActivating(undefined);
      await load();
    }
  }

  const preview = (learningSpaceId: string, input: PreviewPastLessonsPayload) =>
    run(() => ops.previewPastLessons(learningSpaceId, input), {
      fallback: 'Could not check the past lessons.',
    });

  async function addEarlier(learningSpaceId: string, input: AddEarlierLessonsPayload) {
    const result = await run(() => ops.addEarlierLessons(learningSpaceId, input), {
      fallback: 'Could not bring in earlier lessons for this classroom.',
      done: (outcome) =>
        `${lessonCount(outcome.pastLessons)} since ${outcome.billingStartDate} will be charged within minutes.`,
    });
    if (result) {
      setAddingTo(undefined);
      await load();
    }
  }

  const activated = dryRun?.activated ?? [];
  const classrooms = dryRun?.classrooms ?? [];
  const firstLoad = loading && !dryRun;

  return (
    <AdminEditorPanel
      title="Classrooms to activate"
      description={
        dryRun?.manualChecks.length
          ? dryRun.manualChecks.join(' ')
          : 'Move existing classrooms onto monthly billing. Each one is checked first; nothing is charged until billing starts.'
      }
    >
      {!activating && !addingTo && <ActionStatus error={error} notice={notice} />}

      {dryRun && !loading && classrooms.length === 0 ? (
        <AdminEmptyState
          title="Every classroom is already on monthly billing"
          description="Classrooms that still need activating will appear here."
        />
      ) : (
        <AdminTableCard
          loading={loading && !!dryRun}
          loadingLabel="Refreshing classrooms"
          toolbar={
            <>
              <p className="text-sm text-muted-foreground">
                {dryRun
                  ? `${dryRun.summary.ready} of ${dryRun.summary.classrooms} are ready.${
                      dryRun.truncated ? ' Only the first classrooms are shown.' : ''
                    }`
                  : 'Checking classrooms…'}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loading}
                onClick={() => void load()}
              >
                <RefreshCw className="size-4" aria-hidden />
                Refresh
              </Button>
            </>
          }
        >
          <Table
            className={ADMIN_TABLE_CLASS}
            aria-label="Classrooms awaiting activation"
          >
            <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
              <TableRow>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                  Classroom
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>
                  Family price / lesson
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>
                  Tutor pay / lesson
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Status</TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {firstLoad ? (
                <AdminTableRowsSkeleton
                  rows={4}
                  columns={COLUMNS}
                  label="Loading classrooms…"
                />
              ) : (
                classrooms.map((classroom) => (
                  <TableRow
                    key={`${classroom.learningSpaceId}:${classroom.learnerProfileId}`}
                    className={ADMIN_TABLE_ROW_CLASS}
                  >
                    <TableCell className="py-3 pl-6">
                      <p className="font-medium">{classroom.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {[
                          classroom.learnerName,
                          classroom.group ? 'Group class' : null,
                          classroom.lessonMinutes
                            ? `${classroom.lessonMinutes}-minute lessons`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </TableCell>
                    <TableCell>
                      <Price
                        minor={classroom.lessonPrice?.familyPriceMinor}
                        currency={classroom.currency}
                      />
                    </TableCell>
                    <TableCell>
                      <Price
                        minor={classroom.lessonPrice?.tutorPayMinor}
                        currency={classroom.currency}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {classroom.ready && <Badge>Ready</Badge>}
                        {classroom.issues.map((issue) => (
                          <Badge key={issue} variant="secondary">
                            {ACTIVATION_ISSUE_LABELS[issue]}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="pr-6 text-right">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!canActivate(classroom)}
                        aria-label={`Activate ${activationName(classroom)}`}
                        onClick={() => {
                          clear();
                          setActivating(classroom);
                        }}
                      >
                        Activate…
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </AdminTableCard>
      )}

      {activated.length > 0 && (
        <section className="space-y-3" aria-labelledby="activated-classrooms">
          <div>
            <h3 id="activated-classrooms" className="font-medium">
              Started, nothing charged yet
            </h3>
            <p className="text-sm text-muted-foreground">
              Lessons taught before the first day billed can still be brought in.
            </p>
          </div>
          <ul className="divide-y rounded-lg border">
            {activated.map((classroom) => (
              <li
                key={classroom.learningSpaceId}
                className="flex flex-wrap items-center justify-between gap-3 px-6 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium">{classroom.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {[
                      ...classroom.students.map((student) => student.learnerName),
                      `Billed from ${classroom.billingStartDate}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`Bring in earlier lessons for ${classroom.title}`}
                  onClick={() => {
                    clear();
                    setAddingTo(classroom);
                  }}
                >
                  Bring in earlier lessons…
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {addingTo && dryRun?.today && (
        <Dialog open onOpenChange={(open) => !open && !busy && setAddingTo(undefined)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Bring in earlier lessons</DialogTitle>
              <DialogDescription>
                {addingTo.title}: choose the first day to bill, then check the lessons.
              </DialogDescription>
            </DialogHeader>
            <ActionStatus error={error} notice="" />
            <EarlierLessonsForm
              classroom={addingTo}
              today={dryRun.today}
              busy={busy}
              onPreview={(input) => preview(addingTo.learningSpaceId, input)}
              onSave={(input) => void addEarlier(addingTo.learningSpaceId, input)}
              onCancel={() => setAddingTo(undefined)}
            />
          </DialogContent>
        </Dialog>
      )}

      {activating && (
        <Dialog open onOpenChange={(open) => !open && !busy && setActivating(undefined)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Start monthly billing</DialogTitle>
              <DialogDescription>
                {activationName(activating)}: choose who pays and how. Any unused legacy
                credit carries over, and the old payment link must be closed first.
              </DialogDescription>
            </DialogHeader>
            <ActionStatus error={error} notice="" />
            <ActivateForm
              classroom={activating}
              classmates={classrooms.filter(
                (other) =>
                  other.learningSpaceId === activating.learningSpaceId &&
                  other.learnerProfileId !== activating.learnerProfileId,
              )}
              today={dryRun?.today ?? null}
              lastDates={lastDates}
              lookups={lookups}
              busy={busy}
              onPreview={(input) => preview(activating.learningSpaceId, input)}
              onActivate={(input) => void activate(activating.learningSpaceId, input)}
              onCancel={() => setActivating(undefined)}
            />
          </DialogContent>
        </Dialog>
      )}
    </AdminEditorPanel>
  );
}
