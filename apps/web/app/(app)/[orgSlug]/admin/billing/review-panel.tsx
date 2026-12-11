'use client';

import { ADMIN_LIST_CLASS } from '@iconicedu/web/components/admin/admin-table';

import { useCallback, useEffect, useState } from 'react';
import type { MonthEndReviewVM } from '@iconicedu/shared-types';
import { Badge, Button } from '@iconicedu/ui-web';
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
      {review && review.items.length === 0 && <p>No bills are waiting for review.</p>}
      <ul className={ADMIN_LIST_CLASS}>
        {review?.items.map((item) => (
          <li key={item.documentId} className="space-y-2 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {item.familyName ?? 'Family'} ·{' '}
                {DOCUMENT_KIND_LABELS[item.kind as keyof typeof DOCUMENT_KIND_LABELS] ??
                  item.kind}{' '}
                · {item.periodMonth}
              </span>
              <span>{formatMinor(item.subtotalMinor, item.currency)}</span>
            </div>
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
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void issue(item.documentId)}
            >
              Issue now
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
