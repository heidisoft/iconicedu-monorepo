'use client';

import { ADMIN_LIST_CLASS } from '@iconicedu/web/components/admin/admin-table';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { PendingTutorRateVM } from '@iconicedu/shared-types';
import { Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  tutorRateApprovalsApi,
  type TutorRateApprovalsApi,
} from '@iconicedu/web/lib/booking/tutor-booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { ActionStatus, useStaffAction } from './use-staff-action';

/** TASK-029: staff approve the rates tutors submit, each with a recorded reason. */
export function TutorRatesPanel({
  orgId,
  api,
}: {
  orgId: string;
  /** Test seam; defaults to the signed-in API client. */
  api?: TutorRateApprovalsApi;
}) {
  const client = useMemo(
    () =>
      api ?? tutorRateApprovalsApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [api, orgId],
  );
  const [pending, setPending] = useState<PendingTutorRateVM[]>();
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => client.listPending(), {
      fallback: 'Could not load tutor rates waiting for approval.',
      keepMessages: true,
    });
    if (result) setPending(result);
  }, [client, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const approve = async (event: FormEvent<HTMLFormElement>, rate: PendingTutorRateVM) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    const approved = await run(() => client.approve(rate.id, reason), {
      fallback: 'Could not approve this rate.',
      done: `Approved ${rate.tutorDisplayName ?? 'the tutor'}'s rate from ${rate.effectiveFrom}.`,
    });
    if (approved) await load();
  };

  return (
    <section className="space-y-4" aria-label="Tutor rates waiting for approval">
      <p className="text-sm text-muted-foreground">
        Rates tutors have asked for. An approved rate applies to lessons from its start
        date.
      </p>
      <ActionStatus error={error} notice={notice} />
      {pending && !pending.length ? (
        <p className="text-sm text-muted-foreground">No tutor rates are waiting.</p>
      ) : null}
      <ul className={ADMIN_LIST_CLASS}>
        {pending?.map((rate) => (
          <li key={rate.id} className="space-y-2 px-5 py-4">
            <p className="font-medium">
              {rate.tutorDisplayName ?? 'Tutor'}:{' '}
              {rate.classroomId
                ? `${rate.classroom ?? 'Classroom'} (classroom rate)`
                : (rate.subject ?? 'Subject')}
            </p>
            <p className="text-sm">
              {formatMinor(rate.amountMinor, rate.currency)} per lesson from{' '}
              {rate.effectiveFrom}
            </p>
            <form
              className={adminFieldRowClass}
              onSubmit={(event) => void approve(event, rate)}
            >
              <AdminField
                id={`approve-reason-${rate.id}`}
                label="Reason"
                required
                className="min-w-48 flex-1"
              >
                <Input
                  id={`approve-reason-${rate.id}`}
                  name="reason"
                  required
                  maxLength={500}
                />
              </AdminField>
              <AdminSubmitButton pending={busy}>Approve</AdminSubmitButton>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}
