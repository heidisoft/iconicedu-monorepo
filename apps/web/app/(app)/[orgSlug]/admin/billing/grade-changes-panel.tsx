'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { describeGrades } from '@iconicedu/shared-types';
import type { GradeChangeChoice, StudentGradeChangeVM } from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AdminNativeCheckbox } from '@iconicedu/web/components/admin/admin-form';
import { ADMIN_SURFACE_CLASS } from '@iconicedu/web/components/admin/admin-table';
import {
  operationKey,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { ActionStatus, useStaffAction } from './use-staff-action';

const canUseNew = (row: StudentGradeChangeVM) =>
  !row.hasClassPrice && row.usualHourlyMinor !== null;

/**
 * ADR-043 §5: a family's price doesn't move when their child goes up a grade. Staff see
 * every class whose new grade costs something else, and use the new price or keep the old
 * one for all the ticked ones at once.
 */
export function GradeChangesPanel({ ops }: { ops: BillingOperationsApi }) {
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const { busy, error, notice, run } = useStaffAction();
  const [rows, setRows] = useState<StudentGradeChangeVM[]>();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState<Map<string, string>>(new Map());

  const load = useCallback(async () => {
    const result = await run(() => ops.gradeChanges(), {
      fallback: 'Could not load the grade changes.',
      keepMessages: true,
    });
    if (!result) return;
    setRows(result);
    setChosen(new Set(result.map((row) => row.enrollmentId)));
  }, [ops, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const ticked = rows?.filter((row) => chosen.has(row.enrollmentId)) ?? [];
  const withNew = ticked.filter(canUseNew);
  const decide = async (choice: GradeChangeChoice, items: StudentGradeChangeVM[]) => {
    const result = await run(
      () =>
        ops.acceptGradeChanges({
          items: items.map(({ enrollmentId, gradeId }) => ({
            enrollmentId,
            gradeId,
            choice,
          })),
          operationKey: operationKey('grade-changes'),
        }),
      {
        fallback: 'Could not save the grade changes.',
        done: ({ changed, startsFrom, startsBy }) => {
          const classes = changed === 1 ? '1 class' : `${changed} classes`;
          if (!startsFrom || !startsBy) return `Saved. ${classes} kept the same price.`;
          return `Saved. New prices for ${classes} start ${
            startsFrom === startsBy
              ? `on ${startsFrom}`
              : `between ${startsFrom} and ${startsBy}`
          }. Families who pay more get notice first.`;
        },
      },
    );
    if (!result) return;
    setFailed(new Map(result.failed.map((item) => [item.enrollmentId, item.message])));
    await load();
  };

  const toggle = (enrollmentId: string, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(enrollmentId);
      else next.delete(enrollmentId);
      return next;
    });
  const price = (row: StudentGradeChangeVM, minor: number | null) =>
    minor === null ? 'no price' : formatMinor(minor, row.currency);

  return (
    <section aria-labelledby="grade-changes-heading" className="space-y-4">
      <div className="space-y-1">
        <h2 id="grade-changes-heading" className="text-base font-semibold tracking-tight">
          Grade changes
        </h2>
        <p className="text-sm text-muted-foreground">
          These students moved to a grade with another price. Families keep paying what
          they pay now until you choose the new price here.
        </p>
      </div>
      <ActionStatus error={error} notice={notice} />
      {rows && !rows.length ? (
        <p className="text-sm text-muted-foreground">
          No student’s new grade changes a price.
        </p>
      ) : null}
      {rows?.length ? (
        <>
          <ul className={cn(ADMIN_SURFACE_CLASS, 'divide-y divide-border/60')}>
            {rows.map((row) => {
              const boxId = `grade-change-${row.enrollmentId}`;
              return (
                <li key={row.enrollmentId} className="flex items-start gap-3 py-3">
                  <AdminNativeCheckbox
                    id={boxId}
                    checked={chosen.has(row.enrollmentId)}
                    onChange={(event) => toggle(row.enrollmentId, event.target.checked)}
                  />
                  <div className="min-w-0 flex-1 space-y-0.5 text-sm">
                    <label htmlFor={boxId} className="font-medium">
                      {row.learnerName ?? 'Student'}
                      {': '}
                      {row.previousGradeId
                        ? describeGrades([row.previousGradeId])
                        : 'no grade'}
                      {' → '}
                      {describeGrades([row.gradeId])}
                    </label>
                    <p className="text-muted-foreground">
                      <Link
                        className="text-primary hover:underline"
                        href={`/${orgSlug}/admin/classrooms/${row.classroomId}`}
                      >
                        {row.classroomTitle ?? 'Class'}
                      </Link>
                      {row.tutorName ? ` with ${row.tutorName}` : ''}
                    </p>
                    <p className="tabular-nums">
                      Pays {price(row, row.currentHourlyMinor)} an hour. The usual price
                      is now {price(row, row.usualHourlyMinor)}.
                    </p>
                    {row.hasClassPrice ? (
                      <p className="text-muted-foreground">
                        This class has its own price, so it stays until you change it on
                        the class’s page.
                      </p>
                    ) : null}
                    {failed.has(row.enrollmentId) ? (
                      <p role="alert" className="text-destructive">
                        {failed.get(row.enrollmentId)}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || !withNew.length}
              onClick={() => void decide('new', withNew)}
            >
              {`Use the new price (${withNew.length})`}
            </Button>
            <Button
              variant="outline"
              disabled={busy || !ticked.length}
              onClick={() => void decide('keep', ticked)}
            >
              {`Keep the current price (${ticked.length})`}
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}
