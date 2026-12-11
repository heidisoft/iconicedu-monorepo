'use client';

import { ADMIN_LIST_CLASS } from '@iconicedu/web/components/admin/admin-table';

import { useCallback, useEffect, useState, useId, type FormEvent } from 'react';
import type { StaffRefundRequestVM } from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminNativeSelect,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import {
  formatMinor,
  REFUND_STATUS_LABELS,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { ActionStatus, useStaffAction } from './use-staff-action';

type Filter = 'requested' | 'approved' | 'all';

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'requested', label: 'Waiting for a decision' },
  { value: 'approved', label: 'Being sent' },
  { value: 'all', label: 'All' },
];

function formValue(event: FormEvent<HTMLFormElement>, name: string) {
  return String(new FormData(event.currentTarget).get(name) ?? '').trim();
}

/** TASK-012: approve or decline refund requests and record payouts Stripe could not make. */
export function RefundsPanel({ ops }: { ops: BillingOperationsApi }) {
  const fid = useId();
  const [filter, setFilter] = useState<Filter>('requested');
  const [refunds, setRefunds] = useState<StaffRefundRequestVM[]>();
  const [declining, setDeclining] = useState<string>();
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(
    async (next: Filter) => {
      const result = await run(() => ops.refunds(next === 'all' ? undefined : next), {
        fallback: 'Could not load refunds.',
        keepMessages: true,
      });
      if (result) setRefunds(result.refunds);
    },
    [ops, run],
  );

  useEffect(() => {
    void load(filter);
  }, [load, filter]);

  async function act<T>(action: () => Promise<T>, done: string, fallback: string) {
    const result = await run(action, { done, fallback });
    if (result !== undefined) {
      setDeclining(undefined);
      await load(filter);
    }
  }

  return (
    <section aria-labelledby="refunds-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="refunds-heading" className="text-base font-semibold tracking-tight">
          Refunds
        </h2>
        <AdminField id={`${fid}-filter-status`} label="Show">
          <AdminNativeSelect
            id={`${fid}-filter-status`}
            value={filter}
            onChange={(event) => setFilter(event.target.value as Filter)}
          >
            {FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </AdminNativeSelect>
        </AdminField>
      </div>
      <ActionStatus error={error} notice={notice} />
      {refunds && refunds.length === 0 && <p>No refunds here.</p>}
      <ul className={ADMIN_LIST_CLASS}>
        {refunds?.map((refund) => (
          <li key={refund.id} className="space-y-2 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {formatMinor(refund.amountMinor, refund.currency)} ·{' '}
                {REFUND_STATUS_LABELS[refund.status]}
              </span>
              {refund.overdue && (
                <Badge variant="destructive">Past the refund target</Badge>
              )}
            </div>
            {refund.requestReason && (
              <p className="text-sm">Family&apos;s reason: {refund.requestReason}</p>
            )}
            {refund.sendBy && refund.status === 'approved' && (
              <p className="text-sm text-muted-foreground">
                Send by {refund.sendBy.slice(0, 10)}
              </p>
            )}
            {refund.status === 'requested' &&
              (declining === refund.id ? (
                <form
                  className={adminFieldRowClass}
                  onSubmit={(event) => {
                    event.preventDefault();
                    const reason = formValue(event, 'reason');
                    void act(
                      () => ops.rejectRefund(refund.id, reason),
                      'Refund declined.',
                      'Could not decline this refund.',
                    );
                  }}
                >
                  <AdminField
                    id={`${fid}-f1-reason`}
                    label="Reason for declining"
                    required
                  >
                    <Input
                      id={`${fid}-f1-reason`}
                      name="reason"
                      required
                      minLength={3}
                      maxLength={1000}
                    />
                  </AdminField>
                  <AdminSubmitButton pending={busy} size="sm" variant="destructive">
                    Decline
                  </AdminSubmitButton>
                </form>
              ) : (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () => ops.approveRefund(refund.id),
                        'Refund approved. It is being sent.',
                        'Could not approve this refund.',
                      )
                    }
                  >
                    Approve
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setDeclining(refund.id)}
                  >
                    Decline…
                  </Button>
                </div>
              ))}
            {refund.portions
              .filter((portion) => portion.status === 'manual_payout_required')
              .map((portion) => (
                <form
                  key={portion.id}
                  className={adminFieldRowClass}
                  onSubmit={(event) => {
                    event.preventDefault();
                    const reference = formValue(event, 'reference');
                    void act(
                      () => ops.recordManualPayout(portion.id, reference),
                      'Payout recorded.',
                      'Could not record the payout.',
                    );
                  }}
                >
                  <p className="w-full text-sm">
                    Stripe could not refund{' '}
                    {formatMinor(portion.amountMinor, refund.currency)}
                    {portion.failureReason ? ` (${portion.failureReason})` : ''}. Pay it
                    another way, then record the reference.
                  </p>
                  <AdminField
                    id={`${fid}-f2-reference`}
                    label="Payout reference"
                    required
                  >
                    <Input
                      id={`${fid}-f2-reference`}
                      name="reference"
                      required
                      minLength={2}
                      maxLength={200}
                    />
                  </AdminField>
                  <AdminSubmitButton pending={busy} size="sm">
                    Record payout
                  </AdminSubmitButton>
                </form>
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
