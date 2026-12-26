'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  TUTOR_CANCELLATION_TERMS_COPY as COPY,
  type PendingTutorCancellationTermsVM,
} from '@iconicedu/shared-types';
import { Button, Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import { ADMIN_LIST_CLASS } from '@iconicedu/web/components/admin/admin-table';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import {
  tutorCancellationTermsApprovalsApi,
  type TutorCancellationTermsApprovalsApi,
} from '@iconicedu/web/lib/booking/tutor-booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { ActionStatus, useStaffAction } from './use-staff-action';

/** ADR-020: staff approve or decline the cancellation terms tutors propose. */
export function TutorCancellationTermsPanel({
  orgId,
  api,
}: {
  orgId: string;
  /** Test seam; defaults to the signed-in API client. */
  api?: TutorCancellationTermsApprovalsApi;
}) {
  const client = useMemo(
    () =>
      api ??
      tutorCancellationTermsApprovalsApi(
        createApiClient(createSupabaseBrowserClient()),
        orgId,
      ),
    [api, orgId],
  );
  const [pending, setPending] = useState<PendingTutorCancellationTermsVM[]>();
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => client.listPending(), {
      fallback: 'Could not load cancellation terms waiting for approval.',
      keepMessages: true,
    });
    if (result) setPending(result);
  }, [client, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (
    event: FormEvent<HTMLFormElement>,
    terms: PendingTutorCancellationTermsVM,
  ) => {
    event.preventDefault();
    const { submitter } = event.nativeEvent as SubmitEvent;
    const decision =
      (submitter as HTMLButtonElement | null)?.value === 'declined'
        ? ('declined' as const)
        : ('approved' as const);
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    const name = terms.tutorDisplayName ?? 'the tutor';
    const decided = await run(() => client.decide(terms.id, { decision, reason }), {
      fallback: 'Could not save your decision.',
      done:
        decision === 'approved'
          ? `Approved ${name}'s cancellation terms. They apply to classes booked from now on.`
          : `Declined ${name}'s cancellation terms. They can see your reason.`,
    });
    if (decided) await load();
  };

  return (
    <section
      className="space-y-4"
      aria-label="Tutor cancellation terms waiting for approval"
    >
      <div>
        <h2 className="text-lg font-semibold">Cancellation terms</h2>
        <p className="text-sm text-muted-foreground">
          What tutors have asked for. Approved terms apply to classes booked after that.
          The academy pays the tutor&apos;s share of each forgiven lesson.
        </p>
      </div>
      <ActionStatus error={error} notice={notice} />
      {pending && !pending.length ? (
        <p className="text-sm text-muted-foreground">
          No cancellation terms are waiting.
        </p>
      ) : null}
      <ul className={ADMIN_LIST_CLASS}>
        {pending?.map((terms) => (
          <li key={terms.id} className="space-y-2 px-5 py-4">
            <p className="font-medium">{terms.tutorDisplayName ?? 'Tutor'}</p>
            <p className="text-sm">{COPY.describe(terms)}</p>
            <p className="text-sm text-muted-foreground">
              Now:{' '}
              {terms.current
                ? COPY.describe(terms.current)
                : "the academy's own settings."}
            </p>
            <form
              className={adminFieldRowClass}
              onSubmit={(event) => void decide(event, terms)}
            >
              <AdminField
                id={`terms-reason-${terms.id}`}
                label="Reason"
                description="The tutor sees it if you decline."
                required
                className="min-w-48 flex-1"
              >
                <Input
                  id={`terms-reason-${terms.id}`}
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
