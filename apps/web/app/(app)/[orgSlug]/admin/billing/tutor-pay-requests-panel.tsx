'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { describeGrades, payRequestSummary } from '@iconicedu/shared-types';
import type { TutorPayLinePayload, TutorPayRequestVM } from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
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

/** The different rates asked for, then each subject that uses the general one. */
function payRows(request: TutorPayRequestVM) {
  return [
    ...request.lines.map((line) => ({
      ...line,
      hourlyRateMinor: line.hourlyRateMinor as number | null,
      label: line.gradeIds
        ? `${line.subject}, ${describeGrades(line.gradeIds)}`
        : line.subject,
    })),
    ...(request.subjects ?? [])
      .filter(
        ({ subjectId }) =>
          !request.lines.some((line) => line.subjectId === subjectId && !line.gradeIds),
      )
      .map(({ subjectId, subject }) => ({
        subjectId,
        subject,
        gradeIds: null,
        hourlyRateMinor: null,
        label: subject,
      })),
  ];
}

/**
 * The pay tutors ask for (ADR-026 step 2c, ADR-043 §2). Approving sets the tutor's pay
 * currency and their rates by subject and grade; staff can correct any of it first.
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
    const effectiveMonth = String(form.get('month') ?? thisMonth);
    const refuse = (message: string) =>
      run(() => Promise.reject(new Error(message)), { fallback: message });
    const typedRate = (field: string) => {
      const typed = String(form.get(field) ?? '').trim();
      return typed ? (majorToMinor(typed, currency) ?? 0) : undefined;
    };
    const hourlyRateMinor = typedRate('hourly');
    const lines: TutorPayLinePayload[] = [];
    for (const [index, row] of payRows(request).entries()) {
      const rate = typedRate(`line-${index}`);
      if (rate === 0) {
        await refuse(`Enter an hourly rate in ${currency} for ${row.label}.`);
        return;
      }
      // A whole subject at the general rate needs no line of its own.
      if (rate !== undefined && (row.gradeIds || rate !== hourlyRateMinor))
        lines.push({
          subjectId: row.subjectId,
          gradeIds: row.gradeIds,
          hourlyRateMinor: rate,
        });
    }
    if (hourlyRateMinor === 0 || (hourlyRateMinor === undefined && !lines.length)) {
      await refuse(`Enter an hourly rate in ${currency}.`);
      return;
    }
    const approved = await run(
      () =>
        client.approve(request.id, {
          currency,
          ...(hourlyRateMinor === undefined ? {} : { hourlyRateMinor }),
          ...(lines.length ? { lines } : {}),
          effectiveMonth,
          reason,
        }),
      {
        fallback: 'Could not approve the pay request.',
        done: (result) =>
          `Approved ${name}'s pay from ${effectiveMonth}: ${result.rates
            .map(
              (rate) =>
                `${rate.subject}${rate.gradeIds ? `, ${describeGrades(rate.gradeIds)}` : ''} ${formatMinor(rate.hourlyRateMinor, currency)} an hour`,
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
          What tutors asked to be paid, at sign-up or later. Approving sets the currency
          they are paid in and their rates. Classes they already teach keep theirs.
        </p>
      </div>
      <ActionStatus error={error} notice={notice} />
      {pending && !pending.length ? (
        <p className="text-sm text-muted-foreground">No pay requests are waiting.</p>
      ) : null}
      <ul className={ADMIN_LIST_CLASS}>
        {pending?.map((request) => (
          <li key={request.id} className="space-y-2 px-5 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-medium">{request.tutorDisplayName ?? 'Tutor'}</p>
              {request.needsReview ? (
                <Badge variant="outline" className="border-warning/40 text-warning">
                  Needs review
                </Badge>
              ) : null}
            </div>
            <p className="text-sm">
              Asked for {payRequestSummary(request, formatMinor).join('; ')}
              {request.currency !== request.billingCurrency
                ? `, paid in ${request.currency} (families pay in ${request.billingCurrency})`
                : ''}
              .
            </p>
            {request.needsReview ? (
              <p className="text-sm text-muted-foreground">
                There was no tutor rate range in {request.currency} when they asked. Set
                one in Settings → Payments to check the next request against it.
              </p>
            ) : null}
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
                  defaultValue={
                    request.hourlyRateMinor === null
                      ? ''
                      : String(minorToMajor(request.hourlyRateMinor, request.currency))
                  }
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
              {request.lines.length || (request.subjects?.length ?? 0) > 1 ? (
                <fieldset className="basis-full space-y-2">
                  <legend className="text-sm font-medium">
                    Different rates by subject and grade
                  </legend>
                  <p className="text-sm text-muted-foreground">
                    Per hour. Leave one empty to use the hourly rate above.
                  </p>
                  <div className={adminFieldRowClass}>
                    {payRows(request).map((row, index) => (
                      <AdminField
                        key={`${row.subjectId}-${row.gradeIds?.join('-') ?? ''}`}
                        id={`pay-line-${request.id}-${index}`}
                        label={row.label}
                      >
                        <Input
                          id={`pay-line-${request.id}-${index}`}
                          name={`line-${index}`}
                          inputMode="decimal"
                          placeholder="Same as above"
                          defaultValue={
                            row.hourlyRateMinor === null
                              ? ''
                              : String(
                                  minorToMajor(row.hourlyRateMinor, request.currency),
                                )
                          }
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
