'use client';

import type {
  PastLessonStatus,
  PastLessonsPreviewVM,
  PastLessonsStudentVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { ADMIN_TABLE_CLASS } from '@iconicedu/web/components/admin/admin-table';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';

const STATUS_LABELS: Record<PastLessonStatus, string> = {
  charged: 'Will be charged',
  not_charged: 'Not charged',
  on_hold: 'Waiting for a decision',
  unanswered: 'Nobody confirmed',
  upcoming: 'Not taught yet',
};

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

/** Where one student's lessons will be paid from. */
function destination(student: PastLessonsStudentVM) {
  if (student.payment === 'credit') return 'Paid from the family’s credit.';
  if (!student.bills.length) return 'Nothing to bill yet.';
  return student.bills
    .map(
      (bill) =>
        `${formatMinor(bill.totalMinor, student.currency)} on the ${bill.month} bill, ready to review from ${bill.preparedFrom}.`,
    )
    .join(' ');
}

/** ADR-045 §4: every past lesson with what it will cost, before anything is saved. */
export function PastLessonsPreview({ preview }: { preview: PastLessonsPreviewVM }) {
  const several = preview.students.length > 1;
  const currencies = new Map(
    preview.students.map((row) => [row.learnerProfileId, row.currency]),
  );
  const nameOf = (learnerId: string) =>
    preview.students.find((row) => row.learnerProfileId === learnerId)?.learnerName;
  return (
    <section
      className="space-y-3 rounded-lg border p-4"
      aria-label="Past lessons"
      aria-live="polite"
    >
      {preview.blockers.length > 0 && (
        <div role="alert" className="space-y-1 text-sm text-destructive">
          <p className="font-medium">Fix these first:</p>
          <ul className="list-disc space-y-1 pl-5">
            {preview.blockers.map((blocker) => (
              <li key={`${blocker.learnerProfileId}:${blocker.code}`}>
                {several && nameOf(blocker.learnerProfileId)
                  ? `${nameOf(blocker.learnerProfileId)}: `
                  : ''}
                {blocker.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {preview.students.map((student) => (
        <div key={student.learnerProfileId} className="space-y-1 text-sm">
          <p className="font-medium">
            {several && student.learnerName ? `${student.learnerName}: ` : ''}
            {plural(student.chargedCount, 'lesson')} for{' '}
            {formatMinor(student.chargedMinor, student.currency)}
          </p>
          <p className="text-muted-foreground">
            {destination(student)} Tutor pay{' '}
            {formatMinor(student.tutorPayMinor, student.currency)}.
          </p>
          {student.openCount > 0 && (
            <p className="text-muted-foreground">
              {plural(student.openCount, 'more lesson')} worth{' '}
              {formatMinor(student.openMinor, student.currency)}{' '}
              {student.openCount === 1 ? 'has' : 'have'} no final answer yet and{' '}
              {student.openCount === 1 ? 'is' : 'are'} charged only once confirmed.
            </p>
          )}
        </div>
      ))}
      {preview.lessons.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No lessons were scheduled in this time.
        </p>
      ) : (
        <div className="max-h-72 overflow-auto rounded-md border">
          <Table
            className={ADMIN_TABLE_CLASS}
            aria-label="Past lessons and what they cost"
          >
            <TableHeader>
              <TableRow>
                <TableHead>Lesson</TableHead>
                {several && <TableHead>Student</TableHead>}
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Family price</TableHead>
                <TableHead className="text-right">Tutor pay</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {preview.lessons.map((lesson) => {
                const currency = currencies.get(lesson.learnerProfileId) ?? 'USD';
                const money = (minor: number | null) =>
                  minor === null ? '—' : formatMinor(minor, currency);
                return (
                  <TableRow key={`${lesson.learnerProfileId}:${lesson.startAt}`}>
                    <TableCell className="whitespace-nowrap">
                      {lesson.billingDate}
                    </TableCell>
                    {several && <TableCell>{lesson.learnerName}</TableCell>}
                    <TableCell>
                      <Badge
                        variant={lesson.status === 'charged' ? 'default' : 'secondary'}
                      >
                        {STATUS_LABELS[lesson.status]}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {money(lesson.priceMinor)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {money(lesson.tutorPayMinor)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Cancelled lessons aren’t listed or charged. Nothing is saved until you start.
      </p>
    </section>
  );
}
