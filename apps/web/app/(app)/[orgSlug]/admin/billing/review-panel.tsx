'use client';

import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { FilterDropdown } from '@iconicedu/web/components/admin/admin-filter-bar';
import { AdminTableCard } from '@iconicedu/web/components/admin/admin-table-card';

import { useCallback, useEffect, useState } from 'react';
import type { MonthEndReviewVM } from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import {
  REVIEW_FLAG_LABELS,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import {
  DOCUMENT_KIND_LABELS,
  formatMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { ActionStatus, useStaffAction } from './use-staff-action';

/**
 * TASK-036: drafted bills awaiting month-end review. Unflagged drafts send
 * themselves when the review window ends; staff can approve them all now, and
 * must look at flagged ones before issuing them.
 */
export function ReviewPanel({ ops }: { ops: BillingOperationsApi }) {
  const [filter, setFilter] = useState('all');
  const [review, setReview] = useState<MonthEndReviewVM>();
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => ops.review(), {
      fallback: 'Could not load the bills awaiting review.',
      keepMessages: true,
    });
    if (result) setReview(result);
  }, [ops, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const unflagged = review?.items.filter((item) => !item.flags.length).length ?? 0;

  const items = review?.items.filter(
    (item) =>
      filter === 'all' ||
      (filter === 'flagged' ? item.flags.length > 0 : item.flags.length === 0),
  );

  async function approveUnflagged() {
    const result = await run(() => ops.approveUnflagged(), {
      fallback: 'Could not approve the unflagged bills.',
      done: (outcome) => `Issued ${outcome.issued} bill(s).`,
    });
    if (result) await refresh();
  }

  async function issue(documentId: string) {
    const result = await run(() => ops.issueDrafts([documentId]), {
      fallback: 'Could not issue this bill.',
      done: 'Bill issued.',
    });
    if (result) await refresh();
  }

  async function refresh() {
    const result = await ops.review().catch(() => undefined);
    if (result) setReview(result);
  }

  return (
    <section aria-labelledby="review-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="review-heading" className="text-base font-semibold tracking-tight">
          Month-end review
        </h2>
        <Button
          type="button"
          disabled={busy || unflagged === 0}
          onClick={() => void approveUnflagged()}
        >
          Approve {unflagged} unflagged
        </Button>
      </div>
      {review && (
        <p className="text-sm text-muted-foreground">
          Unflagged drafts are sent automatically {review.reviewDays} days after they are
          drafted. Flagged drafts wait for you.
        </p>
      )}
      <ActionStatus error={error} notice={notice} />
      <AdminTableCard
        loading={busy}
        loadingLabel="Loading month-end review"
        toolbar={
          <FilterDropdown
            group={{
              label: 'Review',
              value: filter,
              options: [
                { value: 'all', label: 'All drafts' },
                { value: 'flagged', label: 'Flagged' },
                { value: 'unflagged', label: 'Unflagged' },
              ],
              onChange: setFilter,
            }}
          />
        }
      >
        <Table className={ADMIN_TABLE_CLASS} aria-label="Month-end review">
          <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
            <TableRow>
              {['Family', 'Document', 'Period', 'Subtotal', 'Review', 'Actions'].map(
                (label) => (
                  <TableHead key={label} className={ADMIN_TABLE_HEAD_CLASS}>
                    {label}
                  </TableHead>
                ),
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {items?.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={6}
                  className="py-10 text-center text-muted-foreground"
                >
                  {filter === 'all'
                    ? 'No bills are waiting for review.'
                    : 'No drafts match this filter.'}
                </TableCell>
              </TableRow>
            )}
            {items?.map((item) => (
              <TableRow key={item.documentId}>
                <TableCell className="font-medium">
                  {item.familyName ?? 'Family'}
                </TableCell>
                <TableCell>
                  {DOCUMENT_KIND_LABELS[item.kind as keyof typeof DOCUMENT_KIND_LABELS] ??
                    item.kind}
                </TableCell>
                <TableCell>{item.periodMonth}</TableCell>
                <TableCell className="tabular-nums">
                  {formatMinor(item.subtotalMinor, item.currency)}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-2">
                    {item.flags.map((flag) => (
                      <Badge key={flag} variant="secondary">
                        {REVIEW_FLAG_LABELS[flag]}
                      </Badge>
                    ))}
                    {!item.flags.length && (
                      <span className="text-sm text-muted-foreground">
                        Sends itself on {item.autoSendOn}
                      </span>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void issue(item.documentId)}
                  >
                    Issue now
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </AdminTableCard>
    </section>
  );
}
