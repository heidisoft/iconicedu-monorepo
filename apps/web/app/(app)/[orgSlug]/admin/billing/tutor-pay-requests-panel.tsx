'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { TutorPayRequestVM } from '@iconicedu/shared-types';
import { Button, Input } from '@iconicedu/ui-web';
import { currencyOptionsWith, majorToMinor, minorToMajor } from '@iconicedu/utils';
import {
  AdminField,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import { ADMIN_LIST_CLASS } from '@iconicedu/web/components/admin/admin-table';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  tutorPayRequestsApi,
  type TutorPayRequestsApi,
} from '@iconicedu/web/lib/booking/tutor-booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { ActionStatus, useStaffAction } from './use-staff-action';

const SELECT_CLASS =
  'bg-input/30 border-input h-9 w-full min-w-0 rounded-4xl border px-3 text-base outline-none md:text-sm';

/**
 * ADR-026 step 2c: the pay new tutors asked for at sign-up. Approving sets the
 * tutor's pay currency and a rate in each subject they teach; staff can change
 * the amount or currency first.
 */
export function TutorPayRequestsPanel({
  orgId,
  api,
  now = new Date(),
}: {
  orgId: string;
  /** Test seam; defaults to the signed-in API client. */
  api?: Pick<TutorPayRequestsApi, 'listPending' | 'approve' | 'decline'>;
  now?: Date;
}) {
  const client = useMemo(
    () =>
      api ?? tutorPayRequestsApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [api, orgId],
  );
  const [pending, setPending] = useState<TutorPayRequestVM[]>();
  const { busy, error, notice, run } = useStaffAction();
  const thisMonth = now.toISOString().slice(0, 7);

  const load = useCallback(async () => {
    const result = await run(() => client.listPending(), {
      fallback: 'Could not load pay requests.',
      keepMessages: true,
    });
    if (result) setPending(result);
  }, [client, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (
    event: FormEvent<HTMLFormElement>,
    request: TutorPayRequestVM,
  ) => {
    event.preventDefault();
    const { submitter } = event.nativeEvent as SubmitEvent;
    const declining = (submitter as HTMLButtonElement | null)?.value === 'declined';
    const form = new FormData(event.currentTarget);
    const reason = String(form.get('reason') ?? '').trim();
    const name = request.tutorDisplayName ?? 'the tutor';
    if (declining) {
      const declined = await run(() => client.decline(request.id, reason), {
        fallback: 'Could not decline the pay request.',
        done: `Declined ${name}'s pay request. They can see your reason.`,
      });
      if (declined) await load();
      return;
    }
    const currency = String(form.get('currency') ?? request.currency);
    const hourlyRateMinor = majorToMinor(String(form.get('hourly') ?? ''), currency);
    const effectiveMonth = String(form.get('month') ?? thisMonth);
    if (!hourlyRateMinor) {
      await run(() => Promise.reject(new Error(`Enter an hourly rate in ${currency}.`)), {
        fallback: `Enter an hourly rate in ${currency}.`,
      });
      return;
    }
    // A different hourly rate for some subjects (for example middle school).
    const subjectHourlyRates: Array<{ subjectId: string; hourlyRateMinor: number }> = [];
    for (const subject of request.subjects ?? []) {
      const typed = String(form.get(`subject-hourly-${subject.subjectId}`) ?? '').trim();
      if (!typed) continue;
      const subjectHourly = majorToMinor(typed, currency);
      if (!subjectHourly) {
        await run(
          () =>
            Promise.reject(
              new Error(`Enter ${subject.subject}'s hourly rate in ${currency}.`),
            ),
          { fallback: `Enter ${subject.subject}'s hourly rate in ${currency}.` },
        );
        return;
      }
      if (subjectHourly !== hourlyRateMinor)
        subjectHourlyRates.push({
          subjectId: subject.subjectId,
          hourlyRateMinor: subjectHourly,
        });
    }
    const approved = await run(
      () =>
        client.approve(request.id, {
          currency,
          hourlyRateMinor,
          ...(subjectHourlyRates.length ? { subjectHourlyRates } : {}),
          effectiveMonth,
          reason,
        }),
      {
        fallback: 'Could not approve the pay request.',
        done: (result) =>
          `Approved ${name}'s pay from ${effectiveMonth}: ${result.rates
            .map(
              (rate) =>
                `${rate.subject} ${formatMinor(rate.hourlyRateMinor, currency)} an hour`,
            )
            .join(', ')}.${
            result.paidInOtherCurrency
              ? ' Families pay their pay converted at the month’s rate plus the academy’s margin, rounded up, unless you set a family price on their Rates tab.'
              : ''
          }`,
      },
    );
    if (approved) await load();
  };

  return (
    <section className="space-y-4" aria-label="Tutor pay requests">
      <div>
        <h2 className="text-lg font-semibold">Pay requests</h2>
        <p className="text-sm text-muted-foreground">
          What new tutors asked to be paid at sign-up. Approving sets the currency they
          are paid in and a rate in each subject they teach, for its lesson length.
        </p>
      </div>
      <ActionStatus error={error} notice={notice} />
      {pending && !pending.length ? (
        <p className="text-sm text-muted-foreground">No pay requests are waiting.</p>
      ) : null}
      <ul className={ADMIN_LIST_CLASS}>
        {pending?.map((request) => (
          <li key={request.id} className="space-y-2 px-5 py-4">
            <p className="font-medium">{request.tutorDisplayName ?? 'Tutor'}</p>
            <p className="text-sm">
              Asked for {formatMinor(request.hourlyRateMinor, request.currency)} an hour
              {request.currency !== request.billingCurrency
                ? `, paid in ${request.currency} (families pay in ${request.billingCurrency})`
                : ''}
              .
            </p>
            {request.note ? (
              <p className="text-sm text-muted-foreground">“{request.note}”</p>
            ) : null}
            <form
              className={adminFieldRowClass}
              onSubmit={(event) => void decide(event, request)}
            >
              <AdminField id={`pay-currency-${request.id}`} label="Paid in">
                <select
                  id={`pay-currency-${request.id}`}
                  name="currency"
                  defaultValue={request.currency}
                  className={SELECT_CLASS}
                >
                  {currencyOptionsWith(request.currency).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </AdminField>
              <AdminField id={`pay-hourly-${request.id}`} label="Hourly rate">
                <Input
                  id={`pay-hourly-${request.id}`}
                  name="hourly"
                  inputMode="decimal"
                  defaultValue={String(
                    minorToMajor(request.hourlyRateMinor, request.currency),
                  )}
                />
              </AdminField>
              <AdminField id={`pay-month-${request.id}`} label="From">
                <Input
                  id={`pay-month-${request.id}`}
                  name="month"
                  type="month"
                  min={thisMonth}
                  defaultValue={thisMonth}
                />
              </AdminField>
              <AdminField
                id={`pay-reason-${request.id}`}
                label="Reason"
                description="The tutor sees it if you decline."
                required
                className="min-w-48 flex-1"
              >
                <Input
                  id={`pay-reason-${request.id}`}
                  name="reason"
                  required
                  maxLength={500}
                />
              </AdminField>
              {request.subjects && request.subjects.length > 1 ? (
                <fieldset className="basis-full space-y-2">
                  <legend className="text-sm font-medium">Hourly rate per subject</legend>
                  <p className="text-sm text-muted-foreground">
                    Leave a subject empty to use the hourly rate above. Each rate is
                    scaled to the subject&apos;s lesson length.
                  </p>
                  <div className={adminFieldRowClass}>
                    {request.subjects.map((subject) => (
                      <AdminField
                        key={subject.subjectId}
                        id={`pay-subject-${request.id}-${subject.subjectId}`}
                        label={`${subject.subject} (${subject.baseMinutes} min)`}
                      >
                        <Input
                          id={`pay-subject-${request.id}-${subject.subjectId}`}
                          name={`subject-hourly-${subject.subjectId}`}
                          inputMode="decimal"
                          placeholder="Same as above"
                        />
                      </AdminField>
                    ))}
                  </div>
                </fieldset>
              ) : null}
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
