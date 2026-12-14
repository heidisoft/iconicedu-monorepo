'use client';

import { ADMIN_LIST_CLASS } from '@iconicedu/web/components/admin/admin-table';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { rateStartMessage } from '@iconicedu/shared-types';
import type {
  PendingTutorRateVM,
  TutorRateApprovalPreviewVM,
} from '@iconicedu/shared-types';
import { Button, Input } from '@iconicedu/ui-web';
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

/** #369: what approving does to the enrolled family, the tutor and the margin. */
function ApprovalPreview({
  rate,
  client,
}: {
  rate: PendingTutorRateVM;
  client: TutorRateApprovalsApi;
}) {
  const [preview, setPreview] = useState<TutorRateApprovalPreviewVM>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    client.preview(rate.id).then(
      (result) => current && setPreview(result),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [client, rate.id]);

  if (failed)
    return (
      <p className="text-sm text-muted-foreground">
        Could not load what this changes for the family. Reload to try again.
      </p>
    );
  if (!preview) return null;
  const { change, currency } = preview;
  if (!change)
    return (
      <p className="text-sm text-muted-foreground">
        No enrolled family&apos;s price changes.
      </p>
    );
  const money = (amount: number) => formatMinor(amount, currency);
  const rows = [
    ['Family pays', change.before.familyMinor, change.after.familyMinor],
    ['Tutor earns', change.before.tutorPayMinor, change.after.tutorPayMinor],
    ['Academy margin', change.before.marginMinor, change.after.marginMinor],
  ] as const;
  return (
    <div className="space-y-1 text-sm">
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        {rows.map(([label, before, after]) => (
          <div key={label} className="flex gap-1.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>
              {before === after
                ? `${money(after)} (no change)`
                : `${money(before)} → ${money(after)}`}
            </dd>
          </div>
        ))}
      </dl>
      {change.blockedBy ? (
        <p className="text-destructive">
          This can&apos;t be approved as dated. The family needs {change.noticeDays}{' '}
          days&apos; notice, until {change.effectiveFrom}, but another rate for this
          classroom starts on {change.blockedBy}. Ask the tutor for a later date.
        </p>
      ) : (
        <p className="text-muted-foreground">
          {change.effectiveFrom === preview.requestedFrom
            ? `Starts ${change.effectiveFrom}.`
            : `Starts ${change.effectiveFrom}, not ${preview.requestedFrom}: the family gets ${change.noticeDays} days' notice of a higher price.`}{' '}
          {change.firstLessonAt
            ? `First lesson at the new price: ${new Intl.DateTimeFormat('en', {
                dateStyle: 'medium',
                timeZone: change.billingTimezone,
              }).format(new Date(change.firstLessonAt))}.`
            : 'No lesson is scheduled soon after that.'}{' '}
          {change.noticeDays > 0
            ? 'The family gets a notice in their inbox when you approve.'
            : 'The family is not told, because rate increase notice is off in billing settings.'}
        </p>
      )}
    </div>
  );
}

/** TASK-029: staff approve or decline the rates tutors submit, each with a recorded reason. */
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

  const decide = async (event: FormEvent<HTMLFormElement>, rate: PendingTutorRateVM) => {
    event.preventDefault();
    const { submitter } = event.nativeEvent as SubmitEvent;
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    const tutor = rate.tutorDisplayName ?? 'the tutor';
    if ((submitter as HTMLButtonElement | null)?.value === 'declined') {
      const declined = await run(() => client.decline(rate.id, reason), {
        fallback: 'Could not decline this rate.',
        done: `Declined ${tutor}'s rate. Their current rate stays the same.`,
      });
      if (declined) await load();
      return;
    }
    const approved = await run(() => client.approve(rate.id, reason), {
      fallback: 'Could not approve this rate.',
      done: (result) =>
        result.status === 'approved'
          ? `Approved ${tutor}'s rate. ${rateStartMessage(rate.effectiveFrom, result)}`
          : 'This rate was already approved or declined.',
    });
    if (approved) await load();
  };

  return (
    <section className="space-y-4" aria-label="Tutor rates waiting for approval">
      <p className="text-sm text-muted-foreground">
        Rates tutors have asked for. An approved rate applies to lessons from its start
        date, or after the family&apos;s notice when it raises their price.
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
            {rate.classroomId ? <ApprovalPreview rate={rate} client={client} /> : null}
            <form
              className={adminFieldRowClass}
              onSubmit={(event) => void decide(event, rate)}
            >
              <AdminField
                id={`approve-reason-${rate.id}`}
                label="Reason"
                description="The tutor sees it if you decline."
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
              <Button type="submit" variant="outline" value="declined" disabled={busy}>
                Decline
              </Button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}
