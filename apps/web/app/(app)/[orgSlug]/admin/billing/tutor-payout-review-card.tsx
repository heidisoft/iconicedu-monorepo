'use client';

import { useId, useState, type FormEvent } from 'react';
import Link from 'next/link';
import type {
  RecordTutorPayoutPayload,
  TutorPayoutMethod,
  TutorPayoutReviewLessonVM,
  TutorPayoutReviewVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  AdminField,
  AdminNativeSelect,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import { ADMIN_SURFACE_CLASS } from '@iconicedu/web/components/admin/admin-table';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  PAYOUT_EVIDENCE_LABELS,
  PAYOUT_METHOD_LABELS,
} from '@iconicedu/web/lib/billing/tutor-earnings.api';

/** A lesson whose pay rests on the tutor's word, on nobody's, or that somebody reported. */
export const needsALook = (lesson: TutorPayoutReviewLessonVM) =>
  lesson.reported || lesson.evidence === 'tutor_only' || lesson.evidence === 'nobody';

const startsAt = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** One tutor's month: check the lessons, approve them, then record the payout (ADR-044). */
export function TutorPayoutReviewCard({
  review,
  month,
  busy,
  canClose,
  sessionsHref,
  onApprove,
  onPay,
}: {
  review: TutorPayoutReviewVM;
  month: string;
  busy: boolean;
  canClose: boolean;
  /** Completed sessions, for the lessons still waiting for somebody. */
  sessionsHref: string | null;
  onApprove: (review: TutorPayoutReviewVM) => void;
  /** Resolves true once it was recorded. */
  onPay: (payout: RecordTutorPayoutPayload) => Promise<boolean>;
}) {
  const fid = useId();
  const { currency, lessons, approval } = review;
  const money = (minor: number) => formatMinor(minor, currency);
  const left = review.payableMinor - review.paidOutMinor;
  const approved = approval?.current ?? false;
  const look = lessons.filter(needsALook);
  const name = review.tutorName ?? 'Tutor';
  const suggested = left > 0 ? (left / 100).toFixed(2) : '';
  const [amount, setAmount] = useState(suggested);
  const over = Math.round(Number(amount) * 100) > left;
  // Lessons that need a look come first; the rest keep their order.
  const ordered = [...look, ...lessons.filter((lesson) => !needsALook(lesson))];

  const waiting = [
    review.unconfirmedCount
      ? { count: review.unconfirmedCount, label: 'nobody confirmed', status: 'pending' }
      : null,
    review.onHoldCount
      ? { count: review.onHoldCount, label: 'on hold', status: null }
      : null,
  ].filter((item) => item !== null);

  async function pay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amountMinor = Math.round(Number(amount) * 100);
    if (!(amountMinor > 0)) return;
    const saved = await onPay({
      tutorProfileId: review.tutorProfileId,
      currency,
      amountMinor,
      paidOn: String(form.get('paidOn')),
      method: String(form.get('method')) as TutorPayoutMethod,
      reference: String(form.get('reference') ?? '').trim() || undefined,
      note: String(form.get('note') ?? '').trim() || undefined,
      periodMonth: month,
    });
    if (saved) setAmount('');
  }

  return (
    <li
      aria-label={`${name} (${currency})`}
      className={cn(ADMIN_SURFACE_CLASS, 'space-y-4')}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="font-medium">{name}</p>
          <p className="text-sm text-muted-foreground">
            {lessons.length} {lessons.length === 1 ? 'item' : 'items'}
            {review.paidOutMinor ? ` · ${money(review.paidOutMinor)} already paid` : ''}
          </p>
        </div>
        <div className="space-y-1 text-right">
          <p className="text-lg font-semibold">{money(review.payableMinor)}</p>
          <Badge variant={approved ? 'secondary' : 'outline'}>
            {approved
              ? 'Approved'
              : approval
                ? 'Changed since approval'
                : 'Not checked yet'}
          </Badge>
        </div>
      </div>

      {look.length > 0 ? (
        <p className="text-sm text-warning">
          {look.length} {look.length === 1 ? 'lesson needs' : 'lessons need'} a look: no
          one but the tutor confirmed {look.length === 1 ? 'it' : 'them'}, or somebody
          reported a problem.
        </p>
      ) : null}
      {waiting.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          Not in this amount:{' '}
          {waiting.map((item, index) => {
            const text = `${item.count} ${item.label}`;
            return (
              <span key={item.label}>
                {index ? ', ' : ''}
                {sessionsHref ? (
                  <Link
                    className="underline underline-offset-4"
                    href={
                      item.status ? `${sessionsHref}?status=${item.status}` : sessionsHref
                    }
                  >
                    {text}
                  </Link>
                ) : (
                  text
                )}
              </span>
            );
          })}
          .
        </p>
      ) : null}

      {lessons.length + review.adjustments.length > 0 ? (
        <details open={canClose && !approved && look.length > 0}>
          <summary className="cursor-pointer text-sm font-medium">
            What this pays for
          </summary>
          <ul className="mt-2 divide-y text-sm">
            {ordered.map((lesson) => (
              <li
                key={lesson.key}
                className="flex flex-wrap items-start justify-between gap-2 py-2"
              >
                <span>
                  {startsAt(lesson.startAt)} · {lesson.learnerName ?? 'Student'}
                  <span className="block text-xs text-muted-foreground">
                    {[
                      lesson.classroomTitle,
                      lesson.minutes ? `${lesson.minutes} min` : null,
                      lesson.kind === 'late_cancel' ? 'Late cancellation' : null,
                      lesson.kind === 'cover_up' ? 'Cover-up' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="sm:text-right">
                  {money(lesson.payMinor)}
                  <span
                    className={cn(
                      'block text-xs',
                      needsALook(lesson) ? 'text-warning' : 'text-muted-foreground',
                    )}
                  >
                    {PAYOUT_EVIDENCE_LABELS[lesson.evidence]}
                    {lesson.reported ? ' · Reported as a mistake' : ''}
                  </span>
                </span>
              </li>
            ))}
            {review.adjustments.map((item) => (
              <li key={item.key} className="flex justify-between gap-2 py-2">
                <span>
                  {startsAt(item.startAt)} · {item.learnerName ?? 'Student'}
                  <span className="block text-xs text-muted-foreground">
                    {item.reason}
                  </span>
                </span>
                <span>{money(item.deltaMinor)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {approval && approved ? (
        <p className="text-xs text-muted-foreground">
          Approved by {approval.approvedByName ?? 'staff'} on{' '}
          {startsAt(approval.approvedAt)}
        </p>
      ) : null}

      {!canClose ? null : approved ? (
        <form
          aria-label={`Record a payout to ${name} (${currency})`}
          className={adminFieldRowClass}
          onSubmit={(event) => void pay(event)}
        >
          <AdminField id={`${fid}-amount`} label="Amount" required>
            <Input
              id={`${fid}-amount`}
              type="number"
              min="0.01"
              step="0.01"
              required
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </AdminField>
          <AdminField id={`${fid}-paidOn`} label="Paid on" required>
            <Input
              id={`${fid}-paidOn`}
              name="paidOn"
              type="date"
              defaultValue={new Date().toISOString().slice(0, 10)}
              required
            />
          </AdminField>
          <AdminField id={`${fid}-method`} label="Method">
            <AdminNativeSelect id={`${fid}-method`} name="method">
              {Object.entries(PAYOUT_METHOD_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </AdminNativeSelect>
          </AdminField>
          <AdminField id={`${fid}-reference`} label="Reference">
            <Input id={`${fid}-reference`} name="reference" maxLength={200} />
          </AdminField>
          {over ? (
            <AdminField id={`${fid}-note`} label="Why more than approved" required>
              <Input id={`${fid}-note`} name="note" maxLength={1000} required />
            </AdminField>
          ) : null}
          <AdminSubmitButton pending={busy}>Record payout</AdminSubmitButton>
        </form>
      ) : (
        <Button type="button" disabled={busy} onClick={() => onApprove(review)}>
          Approve {money(review.payableMinor)}
        </Button>
      )}
    </li>
  );
}
